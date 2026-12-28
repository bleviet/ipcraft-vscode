# Sample waveforms

Bus traffic to try the [waveform viewer](../../docs/how-to/view-waveforms.md) with, and [a large design](#a-large-design)
made of it. `bus_protocols.vhd` simulates five kinds of interfaces side by side
for about 25 us. Each one repeats its traffic with new data and new timing. Open
any of the three waveform files: they hold the same run.

| File                | Notes                                                                     |
| ------------------- | ------------------------------------------------------------------------- |
| `bus_protocols.ghw` | Everything, including the `phase` signals that name each step of the test |
| `bus_protocols.vcd` | No `phase` signals: GHDL does not write enumerations to VCD               |
| `bus_protocols.fst` | Compact form of the same run, also with the `phase` signals               |

| Instance                                         | Signals    | What to look for                                                                                                                                       |
| ------------------------------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `u_avalon_mm`                                    | `avmm_*`   | Wait states, byte enables, write and read bursts, pipelined reads, a decode error                                                                      |
| `u_avalon_st`                                    | `avst_*`   | Packets on several channels, backpressure, `empty` on the last beat, a packet marked with `error`                                                      |
| `u_axi4_lite`                                    | `s_axil_*` | Address before data, data before address, both together, `SLVERR` and `DECERR` responses                                                               |
| `u_axi4`                                         | `m_axi_*`  | `INCR`, `WRAP` and `FIXED` bursts, reads answered out of order (follow `rid`), reads and writes at the same time, `rdata` is `X` while `rvalid` is low |
| `u_video.u_axi4_stream`, `u_audio.u_axi4_stream` | `axis_*`   | Packets with `tkeep`, `tlast`, `tid`, `tdest` and `tuser`, backpressure, `tdata` is `X` while `tvalid` is low                                          |

## Packets on the streams

`streams.pkt.yml` describes what the streams carry, as an IPCraft
[packet format](../../docs/how-to/describing-stream-packet-formats.md):

| Format         | Stream                 | Packet                                                                                                                    |
| -------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `sample_block` | AXI4-Stream (`axis_*`) | A header with kind, channel, flags, sequence number, number of samples and temperature, then four 16-bit samples per beat |
| `event_list`   | Avalon-ST (`avst_*`)   | A header with list number, source and number of events, then one event per beat                                           |

`axi4_stream.ip.yml` assigns `sample_block` to the interface with the prefix
`axis_`, so the viewer shows its fields below `axis_tdata` right away. Nothing
assigns `event_list`: select `avst_data`, press `p` and pick it.

Packet rows follow `streams.pkt.yml`. Change it, save it, and look at the rows.

## About the simulation

The Avalon interfaces run at 100 MHz and the AXI interfaces at 125 MHz.
`packet_number` counts the packets of a stream, and `round` the repetitions of
the other interfaces. The two AXI4-Stream instances have the same name in
different subsystems.

The test checks itself. It stops with an error if a sender changes a transfer
before it is accepted, or if data arrives wrong. The code is for simulation only.

To run it again, install GHDL and run `./simulate.sh`. For a longer or shorter
run, change `RUN_TIME` in `bus_protocols.vhd` first; the size of the files grows
with it.

## A large design

`big_design.vhd` shows how the viewer copes with size: 64 channels, each with all
the interfaces above and eight filters of 32 taps, for 50 us. Its waveform files
are too large for the repository. To make them, install GHDL and run:

```sh
./simulate.sh big          # 64 channels for 50 us
./simulate.sh big 8 1000   # 8 channels for 1000 us
```

| File             | Size   | Signals in the tree |
| ---------------- | ------ | ------------------- |
| `big_design.fst` | 18 MB  | 175,236             |
| `big_design.ghw` | 179 MB | 175,236             |
| `big_design.vcd` | 1.4 GB | 141,316             |

The simulation takes about 10 minutes, most of it for the VCD file. The streams
of every channel carry the packets described above.
