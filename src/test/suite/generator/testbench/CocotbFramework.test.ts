import * as path from 'path';
import { CocotbFramework } from '../../../../generator/testbench/frameworks/CocotbFramework';
import { GhdlEngine } from '../../../../generator/testbench/engines/GhdlEngine';
import { IcarusEngine } from '../../../../generator/testbench/engines/IcarusEngine';
import { QuestaEngine } from '../../../../generator/testbench/engines/QuestaEngine';
import { TemplateLoader } from '../../../../generator/TemplateLoader';
import { Logger } from '../../../../utils/Logger';
import type { TestbenchContext } from '../../../../generator/testbench/Framework';

jest.mock('../../../../utils/Logger', () => ({
  Logger: jest.fn().mockImplementation(() => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  })),
}));

const TEMPLATES_PATH = path.resolve(__dirname, '../../../../generator/templates');
const logger = new Logger('test');
const templates = new TemplateLoader(logger, TEMPLATES_PATH);

function makeCtx(overrides: Partial<TestbenchContext> = {}): TestbenchContext {
  return {
    name: 'test_core',
    templates,
    isSv: false,
    hasMmSlave: false,
    templateContext: {
      entity_name: 'test_core',
      has_clock: true,
      has_reset: true,
      clock_port: 'clk',
      reset_port: 'rst_n',
      reset_active_high: false,
      bus_type: 'none',
      has_memory_mapped_slave: false,
      ports: [],
      parameters: [],
    },
    ...overrides,
  };
}

