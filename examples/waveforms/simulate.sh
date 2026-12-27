#!/usr/bin/env sh
# Simulates bus_protocols.vhd with GHDL and writes the waveform in three formats.
set -eu
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
ghdl -a --std=08 --workdir="$work" bus_protocols.vhd
for format in wave=bus_protocols.ghw vcd=bus_protocols.vcd fst=bus_protocols.fst; do
  ghdl -r --std=08 --workdir="$work" bus_protocols "--$format"
done
