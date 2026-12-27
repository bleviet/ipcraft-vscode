/**
 * @jest-environment node
 *
 * The beats of real formats: the ipcraft-spec conformance vectors sent over a stream, and the
 * example waveforms against numbers from an independent decoding of the VCD file.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import {
  LAST_BEAT,
  TRAILING_SECTION,
  TRUNCATED_FRAME,
  type WaveBeats,
  type WaveStreamSignals,
} from '../../../../shared/messages/waveform';
import {
  decode,
  packetToPlain,
  resolve,
  type BeatInput,
  type ResolvedFormat,
  type ResolvedPacketDocument,
} from '../../../../shared/packetFormat';
import { readFromDisk } from '../../../../services/packetFormat/refInfo';
import { findBeats, signalIdsOf } from '../../../../services/waveform/packetBeats';
import { WaveformReader } from '../../../../services/waveform/WaveformReader';
import { clock, vector, wordAt } from './streamSignals';

const ROOT = path.resolve(__dirname, '../../../../..');
const SPEC = path.join(ROOT, 'ipcraft-spec/examples/packet_formats');
const WAVEFORMS = path.join(ROOT, 'examples/waveforms');

/** The words of the beats as input for `decode`. */
const beatInputs = ({ ends, ports }: WaveBeats): Array<Record<string, bigint>> =>
  Array.from(ends, (_, beat) =>
    Object.fromEntries(
      Object.entries(ports).map(([name, words]) => [name, BigInt(`0b${wordAt(words, beat)}`)])
    )
  );

describe('conformance vectors', () => {
  interface Vectors {
    resolved: string;
    cases?: Array<{ name: string; format: string; beats: BeatInput[] }>;
  }
  const cases = fs
    .readdirSync(SPEC)
    .filter((file) => file.endsWith('.vectors.yml'))
    .flatMap((file) => {
      const text = fs.readFileSync(path.join(SPEC, file), 'utf8');
      const vectors = yaml.parse(text, { intAsBigInt: true }) as Vectors;
      const { formats } = JSON.parse(
        fs.readFileSync(path.join(SPEC, vectors.resolved), 'utf8')
      ) as ResolvedPacketDocument;
      return (vectors.cases ?? []).map((c) => ({ ...c, file, layout: formats[c.format] }));
    });

  it('finds the vectors', () => {
    expect(cases.length).toBeGreaterThanOrEqual(6);
  });

  it.each(cases)('$file: $name', ({ layout, beats }) => {
    const words = beats.map((beat) => (typeof beat === 'object' ? beat : { data: beat }));
    const names = [...new Set(words.flatMap((word) => Object.keys(word)))];
    const width = (name: string) => (/data$/i.test(name) ? layout.dataWidth : 8);
    // The frame is sent twice, so that the second one starts afresh.
    const sent = [...words, ...words];
    const loaded = names.map((name, id) =>
      vector(
        10 + id,
        sent.map((word, i): [number, string] => [
          i * 10,
          BigInt(word[name] ?? 0)
            .toString(2)
            .padStart(width(name), '0'),
        ])
      )
    );
    const last = vector(
      3,
      sent.map((_, i): [number, string] => [i * 10, (i + 1) % words.length === 0 ? '1' : '0'])
    );
    const found = findBeats(
      [clock(1, sent.length), vector(2, [[0, '1']]), last, ...loaded],
      {
        clock: 1,
        valid: 2,
        last: 3,
        ports: Object.fromEntries(names.map((name, id) => [name, 10 + id])),
      },
      layout
    );

    const expected = decode(layout, beats);
    expect(found.ends).toHaveLength(sent.length);
    for (const start of [0, words.length]) {
      const sections = Array.from(found.sections.slice(start, start + words.length));
      const placed = layout.beats.map((_, i) => sections.filter((s) => s === i).length);
      expect(placed).toEqual(layout.beats.map(({ name }) => expected.sections[name]?.length ?? 0));
      expect(sections.filter((s) => s === TRAILING_SECTION)).toHaveLength(expected.trailing.length);
      expect(Array.from(found.flags.slice(start, start + words.length))).toEqual(
        words.map(
          (_, i) =>
            (expected.truncated ? TRUNCATED_FRAME : 0) | (i === words.length - 1 ? LAST_BEAT : 0)
        )
      );
      const frame = beatInputs(found).slice(start, start + words.length);
      expect(packetToPlain(decode(layout, frame))).toEqual(packetToPlain(expected));
    }
  });
});