describe('CocotbFramework', () => {
  const framework = new CocotbFramework();

  it('emits the 5 standard files for VHDL + no MM slave', () => {
    const files = framework.generate(makeCtx(), new GhdlEngine());
    expect(Object.keys(files)).toContain('tb/test_core_test.py');
    expect(Object.keys(files)).toContain('tb/conftest.py');
    expect(Object.keys(files)).toContain('tb/test_test_core_sim.py');
    expect(Object.keys(files)).toContain('tb/Makefile');
    expect(Object.keys(files)).toContain('.vscode/settings.json');
    // Semantic verification files only apply to an MM slave.
    expect(Object.keys(files)).not.toContain('tb/verification_manifest.json');
    expect(Object.keys(files)).not.toContain('tb/register_model.py');
    // dump.v only for SV
    expect(Object.keys(files)).not.toContain('tb/dump.v');
  });

  it('emits the verification manifest and scoreboard when hasMmSlave is true', () => {
    const files = framework.generate(
      makeCtx({
        hasMmSlave: true,
        templateContext: {
          entity_name: 'test_core',
          has_clock: true,
          has_reset: true,
          clock_port: 'clk',
          reset_port: 'rst_n',
          reset_active_high: false,
          bus_type: 'axil',
          has_memory_mapped_slave: true,
          addr_width: 32,
          memmap_relpath: '../test_core.mmap.yml',
          ports: [],
          parameters: [],
        },
      }),
      new GhdlEngine()
    );
    expect(Object.keys(files)).toContain('tb/verification_manifest.json');
    expect(Object.keys(files)).toContain('tb/register_model.py');
    expect(Object.keys(files)).not.toContain('tb/mm_loader.py');
    expect(files['tb/test_core_test.py']).toContain('_ADDRESS_LIMIT = 1 << 32');
    expect(files['tb/test_core_test.py']).toContain('candidate_addresses = {0, top}');
    expect(files['tb/test_core_test.py']).not.toContain('range(0, _ADDRESS_LIMIT');
    expect(files['tb/test_core_test.py']).toContain('def _check_oracle_priority_policy():');
    expect(JSON.parse(files['tb/verification_manifest.json'])).toMatchObject({
      schemaVersion: 1,
      source: { model: 'normalizedMemoryMap', provenance: 'spec' },
      bus: {
        type: { value: 'axil', provenance: 'busBinding' },
      },
    });
  });

  it.each([
    ['a memory-mapped slave', true, 'test_register_semantics'],
    ['no memory-mapped slave', false, 'test_basic_smoke'],
  ])(
    'pytest wrapper only selects cocotb tests that exist (%s)',
    (_label, hasMmSlave, expectedTest) => {
      // A TESTCASE filter that matches no @cocotb.test() runs zero tests while
      // pytest still reports PASSED, so every sim_runner("<name>") must name a
      // test defined in the cocotb test file.
      const files = framework.generate(
        makeCtx({
          hasMmSlave,
          templateContext: {
            entity_name: 'test_core',
            has_clock: true,
            has_reset: true,
            clock_port: 'clk',
            reset_port: 'rst_n',
            reset_active_high: false,
            bus_type: hasMmSlave ? 'axil' : 'none',
            has_memory_mapped_slave: hasMmSlave,
            addr_width: 32,
            memmap_relpath: '../test_core.mmap.yml',
            ports: [],
            parameters: [],
          },
        }),
        new GhdlEngine()
      );
      const cocotbTests = [
        ...files['tb/test_core_test.py'].matchAll(/@cocotb\.test\(\)\s+async def (\w+)\(/g),
      ].map((m) => m[1]);
      const selected = [
        ...files['tb/test_test_core_sim.py'].matchAll(/sim_runner\("(\w+)"\)/g),
      ].map((m) => m[1]);
      expect(selected).toEqual([expectedTest]);
      expect(cocotbTests).toContain(expectedTest);
    }
  );

  it('emits dump.v for SV + Icarus and sets verilog Makefile', () => {
    const files = framework.generate(
      makeCtx({
        isSv: true,
        templateContext: {
          entity_name: 'test_core',
          has_clock: true,
          has_reset: true,
          clock_port: 'clk',
          reset_port: 'rst_n',
          reset_active_high: false,
          bus_type: 'none',
          has_memory_mapped_slave: false,
          ports: [],
          parameters: [],
        },
      }),
      new IcarusEngine()
    );
    expect(Object.keys(files)).toContain('tb/dump.v');
    // Makefile should be rendered from sv template
    expect(files['tb/Makefile']).toContain('VERILOG_SOURCES');
  });

  it('injects engine_sim_var into the Makefile context (GHDL)', () => {
    const files = framework.generate(makeCtx(), new GhdlEngine());
    expect(files['tb/Makefile']).toContain('SIM ?= ghdl');
    // GHDL's --std/-frelaxed flags are routed through EXTRA_ARGS (not COMPILE_ARGS) so
    // they also reach the `ghdl -r` run step — see GhdlEngine.cocotbRunArgsVar.
    expect(files['tb/Makefile']).toContain('EXTRA_ARGS += --std=08 -frelaxed');
    expect(files['tb/Makefile']).not.toContain('COMPILE_ARGS += --std=08 -frelaxed');
  });

  it('lets GHDL count in fs, as a GHW file does not name its time unit', () => {
    const line = 'COCOTB_HDL_TIMEPRECISION ?= 1fs\n';
    const mk = framework.generate(makeCtx(), new GhdlEngine())['tb/Makefile'];
    // `?=`, and before cocotb sets its default.
    expect(mk.split(line)[1]).toContain('/Makefile.sim');
    const questa = framework.generate(makeCtx(), new QuestaEngine())['tb/Makefile'];
    expect(questa).not.toContain('COCOTB_HDL_TIMEPRECISION');
  });

  it('generates correct Makefile for Questa / ModelSim', () => {
    const files = framework.generate(makeCtx(), new QuestaEngine());
    const mk = files['tb/Makefile'];
    expect(mk).toContain('SIM ?= questa');
    // Questa uses VCOM_ARGS, not COMPILE_ARGS, for vcom flags
    expect(mk).toContain('VCOM_ARGS += -2008');
    expect(mk).not.toContain('COMPILE_ARGS += -2008');
    // Wave output: vsim -wlf flag split into two SIM_ARGS lines
    expect(mk).toContain('SIM_ARGS += -wlf');
    expect(mk).toContain('SIM_ARGS += test_core.wlf');
    // clean_all uses .wlf extension
    expect(mk).toContain('*.wlf');
    // view_waves uses vsim -view
    expect(mk).toContain('vsim -view');
    // COCOTB_TEST_MODULES must be exported so vsim picks it up at startup
    expect(mk).toContain('export COCOTB_TEST_MODULES = $(MODULE)');
  });

  it('exports COCOTB_TEST_MODULES in VHDL Makefile (all engines)', () => {
    const mk = framework.generate(makeCtx(), new GhdlEngine())['tb/Makefile'];
    expect(mk).toContain('export COCOTB_TEST_MODULES = $(MODULE)');
  });

  it('exports COCOTB_TEST_MODULES in SV Makefile', () => {
    const ctx = makeCtx({
      isSv: true,
      templateContext: {
        entity_name: 'test_core',
        has_clock: true,
        has_reset: true,
        clock_port: 'clk',
        reset_port: 'rst_n',
        reset_active_high: false,
        bus_type: 'none',
        has_memory_mapped_slave: false,
        ports: [],
        parameters: [],
      },
    });
    const mk = framework.generate(ctx, new IcarusEngine())['tb/Makefile'];
    expect(mk).toContain('export COCOTB_TEST_MODULES = $(MODULE)');
  });

  it('injects engine_sim_var for Icarus into SV Makefile', () => {
    const files = framework.generate(
      makeCtx({
        isSv: true,
        templateContext: {
          entity_name: 'test_core',
          has_clock: true,
          has_reset: true,
          clock_port: 'clk',
          reset_port: 'rst_n',
          reset_active_high: false,
          bus_type: 'none',
          has_memory_mapped_slave: false,
          ports: [],
          parameters: [],
        },
      }),
      new IcarusEngine()
    );
    expect(files['tb/Makefile']).toContain('icarus');
  });

  it('defaults TOPLEVEL to the IP core name when simulation.topLevel is absent (issue #78)', () => {
    const mk = framework.generate(makeCtx(), new GhdlEngine())['tb/Makefile'];
    expect(mk).toContain('TOPLEVEL = test_core');
  });

  it('honours a testbench topLevel override (issue #78)', () => {
    const mk = framework.generate(makeCtx({ topLevel: 'de10_nano_top' }), new GhdlEngine())[
      'tb/Makefile'
    ];
    expect(mk).toContain('TOPLEVEL = de10_nano_top');
    expect(mk).not.toContain('TOPLEVEL = test_core');
  });

  it('honours a testbench topLevel override in the SV Makefile (issue #78)', () => {
    const mk = framework.generate(
      makeCtx({
        isSv: true,
        topLevel: 'de10_nano_top',
        templateContext: {
          entity_name: 'test_core',
          has_clock: true,
          has_reset: true,
          clock_port: 'clk',
          reset_port: 'rst_n',
          reset_active_high: false,
          bus_type: 'none',
          has_memory_mapped_slave: false,
          ports: [],
          parameters: [],
        },
      }),
      new IcarusEngine()
    )['tb/Makefile'];
    expect(mk).toContain('TOPLEVEL = de10_nano_top');
  });

  it('forwards extraCompileArgs, extraSimArgs and extraEnv into Makefile', () => {
    const files = framework.generate(
      makeCtx({
        extraCompileArgs: ['-fsynopsys', '-Wno-hide'],
        extraSimArgs: ['--stop-time=1us'],
        extraEnv: { MY_FLAG: 'on', LM_LICENSE_FILE: '/opt/licenses/x.dat' },
      }),
      new GhdlEngine()
    );
    const mk = files['tb/Makefile'];
    expect(mk).toContain('COMPILE_ARGS += -fsynopsys -Wno-hide');
    expect(mk).toContain('SIM_ARGS += --stop-time=1us');
    expect(mk).toContain('export MY_FLAG=on');
    expect(mk).toContain('export LM_LICENSE_FILE=/opt/licenses/x.dat');
  });
});

describe('CocotbFramework — rtlSourceFiles-driven sources', () => {
  const framework = new CocotbFramework();

  // The caller (IpCoreScaffolder) is responsible for resolving and compile-ordering this
  // list (generated files + fileSets extras, sim paths excluded) before it reaches the
  // framework — see IpCoreScaffolder's collectRtlAbsPaths and its own regression tests.
  const VHDL_RTL_SOURCES = ['rtl/test_core_pkg.vhd', 'rtl/test_core.vhd'];

  const SV_FILESETS = [
    {
      name: 'RTL_Sources',
      files: [{ path: 'include/test_core_defs.svh', type: 'systemverilog', isIncludeFile: true }],
    },
  ];

  it('Makefile lists rtlSourceFiles via BASE_DIR', () => {
    const files = framework.generate(
      makeCtx({ rtlSourceFiles: VHDL_RTL_SOURCES }),
      new GhdlEngine()
    );
    const mk = files['tb/Makefile'];
    expect(mk).toContain('BASE_DIR = $(CURDIR)/..');
    expect(mk).toContain('VHDL_SOURCES += $(BASE_DIR)/rtl/test_core_pkg.vhd');
    expect(mk).toContain('VHDL_SOURCES += $(BASE_DIR)/rtl/test_core.vhd');
    expect(mk).not.toContain('RTL_DIR');
  });

  it('SV Makefile lists rtlSourceFiles and adds include dir from fileSets', () => {
    const ctx = makeCtx({
      isSv: true,
      fileSets: SV_FILESETS,
      rtlSourceFiles: ['rtl/test_core.sv'],
      templateContext: {
        entity_name: 'test_core',
        has_clock: true,
        has_reset: true,
        clock_port: 'clk',
        reset_port: 'rst_n',
        reset_active_high: false,
        bus_type: 'none',
        has_memory_mapped_slave: false,
        ports: [],
        parameters: [],
      },
    });
    const mk = framework.generate(ctx, new IcarusEngine())['tb/Makefile'];
    expect(mk).toContain('VERILOG_SOURCES += $(BASE_DIR)/rtl/test_core.sv');
    expect(mk).toContain('COMPILE_ARGS += -I$(BASE_DIR)/include');
    expect(mk).not.toContain('RTL_DIR');
  });

  it('conftest.py lists rtlSourceFiles as RTL_SOURCES via BASE_DIR', () => {
    const files = framework.generate(
      makeCtx({ rtlSourceFiles: VHDL_RTL_SOURCES }),
      new GhdlEngine()
    );
    const conf = files['tb/conftest.py'];
    expect(conf).toContain('BASE_DIR = TB_DIR.parent');
    expect(conf).toContain('BASE_DIR / "rtl/test_core_pkg.vhd"');
    expect(conf).toContain('BASE_DIR / "rtl/test_core.vhd"');
    expect(conf).toContain('RTL_SOURCES');
    expect(conf).not.toContain('RTL_DIR');
  });

  it('Makefile emits VHDL sources in the given rtlSourceFiles order', () => {
    // Ordering (pkg before regs before core before bus before top) is the caller's
    // responsibility (compile-order sort happens upstream); the framework must not
    // reorder or drop entries on its way into the template.
    const orderedRtlSourceFiles = [
      'rtl/dut_pkg.vhd',
      'rtl/dut_regs.vhd',
      'rtl/dut_core.vhd',
      'rtl/dut_axil.vhd',
      'rtl/dut.vhd',
    ];
    const mk = framework.generate(
      makeCtx({ rtlSourceFiles: orderedRtlSourceFiles }),
      new GhdlEngine()
    )['tb/Makefile'];
    const lines = mk.split('\n').filter((l) => l.includes('VHDL_SOURCES +='));
    expect(lines[0]).toContain('dut_pkg.vhd');
    expect(lines[1]).toContain('dut_regs.vhd');
    expect(lines[2]).toContain('dut_core.vhd');
    expect(lines[3]).toContain('dut_axil.vhd');
    expect(lines[4]).toContain('dut.vhd');
  });

  it('avmm cocotb test drives the raw byte address, matching the register file decode (regression)', () => {
    // register_file.vhdl.j2 decodes wr_addr/rd_addr as raw byte offsets
    // (matching .mm.yml `offset:` values directly, e.g. a register at
    // offset 8 is compared against `v_addr_index = 8`); bus_avmm.vhdl.j2's
    // wrapper does a plain bit-slice of the address port with no
    // word-to-byte shift. cocotb_test.py.j2 previously wrote
    // `dut.<prefix>_address.value = addr >> 2`, assuming a word-indexed
    // Avalon-MM convention that does not match the generated RTL -- every
    // register access in the generated test silently landed at the wrong
    // offset. This was invisible because the generated test only logs
    // read-back values, never asserts on them.
    const ctx = makeCtx({
      hasMmSlave: true,
      templateContext: {
        entity_name: 'test_core',
        has_clock: true,
        has_reset: true,
        clock_port: 'clk',
        reset_port: 'rst_n',
        reset_active_high: false,
        bus_type: 'avmm',
        bus_prefix: 'avs',
        has_memory_mapped_slave: true,
        memmap_relpath: '../test_core.mmap.yml',
        ports: [],
        parameters: [],
      },
    });
    const testPy = framework.generate(ctx, new GhdlEngine())['tb/test_core_test.py'];
    expect(testPy).toContain('self.address_signal.value = addr');
    expect(testPy).not.toContain('addr >> 2');
  });

  it('avmm cocotb test drives word addresses when the address port is word-addressed', () => {
    // A word-addressed Avalon-MM port (portWidthOverrides.address narrower than the
    // register file's byte address) carries byte offset >> address_shift. Driving the
    // raw byte offset raises ValueError in cocotb 2.x ("Int value (4) out of range for
    // 2-bit signal") or silently hits the wrong register on a wider port.
    const ctx = makeCtx({
      hasMmSlave: true,
      templateContext: {
        entity_name: 'test_core',
        has_clock: true,
        has_reset: true,
        clock_port: 'clk',
        reset_port: 'rst_n',
        reset_active_high: false,
        bus_type: 'avmm',
        bus_prefix: 'avs',
        address_shift: 2,
        has_memory_mapped_slave: true,
        memmap_relpath: '../test_core.mmap.yml',
        ports: [],
        parameters: [],
      },
    });
    const testPy = framework.generate(ctx, new GhdlEngine())['tb/test_core_test.py'];
    const driven = testPy.match(/self\.address_signal\.value = .*/g);
    expect(driven).toEqual([
      'self.address_signal.value = addr >> 2',
      'self.address_signal.value = addr >> 2',
    ]);
  });

  it('avmm cocotb test keeps boundary reads within the range a word-addressed port reaches', () => {
    // A 1-bit address port with a 2-byte shift reaches 2^(1 + 1) = 4 bytes, less than the
    // 8 bytes of addr_width 3; a boundary read above that does not fit the port.
    const render = (wordAddressed: boolean) =>
      framework.generate(
        makeCtx({
          hasMmSlave: true,
          templateContext: {
            entity_name: 'test_core',
            has_clock: true,
            has_reset: true,
            clock_port: 'clk',
            reset_port: 'rst_n',
            reset_active_high: false,
            bus_type: 'avmm',
            bus_prefix: 'avs',
            addr_width: 3,
            address_word_addressed: wordAddressed,
            address_shift: wordAddressed ? 1 : 0,
            bus_ports: [{ logical_name: 'address', name: 'avs_address', width: 1 }],
            has_memory_mapped_slave: true,
            memmap_relpath: '../test_core.mmap.yml',
            ports: [],
            parameters: [],
          },
        }),
        new GhdlEngine()
      )['tb/test_core_test.py'];
    expect(render(true)).toContain('_ADDRESS_LIMIT = 1 << 2\n');
    expect(render(false)).toContain('_ADDRESS_LIMIT = 1 << 3\n');
  });

  it('avmm transport read waits an extra cycle for a fixed-latency slave (regression)', () => {
    // register_file.vhdl.j2's read path is registered (readdata is driven
    // from a signal set inside a clocked process), so for a slave with no
    // readdatavalid handshake, readdata is only valid one cycle after
    // `read` is sampled -- not in the same cycle the transport deasserts
    // `read`. Confirmed by running the generated testbench end-to-end
    // against a real GHDL simulation: every register read returned the
    // *previous* bus access's result until this extra RisingEdge was added.
    const ctx = makeCtx({
      hasMmSlave: true,
      templateContext: {
        entity_name: 'test_core',
        has_clock: true,
        has_reset: true,
        clock_port: 'clk',
        reset_port: 'rst_n',
        reset_active_high: false,
        bus_type: 'avmm',
        bus_prefix: 'avs',
        has_memory_mapped_slave: true,
        memmap_relpath: '../test_core.mmap.yml',
        ports: [],
        parameters: [],
      },
    });
    const testPy = framework.generate(ctx, new GhdlEngine())['tb/test_core_test.py'];
    const readFn = testPy.slice(testPy.indexOf('    async def read(self, addr):'));
    const deassertIdx = readFn.indexOf('self.read_signal.value = self.read_deasserted');
    // Old (buggy) code returned readdata right after this point whenever no
    // readdatavalid port exists -- no unconditional extra edge afterward.
    const elseIdx = readFn.indexOf('\n        else:\n', deassertIdx);
    expect(elseIdx).toBeGreaterThan(deassertIdx);
    const returnIdx = readFn.indexOf('return self.read_data_signal.value');
    const settleEdgeIdx = readFn.indexOf('await RisingEdge', elseIdx);
    expect(settleEdgeIdx).toBeGreaterThan(elseIdx);
    expect(settleEdgeIdx).toBeLessThan(returnIdx);
  });

  it('avmm cocotb transport uses physical names and active-low levels from bus metadata', () => {
    const ctx = makeCtx({
      hasMmSlave: true,
      templateContext: {
        entity_name: 'test_core',
        has_clock: true,
        has_reset: true,
        clock_port: 'clk',
        reset_port: 'rst_n',
        reset_active_high: false,
        bus_type: 'avmm',
        bus_prefix: 'avs',
        has_memory_mapped_slave: true,
        memmap_relpath: '../test_core.mmap.yml',
        ports: [],
        parameters: [],
        bus_ports: [
          { logical_name: 'address', name: 'avs_address' },
          { logical_name: 'writedata', name: 'avs_writedata' },
          { logical_name: 'readdata', name: 'avs_readdata' },
          {
            logical_name: 'byteenable',
            name: 'avs_byteenable_n',
            effective_polarity: 'activeLow',
          },
          { logical_name: 'write', name: 'avs_write_n', effective_polarity: 'activeLow' },
          { logical_name: 'read', name: 'avs_read_n', effective_polarity: 'activeLow' },
          {
            logical_name: 'waitrequest',
            name: 'avs_waitrequest_n',
            effective_polarity: 'activeLow',
          },
          {
            logical_name: 'readdatavalid',
            name: 'avs_readdatavalid_n',
            effective_polarity: 'activeLow',
          },
        ],
      },
    });

    const testPy = framework.generate(ctx, new GhdlEngine())['tb/test_core_test.py'];

    expect(testPy).toContain('self.read_signal = getattr(dut, "avs_read_n")');
    expect(testPy).toContain('self.read_asserted = 0');
    expect(testPy).toContain('self.read_deasserted = 1');
    expect(testPy).toContain('self.write_signal = getattr(dut, "avs_write_n")');
    expect(testPy).toContain('self.write_asserted = 0');
    expect(testPy).toContain('self.wait_request = getattr(dut, "avs_waitrequest_n", None)');
    expect(testPy).toContain('self.wait_request_asserted = 0');
    expect(testPy).toContain('self.read_data_valid = getattr(dut, "avs_readdatavalid_n", None)');
    expect(testPy).toContain('self.read_data_valid_asserted = 0');
    expect(testPy).toContain('self.byte_enable = getattr(dut, "avs_byteenable_n", None)');
    expect(testPy).toContain('self.byte_enable_active_low = True');
    expect(testPy).toContain('self.read_signal.value = self.read_asserted');
    expect(testPy).toContain('self.write_signal.value = self.write_asserted');
    expect(testPy).toContain('while self.wait_request.value == self.wait_request_asserted:');
    expect(testPy).toContain('while self.read_data_valid.value != self.read_data_valid_asserted:');
    expect(testPy).toContain('_FULL_BYTE_ENABLE ^ byte_enable');
  });

  it('avmm cocotb transport falls back to bare logical names when the bus prefix is empty', () => {
    const ctx = makeCtx({
      hasMmSlave: true,
      templateContext: {
        entity_name: 'test_core',
        has_clock: true,
        has_reset: true,
        clock_port: 'clk',
        reset_port: 'rst_n',
        reset_active_high: false,
        bus_type: 'avmm',
        bus_prefix: '',
        has_memory_mapped_slave: true,
        memmap_relpath: '../test_core.mmap.yml',
        ports: [],
        parameters: [],
        bus_ports: [],
      },
    });
    const testPy = framework.generate(ctx, new GhdlEngine())['tb/test_core_test.py'];
    expect(testPy).toContain('getattr(dut, "address")');
    expect(testPy).not.toContain('"_address"');
  });

  it('keeps Avalon transport metadata scoped to the test template', () => {
    const renderSpy = jest.spyOn(templates, 'render');

    framework.generate(makeCtx(), new GhdlEngine());

    const contextFor = (templateName: string): Record<string, unknown> => {
      const call = renderSpy.mock.calls.find(([name]) => name === templateName);
      expect(call).toBeDefined();
      return call?.[1] ?? {};
    };

    expect(contextFor('cocotb_test.py.j2')).toHaveProperty('avmm_signals');
    expect(contextFor('cocotb_conftest.py.j2')).not.toHaveProperty('avmm_signals');
    expect(contextFor('cocotb_makefile.j2')).not.toHaveProperty('avmm_signals');

    renderSpy.mockRestore();
  });

  it('falls back to entity-name VHDL logic when rtlSourceFiles is empty', () => {
    const mk = framework.generate(makeCtx({ rtlSourceFiles: [] }), new GhdlEngine())['tb/Makefile'];
    expect(mk).toContain('VHDL_SOURCES += $(BASE_DIR)/rtl/test_core.vhd');
  });

  it('conftest.py falls back to entity-name SV logic for SV project with no rtlSourceFiles', () => {
    const ctx = makeCtx({
      isSv: true,
      rtlSourceFiles: [],
      templateContext: {
        entity_name: 'test_core',
        has_clock: true,
        has_reset: true,
        clock_port: 'clk',
        reset_port: 'rst_n',
        reset_active_high: false,
        bus_type: 'none',
        has_memory_mapped_slave: false,
        ports: [],
        parameters: [],
      },
    });
    const conf = framework.generate(ctx, new IcarusEngine())['tb/conftest.py'];
    expect(conf).toContain('BASE_DIR / "rtl/test_core.sv"');
    expect(conf).not.toContain('BASE_DIR / "rtl/test_core.vhd"');
  });
});
