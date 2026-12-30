/**
 * An AXI4-Lite slave must answer an address outside its registers with SLVERR, and a write there
 * must not change a register. The wrapper used to look only at the address bits that the registers
 * need, so 0x8 was 0x0 in a core with two registers.
 *
 * Bug A of docs/superpowers/specs/2026-12-29-systemverilog-hardware-results.md. Simulates the
 * complete core: VHDL with GHDL, SystemVerilog with Icarus Verilog.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { runCliGenerate } from '../../cli/generate';
import { devResourceRoots } from '../../services/ResourceRoots';
import { guardTier1, toolOnPath } from './tier';

type Language = 'vhdl' | 'systemverilog';
/** A write of `data` or, without it, a read that must return `expected`. */
interface Access {
  address: number;
  data?: number;
  expected?: number;
  response: 'OKAY' | 'SLVERR';
}

const NAME = 'axil_range';
const roots = devResourceRoots(path.resolve(__dirname, '../../..'));

/** With `parameterized`, the width of the address port is the default of a parameter. */
function writeCore(
  dir: string,
  registers: number,
  addressWidth: number,
  parameterized: boolean
): string {
  const portWidth = parameterized ? 'ADDR_W' : addressWidth;
  const list = Array.from(
    { length: registers },
    (_, i) =>
      `        - { name: R${i}, offset: ${4 * i}, access: read-write, fields: [{ name: V, bits: "[31:0]", access: read-write }] }`
  );
  fs.writeFileSync(
    path.join(dir, 'csr.mm.yml'),
    `- name: CSR
  addressBlocks:
    - name: CSR
      baseAddress: 0
      usage: register
      access: read-write
      defaultRegWidth: 32
      registers:
${list.join('\n')}
`
  );
  const ipYaml = path.join(dir, `${NAME}.ip.yml`);
  fs.writeFileSync(
    ipYaml,
    `apiVersion: "1.4"
vlnv: { vendor: ipcraft, library: test, name: ${NAME}, version: 1.0.0 }
parameters: [{ name: ADDR_W, value: ${addressWidth}, dataType: integer }]
clocks: [{ name: clk, direction: in }]
resets: [{ name: rst_n, direction: in, polarity: activeLow, associatedClock: clk }]
busInterfaces:
  - name: csr
    type: ipcraft:busif:axi4_lite:1.0
    mode: slave
    physicalPrefix: s_axi_
    associatedClock: clk
    associatedReset: rst_n
    memoryMapRef: CSR
    portWidthOverrides: { AWADDR: ${portWidth}, ARADDR: ${portWidth} }
memoryMaps: { import: csr.mm.yml }
`
  );
  return ipYaml;
}

const hex = (value: number, digits: number) => value.toString(16).padStart(digits, '0');
const code = (access: Access) => (access.response === 'OKAY' ? '00' : '10');
const label = (access: Access) =>
  `${access.data === undefined ? 'read' : 'write'}_0x${hex(access.address, 1)}`;

function svTestbench(accesses: Access[], width: number): string {
  const calls = accesses.map((a) =>
    a.data === undefined
      ? `    rd(32'h${hex(a.address, 8)}); $display("%s ${label(a)} got %h %b", rresp === 2'b${code(a)} && rdata === 32'h${hex(a.expected ?? 0, 8)} ? "PASS" : "FAIL", rdata, rresp);`
      : `    wr(32'h${hex(a.address, 8)}, 32'h${hex(a.data, 8)}); $display("%s ${label(a)} got %b", bresp === 2'b${code(a)} ? "PASS" : "FAIL", bresp);`
  );
  return `\`timescale 1ns/1ps
module bench;
  logic clk = 0, rst_n = 0, awvalid = 0, awready, wvalid = 0, wready, bvalid, arvalid = 0, arready, rvalid, rready = 0;
  logic [${width - 1}:0] awaddr = 0, araddr = 0;
  logic [31:0] wdata = 0, rdata;
  logic [1:0] bresp, rresp;
  always #5 clk = ~clk;
  ${NAME} dut (.clk(clk), .rst_n(rst_n), .s_axi_awaddr(awaddr), .s_axi_awvalid(awvalid), .s_axi_awready(awready),
    .s_axi_wdata(wdata), .s_axi_wstrb(4'hF), .s_axi_wvalid(wvalid), .s_axi_wready(wready),
    .s_axi_bresp(bresp), .s_axi_bvalid(bvalid), .s_axi_bready(1'b1),
    .s_axi_araddr(araddr), .s_axi_arvalid(arvalid), .s_axi_arready(arready),
    .s_axi_rdata(rdata), .s_axi_rresp(rresp), .s_axi_rvalid(rvalid), .s_axi_rready(rready));
  task wr(input logic [31:0] a, d);
    @(negedge clk); awaddr = a[${width - 1}:0]; wdata = d; awvalid = 1; wvalid = 1;
    fork
      begin do @(posedge clk); while (!awready); #1 awvalid = 0; end
      begin do @(posedge clk); while (!wready); #1 wvalid = 0; end
      begin do @(posedge clk); while (!bvalid); end
    join
    @(negedge clk);
  endtask
  task rd(input logic [31:0] a);
    @(negedge clk); araddr = a[${width - 1}:0]; arvalid = 1;
    do @(posedge clk); while (!arready); #1 arvalid = 0;
    while (!rvalid) @(negedge clk);
  endtask
  always @(posedge clk) rready <= rvalid && !rready;
  initial begin
    repeat (4) @(posedge clk); #1 rst_n = 1; repeat (2) @(posedge clk);
${calls.join('\n    repeat (3) @(posedge clk);\n')}
    $finish;
  end
  initial begin #100000 $display("FAIL timeout"); $finish; end
endmodule
`;
}

