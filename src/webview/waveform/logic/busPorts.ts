/** The bus interfaces that the viewer recognizes: their ports by channel, without clock and reset. */

import type { WaveStream } from '../../../shared/messages/waveform';

export interface BusChannel {
  /** Null when the bus has no channels to tell apart. */
  name: string | null;
  /** Lowercase port names. */
  ports: readonly string[];
}

export interface Bus {
  /** Tells the buses apart. Layout files have it, so it must stay as it is. */
  key: string;
  /** Set for a stream: its name in the bus definitions. */
  stream?: WaveStream['bus'];
  /** The name of the bus, given the ports that an interface has. */
  nameOf: (ports: Iterable<string>) => string;
  /** An interface has all ports of at least one of these lists. */
  needs: readonly (readonly string[])[];
  channels: readonly BusChannel[];
}

/** The ports that AXI4 has and AXI4-Lite has not. */
const AXI4_ONLY = /^a[wr](id|len|size|burst|lock|cache|qos|region|user)$|^[wbr](id|last|user)$/;

const addressPorts = (channel: 'aw' | 'ar'): string[] =>
  [
    ...['id', 'addr', 'len', 'size', 'burst', 'lock', 'cache', 'prot'],
    ...['qos', 'region', 'user', 'valid', 'ready'],
  ].map((port) => channel + port);

/** In the order in which they are looked for: a variable belongs to the first match only. */
export const BUSES: readonly Bus[] = [
  {
    key: 'axi',
    nameOf: (ports) => ([...ports].some((port) => AXI4_ONLY.test(port)) ? 'AXI4' : 'AXI4-Lite'),
    needs: [
      ['awaddr', 'awvalid', 'awready'],
      ['araddr', 'arvalid', 'arready'],
    ],
    channels: [
      { name: 'Write address', ports: addressPorts('aw') },
      {
        name: 'Write data',
        ports: ['wid', 'wdata', 'wstrb', 'wlast', 'wuser', 'wvalid', 'wready'],
      },
      { name: 'Write response', ports: ['bid', 'bresp', 'buser', 'bvalid', 'bready'] },
      { name: 'Read address', ports: addressPorts('ar') },
      { name: 'Read data', ports: ['rid', 'rdata', 'rresp', 'rlast', 'ruser', 'rvalid', 'rready'] },
    ],
  },
  {
    key: 'axi_stream',
    stream: 'axi_stream',
    nameOf: () => 'AXI4-Stream',
    needs: [['tdata', 'tvalid']],
    channels: [
      {
        name: null,
        ports: [
          ...['tdata', 'tvalid', 'tready', 'tstrb', 'tkeep'],
          ...['tlast', 'tid', 'tdest', 'tuser'],
        ],
      },
    ],
  },
  {
    key: 'avalon_mm',
    nameOf: () => 'Avalon-MM',
    needs: [
      ['address', 'read', 'readdata'],
      ['address', 'write', 'writedata'],
    ],
    channels: [
      {
        name: 'Address and control',
        ports: [
          ...['address', 'byteenable', 'burstcount', 'beginbursttransfer'],
          ...['lock', 'debugaccess', 'waitrequest', 'response'],
        ],
      },
      { name: 'Write', ports: ['write', 'writedata', 'writeresponsevalid'] },
      { name: 'Read', ports: ['read', 'readdata', 'readdatavalid'] },
    ],
  },
  {
    key: 'avalon_st',
    stream: 'avalon_st',
    nameOf: () => 'Avalon-ST',
    needs: [
      ['data', 'valid', 'ready'],
      ['data', 'valid', 'startofpacket'],
    ],
    channels: [
      {
        name: null,
        ports: [
          ...['data', 'valid', 'ready', 'startofpacket'],
          ...['endofpacket', 'empty', 'channel', 'error'],
        ],
      },
    ],
  },
];
