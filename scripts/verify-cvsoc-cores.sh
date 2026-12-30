#!/usr/bin/env bash
# Checks the bugs of docs/superpowers/specs/2026-12-29-generator-bugs-from-cvsoc.md with real cores.
# Run it in the folder ipcraft-vscode, after `npm run compile`:
#   bash scripts/verify-cvsoc-cores.sh [path of cvsoc-ipcraft]
# Works on copies in a new temporary folder. Writes nothing to either repository.
IPCRAFT=${IPCRAFT:-node $PWD/dist/cli.js}
CVSOC=$(realpath "${1:-../cvsoc-ipcraft}")
W=$(mktemp -d); cd "$W" || exit 1
echo "logs and generated files: $W"
$IPCRAFT --help > start.log 2>&1 || { cat start.log; echo "IPCraft does not start: $IPCRAFT"; exit 2; }
export PYTHONDONTWRITEBYTECODE=1  # ipcraft verify would report the cache files
failed=0
result() { [ "$2" = 0 ] && r=ok || { r=FAIL; failed=1; }; printf '%-5s %-6s %s\n' "$r" "$1" "$3"; }

# ── The structure: ip/ as it is, ip_sv/ with the SystemVerilog variants, one pack for each language
# without .sim, the output of the simulations: it can have several GB
tar -C "$CVSOC" --exclude=.sim --exclude=__pycache__ -cf - ip | tar xf - || exit 2
mkdir -p ip_sv .vscode/ipcraft/packs/cvsoc-sv
# without cvsoc-sv: this script writes a pack with that name, which uses the built-in _hw.tcl template
tar -C "$CVSOC" --exclude=cvsoc-sv -cf - .vscode/ipcraft/packs | tar xf - || exit 2
cat > .vscode/ipcraft/packs/cvsoc-sv/scaffold.yml <<'E'
name: "cvsoc-sv"
apiVersion: "^1.0"
description: SystemVerilog variants of the cores. The C header and the documentation stay in ip/.
fullGeneration: true
requirements:
  hdlLanguages: [systemverilog]
files:
  - {source: "pkg.sv.j2", target: "rtl/{{ name }}_pkg.sv", condition: "has_memory_mapped_slave"}
  - {source: "register_file.sv.j2", target: "rtl/{{ name }}_regs.sv", condition: "has_memory_mapped_slave"}
  - {source: "core.sv.j2", target: "rtl/{{ name }}_core.sv", condition: "has_memory_mapped_slave", managed: false}
  - {source: "bus_{{ bus_type }}.sv.j2", target: "rtl/{{ name }}_{{ bus_type }}.sv", condition: "has_memory_mapped_slave"}
  - {source: "top.sv.j2", target: "rtl/{{ name }}.sv"}
E

CORES="led_controller ddr3_test_master image_enhance cam_frame_writer hdmi_preview"
for c in $CORES; do
  mkdir -p ip_sv/$c/rtl
  # The same description, but the registers come from ip/ and the VHDL files are left out.
  sed -e '/^fileSets:/,$d' -e 's/^scaffold_pack:.*/scaffold_pack: cvsoc-sv/' \
      -e "s#import: $c.mm.yml#import: ../../ip/$c/$c.mm.yml#" ip/$c/$c.ip.yml > ip_sv/$c/$c.ip.yml
done
# Bug 3: give the pixel clock of the video output the name it should have
sed -i 's/name: tx_clk\b/name: clk/' ip_sv/hdmi_preview/hdmi_preview.ip.yml
# The one line of logic of led_controller. The other cores keep the generated stub.
cat > ip_sv/led_controller/rtl/led_controller_core.sv <<'E'
module led_controller_core import led_controller_pkg::*; (
  input  logic        clk,
  input  logic        rst,
  input  regs_sw2hw_t regs_in,
  output logic [7:0]  led
);
  assign led = regs_in.data.led;
endmodule : led_controller_core
E

# ── Bug 4: the pack that the .ip.yml names is found without --pack
SV="--target quartus --lang systemverilog"
PACK=
$IPCRAFT generate ip_sv/led_controller/led_controller.ip.yml $SV > bug4.log 2>&1
result "bug 4" $? "pack of the workspace found without --pack"
grep -q '^Generated' bug4.log || PACK="--pack $W/.vscode/ipcraft/packs/cvsoc-sv"