describe('example waveforms', () => {
  const wasm = fs.readFileSync(path.join(ROOT, 'resources/waveform.wasm'));
  const { formats } = resolve(path.join(WAVEFORMS, 'streams.pkt.yml'), readFromDisk);

  function load(
    fileName: string,
    scope: string,
    format: ResolvedFormat,
    names: Omit<Record<keyof WaveStreamSignals, string>, 'ports'> & {
      activeLow: boolean;
      ports: Record<string, string>;
    }
  ) {
    const reader = new WaveformReader(wasm, path.join(WAVEFORMS, fileName));
    const { hierarchy, timescale } = reader.open();
    const pathOf = (index: number): string => {
      const { name, parent } = hierarchy.scopes[index];
      return parent < 0 ? name : `${pathOf(parent)}.${name}`;
    };
    const id = (name: string): number =>
      hierarchy.vars.find((v) => v.name === name && pathOf(v.scope).endsWith(scope))!.signalId;
    const signals: WaveStreamSignals = {
      clock: id(names.clock),
      reset: { signalId: id(names.reset), activeLow: names.activeLow },
      valid: id(names.valid),
      ready: id(names.ready),
      last: id(names.last),
      ports: Object.fromEntries(Object.entries(names.ports).map(([k, name]) => [k, id(name)])),
    };
    const beats = findBeats(reader.loadSignals(signalIdsOf(signals)), signals, format);
    const perNs = 1e-9 / (timescale.factor * 10 ** timescale.exponent);
    return { beats, edges: Array.from(beats.ends, (end) => Math.round(end / perNs)) };
  }

  const axi = {
    clock: 'aclk',
    reset: 'aresetn',
    activeLow: true,
    valid: 'axis_tvalid',
    ready: 'axis_tready',
    last: 'axis_tlast',
    ports: { tdata: 'axis_tdata', tuser: 'axis_tuser' },
  };
  const avalon = {
    clock: 'clk',
    reset: 'reset',
    activeLow: false,
    valid: 'avst_valid',
    ready: 'avst_ready',
    last: 'avst_endofpacket',
    ports: { data: 'avst_data', channel: 'avst_channel' },
  };
  /** The frames with the edge of their first beat, as the reference decoding prints them. */
  function framesOf({ beats, edges }: ReturnType<typeof load>) {
    const lastBeats = Array.from(beats.flags.keys()).filter((i) => beats.flags[i] & LAST_BEAT);
    return lastBeats.map((end, i) => {
      const first = i === 0 ? 0 : lastBeats[i - 1] + 1;
      return { edge: edges[first], first, end, beats: end - first + 1 };
    });
  }

  describe.each(['bus_protocols.vcd', 'bus_protocols.ghw', 'bus_protocols.fst'])('%s', (file) => {
    it.each([
      ['u_video.u_axi4_stream', 'sample_block', axi, 153, { edge: 60, beats: 13 }],
      ['u_audio.u_axi4_stream', 'sample_block', axi, 160, { edge: 60, beats: 2 }],
      ['u_avalon_st', 'event_list', avalon, 172, { edge: 75, beats: 11 }],
    ])('%s', (scope, name, signals, count, firstFrame) => {
      const format = formats[name];
      const found = load(file, scope, format, signals);
      const frames = framesOf(found);
      expect(frames).toHaveLength(count);
      expect(frames[0]).toMatchObject(firstFrame);

      expect(found.beats.flags.some((flags) => flags & TRUNCATED_FRAME)).toBe(false);
      expect(found.beats.sections.includes(TRAILING_SECTION)).toBe(false);
      // Every frame decodes to the sections found here.
      const inputs = beatInputs(found.beats);
      for (const { first, end } of frames) {
        const { sections, truncated, trailing } = decode(format, inputs.slice(first, end + 1));
        expect({ truncated, trailing }).toEqual({ truncated: false, trailing: [] });
        expect(Object.values(sections).flatMap((s) => s.map((_, i) => i))).toEqual(
          Array.from(found.beats.positions.slice(first, end + 1))
        );
      }
    });
  });

  it('reads the fields of the first header', () => {
    const { beats } = load('bus_protocols.vcd', 'u_video.u_axi4_stream', formats.sample_block, axi);
    expect(
      packetToPlain(decode(formats.sample_block, beatInputs(beats).slice(0, 13)))
    ).toMatchObject({
      sequence: 1,
      samples: 46,
      temperature: { value: 24.5 },
      first: { value: true },
    });
  });
});
