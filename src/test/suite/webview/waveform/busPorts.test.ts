import { readdirSync, readFileSync } from 'fs';
import { load } from 'js-yaml';
import path from 'path';
import { BUSES } from '../../../../webview/waveform/logic/busPorts';

interface Definition {
  busType: { name: string };
  ports: { name: string; role: string }[];
}

const DIRECTORY = path.resolve(__dirname, '../../../../../ipcraft-spec/bus_definitions');
const definitions = readdirSync(DIRECTORY)
  .filter((file) => file.endsWith('.yml'))
  .flatMap((file) =>
    Object.values(
      load(readFileSync(path.join(DIRECTORY, file), 'utf8')) as Record<string, Definition>
    )
  );
/** Our name for each definition, which is also the name of an interface with all of its ports. */
const NAMES: Record<string, string> = {
  axi4_full: 'AXI4',
  axi4_lite: 'AXI4-Lite',
  axi_stream: 'AXI4-Stream',
  avalon_mm: 'Avalon-MM',
  avalon_st: 'Avalon-ST',
};

describe('the bus ports', () => {
  it.each(definitions.map((definition) => [definition.busType.name, definition] as const))(
    'has a place for every port of %s',
    (name, { ports }) => {
      const wanted = ports
        .filter(({ role }) => role !== 'clock' && role !== 'reset')
        .map((port) => port.name.toLowerCase());
      expect(wanted.length).toBeGreaterThan(5);
      const bus = BUSES.find(({ nameOf }) => nameOf(wanted) === NAMES[name])!;
      const known = bus.channels.flatMap(({ ports: names }) => names);
      expect(wanted.filter((port) => !known.includes(port))).toEqual([]);
      expect(new Set(known).size).toBe(known.length);
      expect(bus.needs.flat().filter((port) => !known.includes(port))).toEqual([]);
    }
  );

  it('takes each port that AXI4-Lite does not have for AXI4', () => {
    const lite = definitions.find(({ busType }) => busType.name === 'axi4_lite')!;
    const names = new Set(lite.ports.map(({ name }) => name.toLowerCase()));
    for (const port of BUSES[0].channels.flatMap(({ ports }) => ports)) {
      expect([port, BUSES[0].nameOf([port])]).toEqual([
        port,
        names.has(port) ? 'AXI4-Lite' : 'AXI4',
      ]);
    }
  });
});