generate() {
  $IPCRAFT generate ip_sv/$1/$1.ip.yml $SV $PACK > $1.generate.log 2>&1 &&
  $IPCRAFT verify ip_sv/$1/$1.ip.yml ip_sv/$1 $SV $PACK > $1.verify.log 2>&1
}
sources() { for x in _pkg _regs _core _avmm ""; do echo "$W/ip_sv/$1/rtl/$1$x.sv"; done; }

for c in $CORES; do generate $c & done; wait
for c in $CORES; do
  grep -qs '^Up to date' $c.verify.log; result "all" $? "$c: generated, and ipcraft verify agrees"
done

# ── Bug 1: reserved words as field names
for c in $CORES; do
  # SYMRSVDWORD: a name such as `map` is reserved in C++, not in SystemVerilog
  verilator --lint-only -Wno-SYMRSVDWORD --top-module $c $(sources $c) > $c.lint.log 2>&1
  result "bug 1" $? "$c: the SystemVerilog compiles (Verilator)"
done

# ── Bug 2: byte addresses of a bus master
grep -hE 'addressUnits' ip_sv/*/altera/*_hw.tcl > units.log
[ -s units.log ] && ! grep -vqE ' (WORDS|SYMBOLS)$' units.log
result "bug 2" $? "addressUnits is only WORDS or SYMBOLS"
grep -q 'mem addressUnits SYMBOLS' ip_sv/ddr3_test_master/altera/ddr3_test_master_hw.tcl
result "bug 2" $? "ddr3_test_master: the bus master has byte addresses"

# ── Bug 3: a conduit signal named clk
grep -qE 'output +logic +hdmi_clk' ip_sv/hdmi_preview/rtl/hdmi_preview.sv &&
grep -qE '^add_interface_port \S+ hdmi_clk clk Output 1' ip_sv/hdmi_preview/altera/hdmi_preview_hw.tcl
result "bug 3" $? "hdmi_preview: conduit signal clk is in the HDL and in _hw.tcl"

# ── Bug 5: a pack that has only VHDL templates
$IPCRAFT generate ip/led_controller/led_controller.ip.yml $SV --pack "$W/.vscode/ipcraft/packs/cvsoc" --out bug5 > bug5.log 2>&1
grep -v INFO bug5.log | grep -iE 'warn' | grep -q cvsoc
result "bug 5" $? "warning if the pack has no HDL for the language"

# ── The behaviour: the tests of the VHDL core, unchanged, on the SystemVerilog core
if [ -x "$CVSOC/.venv/bin/cocotb-config" ]; then
  cat > simulate.py <<'E'
import sys
from cocotb_tools.runner import get_runner
core, module, build, *sources = sys.argv[1:]
runner = get_runner("verilator")
runner.build(sources=sources, hdl_toplevel=core, build_dir=build, always=True,
             build_args=["-Wno-fatal", "--timescale", "1ns/1ps"])
runner.test(hdl_toplevel=core, test_module=module, build_dir=build, test_dir=build)
E
  simulate() {  # core, test module, folder of the test module
    mkdir -p sim/$2; cp ip_sv/$1/tb/verification_manifest.json sim/$2/
    PATH="$CVSOC/.venv/bin:$PATH" PYTHONPATH="$W/$3:$W/ip_sv/$1/tb:$W/ip/testing" \
      python simulate.py $1 $2 "$W/sim/$2" $(sources $1) > $2.log 2>&1
    grep -qE 'TESTS=[1-9][0-9]* PASS=[1-9][0-9]* FAIL=0' $2.log
  }
  simulate led_controller led_controller_behavior ip/led_controller/tb & a=$!
  simulate led_controller led_controller_test ip_sv/led_controller/tb & b=$!
  simulate image_enhance image_enhance_test ip_sv/image_enhance/tb & c=$!
  wait $a; result "all" $? "led_controller: behaviour test of the VHDL core"
  wait $b; result "all" $? "led_controller: generated register test"
  wait $c; result "bug 1" $? "image_enhance: generated register test, with the renamed fields"
else
  echo "skip         simulations: run 'make test-ip' in cvsoc-ipcraft once, it installs cocotb"
fi

# ── Nothing else changed: the VHDL of all cores
make -s -C ip verify IPCRAFT="$IPCRAFT" > vhdl.log 2>&1
result "all" $? "the generated VHDL of the 12 cores in ip/ is unchanged"

exit $failed
