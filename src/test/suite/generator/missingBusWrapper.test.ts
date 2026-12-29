import { missingBusWrapperError } from '../../../generator/missingBusWrapper';
import type { IpCoreData } from '../../../generator/types';
import { builtinBusLibrary } from '../../helpers/busLibrary';

const BUS_RULE = 'bus_{{ bus_type }}.sv.j2';
interface Bus {
  name: string;
  type: string;
  mode: string;
  memoryMapRef?: string;
}
const core = (...busInterfaces: Bus[]) => ({ busInterfaces }) as IpCoreData;
const axi4 = (name: string, mode = 'slave'): Bus => ({ name, type: 'AXI4', mode });
const withRegisters = (bus: Bus): Bus => ({ ...bus, memoryMapRef: 'CSR' });
const messageFor = (ipCore: IpCoreData, ruleSource = BUS_RULE) =>
  missingBusWrapperError(ruleSource, 'bus_axi4.sv.j2', ipCore, builtinBusLibrary());

describe('missingBusWrapperError', () => {
  it('says which interface it is, what to change and which template would help', () => {
    const message = messageFor(core(withRegisters(axi4('csr'))));
    expect(message).toContain("'csr'");
    expect(message).toContain('AXI4-Full');
    expect(message).toContain('AXI4-Lite and Avalon-MM');
    expect(message).toContain('ipcraft:busif:axi4_lite:1.0');
    expect(message).toContain("'bus_axi4.sv.j2'");
  });

  it('names the first memory-mapped slave, not a stream or a master before it', () => {
    const message = messageFor(
      core(
        { name: 'video_in', type: 'AXIS', mode: 'slave' },
        axi4('mem', 'master'),
        axi4('csr'),
        axi4('debug')
      )
    );
    expect(message).toContain("'csr'");
    expect(message).not.toMatch(/video_in|mem'|debug/);
  });

  it('says to list the register interface first if an AXI4 slave without registers precedes it', () => {
    const csr = withRegisters({ name: 'csr', type: 'AXI4L', mode: 'slave' });
    const message = messageFor(core(axi4('mem'), csr));
    expect(message).toContain("List 'csr' before 'mem'");
    expect(message).not.toMatch(/Change|register interface/);
  });

  it('does not call an AXI4 slave without registers a register interface', () => {
    const message = messageFor(core(axi4('mem')));
    expect(message).toContain("'mem'");
    expect(message).toContain('If it is for registers');
    expect(message).not.toContain('is a register interface');
  });

  it.each([
    ['a rule without the bus type', core(axi4('csr')), 'notes.md.j2'],
    ['a rule that is no wrapper', core(axi4('csr')), 'notes_{{ bus_type }}.md.j2'],
    ['a bus with a wrapper', core({ name: 'csr', type: 'AXI4L', mode: 'slave' }), BUS_RULE],
    ['a stream', core({ name: 'video_in', type: 'AXIS', mode: 'slave' }), BUS_RULE],
    ['a core without interfaces', core(), BUS_RULE],
  ])('has no message for %s', (_case, ipCore, ruleSource) => {
    expect(messageFor(ipCore, ruleSource)).toBeUndefined();
  });
});