function vhdlTestbench(accesses: Access[], width: number): string {
  const calls = accesses.map((a) =>
    a.data === undefined
      ? `    rd(x"${hex(a.address, 8)}"); check(rresp = "${code(a)}" and rdata = x"${hex(a.expected ?? 0, 8)}", "${label(a)} got " & to_hstring(rdata) & " " & to_string(rresp));`
      : `    wr(x"${hex(a.address, 8)}", x"${hex(a.data, 8)}"); check(bresp = "${code(a)}", "${label(a)} got " & to_string(bresp));`
  );
  return `library ieee;
use ieee.std_logic_1164.all;
entity bench is end entity;
architecture sim of bench is
  signal clk, rst_n, awvalid, wvalid, arvalid, rready : std_logic := '0';
  signal awready, wready, bvalid, arready, rvalid : std_logic;
  signal awaddr, araddr : std_logic_vector(${width - 1} downto 0) := (others => '0');
  signal wdata : std_logic_vector(31 downto 0) := (others => '0');
  signal rdata : std_logic_vector(31 downto 0);
  signal bresp, rresp : std_logic_vector(1 downto 0);
  signal done : boolean := false;
begin
  clk <= not clk after 5 ns when not done;
  dut : entity work.${NAME} port map (clk => clk, rst_n => rst_n, s_axi_awaddr => awaddr, s_axi_awvalid => awvalid,
    s_axi_awready => awready, s_axi_wdata => wdata, s_axi_wstrb => "1111", s_axi_wvalid => wvalid,
    s_axi_wready => wready, s_axi_bresp => bresp, s_axi_bvalid => bvalid, s_axi_bready => '1',
    s_axi_araddr => araddr, s_axi_arvalid => arvalid, s_axi_arready => arready, s_axi_rdata => rdata,
    s_axi_rresp => rresp, s_axi_rvalid => rvalid, s_axi_rready => rready);
  process
    procedure wr(a, d : std_logic_vector(31 downto 0)) is
    begin
      wait until falling_edge(clk);
      awaddr <= a(${width - 1} downto 0); wdata <= d; awvalid <= '1'; wvalid <= '1';
      for i in 1 to 50 loop
        wait until rising_edge(clk);
        if awready = '1' then awvalid <= '0'; end if;
        if wready = '1' then wvalid <= '0'; end if;
        exit when bvalid = '1';
      end loop;
      assert bvalid = '1' report "FAIL timeout";
      wait until falling_edge(clk);
    end procedure;
    procedure rd(a : std_logic_vector(31 downto 0)) is
    begin
      wait until falling_edge(clk);
      araddr <= a(${width - 1} downto 0); arvalid <= '1';
      for i in 1 to 50 loop
        wait until rising_edge(clk);
        if arready = '1' then arvalid <= '0'; end if;
        exit when rvalid = '1';
      end loop;
      assert rvalid = '1' report "FAIL timeout";
      wait until falling_edge(clk); rready <= '1';
      wait until falling_edge(clk); rready <= '0';
    end procedure;
    procedure check(right : boolean; what : string) is
    begin
      if right then report "PASS " & what; else report "FAIL " & what; end if;
    end procedure;
  begin
    wait for 42 ns; rst_n <= '1'; wait for 20 ns;
${calls.join('\n    wait for 30 ns;\n')}
    done <= true; wait;
  end process;
end architecture;
`;
}

