import * as fs from 'fs';
import * as path from 'path';
import { findVhdlInterfaceReferences } from '../../../../shared/vhdlSemantic';

const PORT_COUNT = 200;

/** About 2 MB: an entity with many ports and an architecture of comments, strings and statements. */
function syntheticVhdl(): string {
  const ports = Array.from(
    { length: PORT_COUNT },
    (_, i) =>
      `    Port${i}_${i % 2 ? 'i' : 'o'} : ${i % 2 ? 'in' : 'out'} std_logic_vector(Width_g - 1 downto 0)`
  ).join(';\n');
  const statements: string[] = [];
  for (let i = 0; statements.join('').length < 2_000_000; i++) {
    const p = `Port${(i * 7) % PORT_COUNT}_${(i * 7) % 2 ? 'i' : 'o'}`;
    statements.push(
      `  -- statement ${i}: copies ${p} through a register\n` +
        `  r${i} <= ${p}(Width_g - 1 downto 0) when sel${i} = '1' else x"1F" & "a ""quoted"" string";\n` +
        `  u${i} : entity work.stage generic map (Width_g => Width_g) port map (clk => Clk, d => ${p}, q => q${i}(3 downto 0));\n` +
        `  /* block ${i} */ n${i} <= 16#FF_FF# + 1_000 + 2.5e-3'length;\n`
    );
  }
  return (
    'library ieee;\nuse ieee.std_logic_1164.all;\n' +
    `entity big is\n  generic (Width_g : positive := 8);\n  port (\n    Clk : in std_logic;\n${ports}\n  );\nend entity;\n` +
    `architecture rtl of big is\nbegin\n${statements.join('')}end architecture;\n`
  );
}

function elapsedMs(text: string): { ms: number; count: number } {
  const start = process.hrtime.bigint();
  const count = findVhdlInterfaceReferences(text).length;
  return { ms: Number(process.hrtime.bigint() - start) / 1e6, count };
}

describe('findVhdlInterfaceReferences performance', () => {
  it('analyzes a 2 MB document well within one editor frame budget', () => {
    const text = syntheticVhdl();
    expect(text.length).toBeGreaterThan(2_000_000);
    elapsedMs(text); // warm-up: JIT compilation is not part of the editing experience
    const { ms, count } = elapsedMs(text);
    expect(count).toBeGreaterThan(10_000);
    // Measured locally: about 50 ms for ~2 MB (about 65 ms for a 3.3 MB real netlist) and about
    // 120 ms under coverage instrumentation, which CI uses. The bound is 1000 ms so a slow shared
    // runner cannot trip it; a quadratic regression would take seconds at this size.
    expect(ms).toBeLessThan(1000);
  });

  // Generated Vivado sources are git-ignored, so these tests run only on a machine that has them.
  const GENERATED =
    'examples/regmap_conformance_axil/xilinx/system/regmap_axil_system.gen/sources_1/bd/regmap_axil_system';
  it.each([
    `${GENERATED}/ipshared/0831/hdl/proc_sys_reset_v5_0_vh_rfs.vhd`,
    `${GENERATED}/ip/regmap_axil_system_axi_smc_0/regmap_axil_system_axi_smc_0_sim_netlist.vhdl`,
  ])('analyzes the real VHDL file %s', (relative) => {
    const file = path.resolve(__dirname, '../../../../..', relative);
    if (!fs.existsSync(file)) {
      return;
    }
    const text = fs.readFileSync(file, 'utf8');
    const { ms } = elapsedMs(text);
    expect(ms).toBeLessThan(1000);
  });
});
