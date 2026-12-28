import type { Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { resolvePacketFormatRef } from '../../src/services/packetFormat/refInfo';
import { ClockDomains } from '../../src/services/waveform/clockDomains';
import { findBeats, signalIdsOf } from '../../src/services/waveform/packetBeats';
import { WaveformReader } from '../../src/services/waveform/WaveformReader';
import type {
  WaveformToExtensionMessage,
  WaveformToWebviewMessage,
  WavePacketFormat,
  WaveStream,
} from '../../src/shared/messages/waveform';

const WASM_FILE = path.resolve(__dirname, '../../resources/waveform.wasm');
/** Beside the waveform. Stands for what the extension finds in the workspace. */
const STREAM_FORMAT = 'streams.pkt.yml#sample_block';
const STREAM_IP_FILE = 'axi4_stream.ip.yml';

/** Reads the format that the AXI4-Stream interfaces of the example carry. */
function readStreamFormat(waveformFile: string): WavePacketFormat {
  const ref = path.join(path.dirname(waveformFile), STREAM_FORMAT);
  const { format: resolved } = resolvePacketFormatRef(ref, '');
  if (!resolved) {
    throw new Error(`Cannot resolve ${ref}`);
  }
  const [file] = STREAM_FORMAT.split('#');
  return { id: 1, file, resolved, reason: { ipFile: STREAM_IP_FILE } };
}

/** Answers the waveform viewer as WaveformPanel does, with the real reader. Call before loading. */
export async function serveWaveform(page: Page, waveformFile: string): Promise<void> {
  const reader = new WaveformReader(fs.readFileSync(WASM_FILE), waveformFile);
  const format = readStreamFormat(waveformFile);
  let streams: WaveStream[] = [];
  let clockDomains: ClockDomains | undefined;
  let isClockDomainsShown = false;

  const answer = (message: WaveformToExtensionMessage): WaveformToWebviewMessage[] => {
    switch (message.type) {
      case 'ready': {
        const waveform = reader.open();
        clockDomains = new ClockDomains(waveform.hierarchy, (ids) => reader.loadSignals(ids));
        return [{ type: 'opened', run: 1, fileName: path.basename(waveformFile), ...waveform }];
      }
      case 'toggleClockDomains':
        isClockDomainsShown = !isClockDomainsShown;
        return [{ type: 'clockDomainsShown', isOn: isClockDomainsShown }];
      case 'loadClockDomains':
        return [{ type: 'clockDomains', ...clockDomains!.answer(message.signalIds) }];
      case 'loadSignals':
        return [{ type: 'signals', signals: reader.loadSignals(message.signalIds) }];
      case 'streams': {
        streams = message.streams;
        const formats = streams.map(({ bus }, stream) =>
          bus === 'axi_stream' ? { stream, format } : { stream }
        );
        return [{ type: 'packetFormats', formats }];
      }
      case 'loadPackets': {
        const { stream, signals } = message;
        if (streams[stream].bus !== 'axi_stream') {
          return [];
        }
        const beats = findBeats(reader.loadSignals(signalIdsOf(signals)), signals, format.resolved);
        return [{ type: 'packets', stream, formatId: format.id, beats }];
      }
      default:
        return [];
    }
  };

  await page.exposeFunction('answerWaveform', answer);
  await page.addInitScript(() => {
    window.addEventListener('vscode-post-message', (event) => {
      const { answerWaveform } = window as unknown as {
        answerWaveform: (message: unknown) => Promise<unknown[]>;
      };
      const { detail } = event as CustomEvent;
      // As the other pages do; openHarness waits for "ready".
      console.log('VSCODE_MESSAGE:', JSON.stringify(detail));
      void answerWaveform(detail).then((answers) =>
        answers.forEach((message) => window.postMessage(message, '*'))
      );
    });
  });
}