function run(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 60_000 });
  const output = result.stdout + result.stderr;
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0]} failed:\n${output}`);
  }
  return output;
}

/** The PASS and FAIL lines of the simulation */
async function simulate(
  language: Language,
  registers: number,
  width: number,
  accesses: Access[],
  parameterized: boolean
): Promise<string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcraft-axil-range-'));
  try {
    const result = await runCliGenerate(
      {
        ipYamlPath: writeCore(dir, registers, width, parameterized),
        targets: [],
        hdlLanguage: language,
        scaffoldPack: 'builtin-ipcraft',
      },
      roots
    );
    if (!result.success) {
      throw new Error(result.error);
    }
    const ext = language === 'vhdl' ? 'vhd' : 'sv';
    const rtl = ['_pkg', '_regs', '_core', '_axil', ''].map((part) => `rtl/${NAME}${part}.${ext}`);
    const testbench = language === 'vhdl' ? vhdlTestbench : svTestbench;
    // Not `tb`: GHDL can write a program with this name, and the core has a folder tb.
    fs.writeFileSync(path.join(dir, `bench.${ext}`), testbench(accesses, width));
    let output: string;
    if (language === 'vhdl') {
      run('ghdl', ['-a', '--std=08', ...rtl, 'bench.vhd'], dir);
      run('ghdl', ['-e', '--std=08', 'bench'], dir);
      output = run('ghdl', ['-r', '--std=08', 'bench', '--stop-time=100us'], dir);
    } else {
      run('iverilog', ['-g2012', '-s', 'bench', '-o', 'bench.vvp', ...rtl, 'bench.sv'], dir);
      output = run('vvp', ['bench.vvp'], dir);
    }
    return [...output.matchAll(/\b(?:PASS|FAIL) [^\r\n]*/g)].map((match) => match[0].trim());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe.each([
  ['vhdl', 'ghdl'],
  ['systemverilog', 'iverilog'],
] as Array<[Language, string]>)(
  'AXI4-Lite addresses outside the registers: %s',
  (language, tool) => {
    const check = async (
      registers: number,
      width: number,
      accesses: Access[],
      parameterized = false
    ) => {
      if (guardTier1(tool, () => toolOnPath(tool))) {
        return;
      }
      const lines = await simulate(language, registers, width, accesses, parameterized);
      expect(lines.filter((line) => !line.startsWith('PASS'))).toEqual([]);
      expect(lines).toHaveLength(accesses.length);
    };

    // `outside` is the first address after the registers that has the same lower bits as R0.
    it.each([
      [2, 8],
      [3, 16],
    ])('%i registers: address %i is not register 0', async (registers, outside) => {
      await check(registers, 12, [
        { address: 0, data: 0x5, response: 'OKAY' },
        { address: outside, expected: 0, response: 'SLVERR' },
        { address: outside, data: 0x77, response: 'SLVERR' },
        { address: 0, expected: 0x5, response: 'OKAY' },
        { address: 0x800, expected: 0, response: 'SLVERR' },
      ]);
    });

    it('guard: a gap below the next power of two is an error', async () => {
      await check(3, 12, [
        { address: 0xc, expected: 0, response: 'SLVERR' },
        { address: 0xc, data: 0x77, response: 'SLVERR' },
        { address: 0x8, data: 0x6, response: 'OKAY' },
        { address: 0x8, expected: 0x6, response: 'OKAY' },
      ]);
    });

    // Vivado connects the full address, with the base address of the core in the upper bits.
    it('guard: a 32-bit address port works at a base address', async () => {
      await check(2, 32, [
        { address: 0x43c00004, data: 0x5, response: 'OKAY' },
        { address: 0x43c00004, expected: 0x5, response: 'OKAY' },
      ]);
    });

    // With 4 KB per core, Vivado gives the second one an offset that a 16-bit port does not drop.
    it('guard: a 16-bit address port works at offset 0x1000', async () => {
      await check(2, 16, [
        { address: 0x1004, data: 0x5, response: 'OKAY' },
        { address: 0x1004, expected: 0x5, response: 'OKAY' },
      ]);
    });

    it.each([
      ['a 32-bit address port', false],
      ['an address port with a parameter for its width', true],
    ])('%s at a base address: 0x8 is not register 0', async (_port, parameterized) => {
      await check(
        2,
        32,
        [
          { address: 0x43c00000, data: 0x5, response: 'OKAY' },
          { address: 0x43c00008, expected: 0, response: 'SLVERR' },
          { address: 0x43c00008, data: 0x77, response: 'SLVERR' },
          { address: 0x43c00000, expected: 0x5, response: 'OKAY' },
        ],
        parameterized
      );
    });

    it('guard: an address port with less than 12 bits works', async () => {
      await check(3, 10, [
        { address: 0x8, data: 0x5, response: 'OKAY' },
        { address: 0xc, expected: 0, response: 'SLVERR' },
        { address: 0x8, expected: 0x5, response: 'OKAY' },
      ]);
    });

    // 1024 registers use every address of 4 KB, so there is none that could be an error.
    it('guard: 4 KB of registers', async () => {
      await check(1024, 32, [
        { address: 0x43c00ffc, data: 0x5, response: 'OKAY' },
        { address: 0x43c00ffc, expected: 0x5, response: 'OKAY' },
        { address: 0x43c00000, expected: 0, response: 'OKAY' },
      ]);
    });

    it('guard: more than 4 KB of registers', async () => {
      await check(1026, 32, [
        { address: 0x43c01004, data: 0x5, response: 'OKAY' },
        { address: 0x43c01008, data: 0x77, response: 'SLVERR' },
        { address: 0x43c01008, expected: 0, response: 'SLVERR' },
        { address: 0x43c01004, expected: 0x5, response: 'OKAY' },
        { address: 0x43c00004, expected: 0, response: 'OKAY' },
      ]);
    });
  }
);
