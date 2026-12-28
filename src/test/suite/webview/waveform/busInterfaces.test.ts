import { findInterfaces } from '../../../../webview/waveform/logic/busInterfaces';

const withPrefix = (prefix: string, ports: string): string[] =>
  ports.split(' ').map((port) => prefix + port);
/** The interfaces with the names of their variables by channel. */
const find = (names: string[]) =>
  findInterfaces(names).map(({ name, channels }) => [
    name,
    Object.fromEntries(
      channels.map((channel) => [
        channel.name ?? '',
        channel.members.map((member) => names[member]).join(' '),
      ])
    ),
  ]);
const LITE =
  'awaddr awprot awvalid awready wdata wstrb wvalid wready bresp bvalid bready ' +
  'araddr arprot arvalid arready rdata rresp rvalid rready';

describe('finding bus interfaces', () => {
  it('finds the channels of AXI4-Lite with a prefix', () => {
    expect(find(['aclk', 'aresetn', 'round', ...withPrefix('s_axil_', LITE)])).toEqual([
      [
        's_axil',
        {
          'Write address': 's_axil_awaddr s_axil_awprot s_axil_awvalid s_axil_awready',
          'Write data': 's_axil_wdata s_axil_wstrb s_axil_wvalid s_axil_wready',
          'Write response': 's_axil_bresp s_axil_bvalid s_axil_bready',
          'Read address': 's_axil_araddr s_axil_arprot s_axil_arvalid s_axil_arready',
          'Read data': 's_axil_rdata s_axil_rresp s_axil_rvalid s_axil_rready',
        },
      ],
    ]);
  });

  it('gives keys that layout files can hold', () => {
    const names = [
      ...withPrefix('s_axil_', LITE),
      ...withPrefix('M_AXIS_', 'tdata tvalid'),
      ...withPrefix('avm_', 'address read readdata'),
      ...withPrefix('', 'data valid ready'),
    ];
    expect(findInterfaces(names).map(({ key }) => key)).toEqual([
      ...['axi s_axil_', 'axi_stream m_axis_', 'avalon_mm avm_', 'avalon_st'],
    ]);
  });

  it('finds the ports that only AXI4 has, also where one name ends with another', () => {
    const names = withPrefix(
      'm_axi_',
      'awid awaddr awlen awqos awregion awuser awvalid awready wid wdata wlast wuser wvalid ' +
        'wready bid buser bvalid arid araddr arvalid arready rid rlast ruser rvalid'
    );
    expect(find(names)).toEqual([
      [
        'm_axi',
        {
          'Write address': names.slice(0, 8).join(' '),
          'Write data': names.slice(8, 14).join(' '),
          'Write response': names.slice(14, 17).join(' '),
          'Read address': names.slice(17, 21).join(' '),
          'Read data': names.slice(21).join(' '),
        },
      ],
    ]);
  });

  it('finds an interface that only reads or only writes', () => {
    const read = withPrefix('m_axi_', 'araddr arvalid arready rdata rvalid rready');
    expect(find(read)).toEqual([
      [
        'm_axi',
        { 'Read address': read.slice(0, 3).join(' '), 'Read data': read.slice(3).join(' ') },
      ],
    ]);
    const write = withPrefix('m_axi_', 'awaddr awvalid awready wdata wvalid wready');
    expect(Object.keys(find(write)[0][1])).toEqual(['Write address', 'Write data']);
  });

  it('tells two interfaces in one module apart, in the order of the file', () => {
    const names = [
      ...withPrefix('m_axis_', 'tdata tvalid tready tlast'),
      'busy',
      ...withPrefix('s_axil_', LITE),
      ...withPrefix('s_axis_', 'tdata tvalid tready'),
    ];
    expect(find(names).map(([name]) => name)).toEqual(['m_axis', 's_axil', 's_axis']);
  });

  it('takes no channel of AXI or its data for an Avalon stream', () => {
    // `m_axi_w` has data, valid and ready; so has `axis_t`.
    expect(find(withPrefix('m_axi_', LITE)).map(([name]) => name)).toEqual(['m_axi']);
    expect(find(withPrefix('axis_', 'tdata tvalid tready'))).toEqual([
      ['axis', { '': 'axis_tdata axis_tvalid axis_tready' }],
    ]);
  });

  it('names an interface without a prefix after its bus', () => {
    expect(find(LITE.split(' '))[0][0]).toBe('AXI4-Lite');
    expect(find([...LITE.split(' '), 'awlen'])[0][0]).toBe('AXI4');
    expect(find(['tdata', 'tvalid'])[0][0]).toBe('AXI4-Stream');
    expect(find(['data', 'valid', 'ready'])[0][0]).toBe('Avalon-ST');
    expect(find(['address', 'read', 'readdata'])[0][0]).toBe('Avalon-MM');
  });

  it('ignores the case, and keeps it in the name', () => {
    expect(find(withPrefix('S_AXI_', LITE.toUpperCase()))).toMatchObject([
      ['S_AXI', { 'Write response': 'S_AXI_BRESP S_AXI_BVALID S_AXI_BREADY' }],
    ]);
  });

  it('ignores the direction at the end', () => {
    const names = [
      'in_data_i',
      'in_valid_i',
      'in_ready_o',
      'q_tdata_out',
      'q_tvalid_out',
      'q_tready_in',
    ];
    expect(find(names)).toEqual([
      ['in', { '': 'in_data_i in_valid_i in_ready_o' }],
      ['q', { '': 'q_tdata_out q_tvalid_out q_tready_in' }],
    ]);
  });

  it('finds the channels of Avalon-MM', () => {
    const names = withPrefix(
      'avmm_',
      'address burstcount read write byteenable writedata waitrequest readdata readdatavalid ' +
        'response writeresponsevalid lock'
    );
    expect(find(names)).toEqual([
      [
        'avmm',
        {
          'Address and control':
            'avmm_address avmm_burstcount avmm_byteenable avmm_waitrequest avmm_response avmm_lock',
          Read: 'avmm_read avmm_readdata avmm_readdatavalid',
          Write: 'avmm_write avmm_writedata avmm_writeresponsevalid',
        },
      ],
    ]);
  });

  it('finds an Avalon stream with packets but without ready', () => {
    expect(find(withPrefix('st_', 'data valid startofpacket endofpacket empty'))).toHaveLength(1);
  });

  it('finds a port only where a word starts', () => {
    // Ends with `tdata` and `tvalid`, or with `data` and `valid`.
    expect(find(['outdata', 'outvalid', 'outready'])).toEqual([]);
    expect(find(['pktdata', 'pktvalid', 'pktready', 'resultdata', 'resultvalid'])).toEqual([]);
    expect(find(withPrefix('m_axi_', 'wdata wvalid wready'))).toEqual([]);
    expect(find(['mOutData', 'mOutValid', 'mOutReady'])).toMatchObject([['mOut', {}]]);
    expect(find(['sAxisTdata', 'sAxisTvalid'])).toMatchObject([['sAxis', {}]]);
    expect(find(withPrefix('MAXIGP0', 'ARADDR ARVALID ARREADY'))).toMatchObject([['MAXIGP0', {}]]);
  });

  it('leaves out the separator between the prefix and the port', () => {
    expect(find(withPrefix('m_axi.', LITE))[0][0]).toBe('m_axi');
  });

  it('leaves ordinary signals alone', () => {
    expect(find(['data_valid', 'data_ready', 'data', 'valid', 'state'])).toEqual([]);
    expect(find(['rx_data', 'rx_valid', 'tx_ready'])).toEqual([]);
    expect(find(['address', 'write', 'readdata'])).toEqual([]);
    expect(find(['awaddr', 'awvalid', 'tdata', 'error', 'channel', '', '_i'])).toEqual([]);
  });
});
