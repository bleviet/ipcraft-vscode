# Stream Packet Formats

A streaming interface such as AXI4-Stream or Avalon-ST carries data words, but
the bus definition does not say what the bits of a word mean. A **packet
format** does: it names the fields of each beat, says how many beats a frame
has, and gives values their meaning. One beat is one transfer on the bus.

A packet format is documentation that tools can read. HDL generation ignores
it, so adding or changing a format never changes generated RTL.

| File | Contains |
|---|---|
| `*.pkt.yml` | One or more packet formats and the enums they use |
| `*.pktmap.yml` | A table that selects a format by a value, for a stream that several producers share |

A bus interface in an `.ip.yml` points to one format with `packetFormatRef`.
This needs `apiVersion: '1.3'`; see
[Upgrade files to the latest format](../reference/command-line.md#upgrade-files-to-the-latest-format).

## Write a packet format

Create a file that ends in `.pkt.yml`, for example `packets/sample.pkt.yml`
next to your `.ip.yml`:

```yaml
pktVersion: 1
packetFormats:
  - name: sample
    description: One ADC sample per beat
    dataWidth: 32
    busTypes: [axi_stream]
    beats:
      - name: sample
        signals:
          data:
            - { name: value, bits: "[15:0]", type: int, unit: mV, scale: 0.5 }
            - { name: channel, bits: "[19:16]" }
            - { name: overflow, bits: "[20]", type: bool }
          TUSER:
            - { name: first, bits: "[0]", type: bool }
```

- `dataWidth` is the width of the data signal in bits.
- `busTypes` limits the format to the named bus definitions. Leave it out to
  allow any streaming bus.
- `signals` maps a signal to its fields. `data` is the data signal of any
  streaming bus (`TDATA` on AXI4-Stream, `data` on Avalon-ST). Other keys are
  port names of the bus definition, such as `TUSER` or `channel`.
- `bits` uses the highest bit first: `"[19:16]"` covers four bits. Bit 0 is
  the least significant bit of the signal.

### More than one beat

A frame is the beat sections in order. `count` says how many beats a section
has: a number, the value of an earlier field, or `untilLast` for all beats up
to the end of the frame.

```yaml
pktVersion: 1
packetFormats:
  - name: telegram
    dataWidth: 32
    beats:
      - name: header
        signals:
          data:
            - { name: tid, bits: "[11:0]" }
            - { name: elements, bits: "[31:16]" }
      - name: body
        count: { field: elements, perBeat: 2 }
        signals:
          data:
            - { name: element, bits: "[15:0]", array: { count: 2, stride: 16 } }
```

### Enums, nested fields and refinement

- `enums` at the top of the file names value tables; a field uses one with
  `enum: <name>`. An enum with `flags: true` has one bit per value.
- `fields` inside a field defines sub-fields. Their bits are relative to the
  parent field.
- `imports` lists other `*.pkt.yml` files whose formats and enums this file
  uses.
- A format with `extends` copies its base and adds detail in `refine`, for
  example sub-fields of a payload that the base leaves open. It cannot change
  the bit layout, so a tool that only knows the base still reads every packet.

The complete rules, every key and the validation error codes are in the
[packet format specification](https://github.com/bleviet/ipcraft-spec/blob/main/docs/packet_format_spec.md).
Examples are in `ipcraft-spec/examples/packet_formats/`.

## Assign a format to an interface

1. Open the `.ip.yml` in the IP Core editor and select a streaming bus
   interface.
2. In the Inspector, open **Packet format** and choose a format in
   **Format**. The list shows the formats of the `*.pkt.yml` files in your
   workspace that fit the interface: the same data width, and a `busTypes`
   list that allows the bus type.
3. To remove the format, choose **None**.

The editor writes the choice into the `.ip.yml`:

```yaml
busInterfaces:
  - name: m_axis_sample
    type: ipcraft:busif:axi_stream:1.0
    mode: master
    portWidthOverrides: { TDATA: 32, TUSER: 1 }
    packetFormatRef: packets/sample.pkt.yml#sample
```

The reference is `<path relative to the .ip.yml>#<format name>`. On an array
interface the format applies to every instance.

## See the bit layout on the canvas

Click a streaming bus interface that has a packet format. A details row opens
below the core symbol with the interface's information on the left and the
packet format on the right: its name, data width, description, the formats it
extends, and a bit diagram of every beat section. Signals wider than 32 bits
wrap into rows of 32 bits.

**Open format** in the details row, or in the Inspector's **Packet format**
section, opens the `*.pkt.yml` file. Click the canvas background to close the
row.

## Hover and errors in the text editor

IPCraft adds these to the YAML text editor:

| Where you hover | What you see |
|---|---|
| The `name` or `packetFormatRef` line of an interface in an `.ip.yml` | The whole format: data width, bus types, and a field table per beat section |
| A field in a `*.pkt.yml` | The bus signal and absolute bits of the field, its width and type, its beat section, the formats it belongs to, and its description |
| A source in a `*.pktmap.yml` | The format that source selects and what it adds to the base format |

Open `*.pkt.yml` and `*.pktmap.yml` files are checked as you type. An error is
marked on the field it concerns, with its code, for example `FIELD_OVERLAP` for
two sibling fields that share a bit, or `UNKNOWN_REF` for an enum or import
that does not exist. An error in an imported file is reported on the first
line, with the name of that file.

With the Red Hat YAML extension installed, both file types are also checked
against their schema, with completion of keys. No setup is needed.

## Errors on the interface

The IP Core editor reports a problem with a reference in the Issues panel and
in the **Packet format** section:

| Problem | Meaning |
|---|---|
| The bus type is not streaming | `packetFormatRef` is only allowed on AXI4-Stream and Avalon-ST interfaces |
| The reference cannot be resolved | The file or the format name does not exist, or the file has an error |
| The bus type is excluded | The format's `busTypes` does not list the interface's bus type |
| The data width differs | The format's `dataWidth` is not the resolved data width of the interface |
| `portFields` is also set | A warning: the packet format is used and the port fields are ignored |

## Several producers on one stream

Where packets of several producers share one stream, such as behind a router
or in a capture buffer, a `*.pktmap.yml` file maps the value that identifies
the producer to its format:

```yaml
pktVersion: 1
name: capture
base: packets/event.pkt.yml#event
selector: src_port
sources:
  0: { name: generator }
  1: { name: link_tx, format: packets/link.pkt.yml#link_event }
```

Every source format must be the `base` format or extend it. A source without
`format` uses the base.
