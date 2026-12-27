#!/usr/bin/env sh
# Simulates with GHDL and writes the waveform in three formats.
#   ./simulate.sh                              bus_protocols.*, the small sample
#   ./simulate.sh big [CHANNELS [MICROSECONDS]]  big_design.*, by default 64 channels for 50 us
set -eu
cd "$(dirname "$0")"
top=bus_protocols
sources=bus_protocols.vhd
options=
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if [ "${1:-}" = big ]; then
  top=big_design
  options="-gCHANNELS=${2:-64}"
  sed "s/\(constant RUN_TIME : time := \).*;/\1${3:-50} us;/" bus_protocols.vhd > "$work/bus_protocols.vhd"
  sources="$work/bus_protocols.vhd big_design.vhd"
fi
# shellcheck disable=SC2086 # a list of files
ghdl -a --std=08 --workdir="$work" $sources
running=
for format in wave=$top.ghw vcd=$top.vcd fst=$top.fst; do
  # shellcheck disable=SC2086 # no option for the small sample
  ghdl -r --std=08 --workdir="$work" "$top" $options "--$format" &
  running="$running $!"
done
for process in $running; do
  wait "$process"
done
