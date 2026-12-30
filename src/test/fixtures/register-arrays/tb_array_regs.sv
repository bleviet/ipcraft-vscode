// Behavioral testbench for the generated array_regs register file (SystemVerilog),
// shared by the flat and the indexed register-array style. Everything is checked
// through the bus, so the two styles must give the same results; only the hardware
// side (the accessors that drive regs_in and observe regs_out) differs, and is
// spliced in from accessors_flat.sv.inc or accessors_indexed.sv.inc at the marker
// below. Driven by src/test/integration/register-arrays-indexed.test.ts.
//
// Address map: CTRL 0x00; CH (group array, 3 x 0x20) at 0x10 with CFG +0x0,
// STAT +0x4, EVT +0x8, CMD +0xC (+0x10..+0x1C is padding inside the stride);
// SAMPLE 0x100 (4), FLAGS 0x110 (2), SCRATCH 0x120 (2) with a stride of 4;
// TAIL 0x140. Registers without fields: RAW 0x130 (2), RAWIN 0x138 (2) and
// PAIR (group array, 2 x 8) at 0x150 with WORD +0x0 and LIVE +0x4.
//
// regs_in is driven only through a clocked shadow register (regs_in_next -> regs_in),
// as in tb_daq_regs.sv.
`timescale 1ns/1ps
module tb_array_regs;
  import array_regs_pkg::*;

  logic clk = 0;
  logic rst;
  logic wr_en; logic [C_ADDR_WIDTH-1:0] wr_addr; logic [31:0] wr_data; logic [3:0] wr_strb;
  logic rd_en; logic [C_ADDR_WIDTH-1:0] rd_addr; logic [31:0] rd_data; logic rd_valid;
  regs_sw2hw_t regs_out;
  regs_hw2sw_t regs_in;
  regs_hw2sw_t regs_in_next;

  integer errors = 0;

  array_regs_regs dut(.*);

  always #5 clk = ~clk;
  always_ff @(posedge clk) regs_in <= regs_in_next;

  task automatic bus_write(input [C_ADDR_WIDTH-1:0] addr, input [31:0] data, input [3:0] strb = 4'hF);
    @(posedge clk);
    wr_en = 1; wr_addr = addr; wr_data = data; wr_strb = strb;
    @(posedge clk);
    wr_en = 0; wr_data = 0; wr_strb = 0;
  endtask

  task automatic bus_read(input [C_ADDR_WIDTH-1:0] addr, output [31:0] data);
    @(posedge clk);
    rd_en = 1; rd_addr = addr;
    @(posedge clk);
    rd_en = 0;
    #1 data = rd_data;
  endtask

  task automatic check(input [255:0] name, input [31:0] got, input [31:0] exp);
    if (got !== exp) begin
      $display("FAIL %0s got=0x%08x exp=0x%08x", name, got, exp);
      errors = errors + 1;
    end else begin
      $display("PASS %0s = 0x%08x", name, got);
    end
  endtask

  task automatic tick(input int n = 1);
    repeat (n) @(posedge clk);
    #1;
  endtask

  logic [31:0] rv;

  task automatic chk_rd(input [255:0] name, input [C_ADDR_WIDTH-1:0] addr, input [31:0] exp);
    logic [31:0] v;
    bus_read(addr, v);
    check(name, v, exp);
  endtask

  function automatic logic [C_ADDR_WIDTH-1:0] ch(input int i, input int reg_off);
    return C_ADDR_WIDTH'(16'h10 + 16'h20 * i + reg_off);
  endfunction

  // @ACCESSORS@

  initial begin
    wr_en=0; wr_addr=0; wr_data=0; wr_strb=0; rd_en=0; rd_addr=0;
    regs_in_next = '0;
    rst = 1;
    repeat (3) @(posedge clk);
    @(posedge clk); rst = 0;
    tick(2);

    // Reset values: GAIN resets to 5 in every instance, scalars after the arrays are intact
    chk_rd("RST_CFG0", ch(0, 0), 32'h00000005);
    chk_rd("RST_CFG1", ch(1, 0), 32'h00000005);
    chk_rd("RST_CFG2", ch(2, 0), 32'h00000005);
    chk_rd("RST_TAIL", 'h140, 32'h0000CAFE);
    chk_rd("RST_SCRATCH0", 'h120, 32'h00000000);
    chk_rd("RST_RAW0", 'h130, 32'h5A000001);
    chk_rd("RST_RAW1", 'h134, 32'h5A000001);
    chk_rd("RST_PAIR_WORD1", 'h158, 32'h00000000);

    // Read-write element register: writing instance 1 leaves 0 and 2 alone
    bus_write(ch(1, 0), 32'h00000233);
    chk_rd("RW_CFG0_UNTOUCHED", ch(0, 0), 32'h00000005);
    chk_rd("RW_CFG1", ch(1, 0), 32'h00000233);
    chk_rd("RW_CFG2_UNTOUCHED", ch(2, 0), 32'h00000005);
    check("RW_OUT_GAIN1", out_gain(1), 32'h33);
    check("RW_OUT_GAIN0", out_gain(0), 32'h05);
    check("RW_OUT_GAIN2", out_gain(2), 32'h05);
    bus_write(ch(2, 0), 32'h00000102, 4'b0010);  // byte 1 only: MODE = 1, GAIN unchanged
    chk_rd("RW_CFG2_PARTIAL", ch(2, 0), 32'h00000105);
    chk_rd("RW_CFG1_AFTER", ch(1, 0), 32'h00000233);

    // Read-only element register driven by hardware per instance; software writes are ignored
    hw_stat(1, 1'b1, 8'hAB);
    tick(3);
    chk_rd("RO_STAT0", ch(0, 4), 32'h00000000);
    chk_rd("RO_STAT1", ch(1, 4), 32'h00000AB1);
    chk_rd("RO_STAT2", ch(2, 4), 32'h00000000);
    bus_write(ch(1, 4), 32'hFFFFFFFF);
    chk_rd("RO_STAT1_SW_WRITE_IGNORED", ch(1, 4), 32'h00000AB1);

    // W1C with hardware pulse: a pulse on instance 2 sets only instance 2
    hw_done(2, 1'b1);
    tick(2);
    hw_done(2, 1'b0);
    tick(3);
    chk_rd("W1C_EVT0", ch(0, 8), 32'h00000000);
    chk_rd("W1C_EVT1", ch(1, 8), 32'h00000000);
    chk_rd("W1C_EVT2_SET", ch(2, 8), 32'h00000001);
    hw_errs(1, 2'b10);
    tick(2);
    hw_errs(1, 2'b00);
    tick(3);
    chk_rd("W1C_EVT1_ERRS", ch(1, 8), 32'h00000008);
    chk_rd("W1C_EVT2_UNCHANGED", ch(2, 8), 32'h00000001);
    // clearing through instance 0 clears neither of the other instances
    bus_write(ch(0, 8), 32'hFFFFFFFF);
    chk_rd("W1C_EVT1_AFTER_CLEAR0", ch(1, 8), 32'h00000008);
    chk_rd("W1C_EVT2_AFTER_CLEAR0", ch(2, 8), 32'h00000001);
    // the hardware pulse wins over the software clear of the same cycle (pulse held across the write)
    hw_done(2, 1'b1);
    tick(2);
    bus_write(ch(2, 8), 32'h00000001);
    chk_rd("W1C_HW_PRIORITY", ch(2, 8), 32'h00000001);
    hw_done(2, 1'b0);
    tick(3);
    bus_write(ch(2, 8), 32'h00000001);
    chk_rd("W1C_SW_CLEAR2", ch(2, 8), 32'h00000000);
    chk_rd("W1C_EVT1_AFTER_CLEAR2", ch(1, 8), 32'h00000008);
    bus_write(ch(1, 8), 32'h0000000C);
    chk_rd("W1C_SW_CLEAR1", ch(1, 8), 32'h00000000);

    // Self-clearing: software sets one instance, hardware clears per instance
    bus_write(ch(1, 12), 32'h00000001);
    tick(1);
    check("SC_OUT_START1", out_start(1), 32'h1);
    check("SC_OUT_START0", out_start(0), 32'h0);
    check("SC_OUT_START2", out_start(2), 32'h0);
    chk_rd("SC_CMD1_READABLE", ch(1, 12), 32'h00000001);
    hw_start_clear(0, 1'b1);
    tick(2);
    hw_start_clear(0, 1'b0);
    tick(3);
    check("SC_OUT_START1_AFTER_CLEAR0", out_start(1), 32'h1);
    hw_start_clear(1, 1'b1);
    tick(2);
    hw_start_clear(1, 1'b0);
    tick(3);
    check("SC_OUT_START1_CLEARED", out_start(1), 32'h0);
    bus_write(ch(2, 12), 32'h00000500);
    tick(1);
    check("SC_OUT_MSTART2", out_mstart(2), 32'h5);
    check("SC_OUT_MSTART1", out_mstart(1), 32'h0);
    hw_mstart_clear(2, 4'b0001);
    tick(2);
    hw_mstart_clear(2, 4'b0000);
    tick(3);
    check("SC_OUT_MSTART2_CLEARED", out_mstart(2), 32'h4);
    chk_rd("SC_CMD2_READABLE", ch(2, 12), 32'h00000400);

    // Change of state: instance 1 sees its own SIG change, a multi-bit LVL change hits instance 2 only
    hw_sig(1, 1'b1);
    tick(4);
    chk_rd("COS_SIG1", ch(1, 8), 32'h00000030);
    chk_rd("COS_EVT0", ch(0, 8), 32'h00000000);
    chk_rd("COS_EVT2", ch(2, 8), 32'h00000000);
    bus_write(ch(1, 8), 32'h00000020);
    chk_rd("COS_SIG1_CLEARED", ch(1, 8), 32'h00000010);
    hw_lvl(2, 4'h5);
    tick(4);
    chk_rd("COS_LVL2", ch(2, 8), 32'h0000F500);
    chk_rd("COS_LVL1", ch(1, 8), 32'h00000010);
    chk_rd("COS_LVL0", ch(0, 8), 32'h00000000);
    bus_write(ch(2, 8), 32'h0000F000);
    chk_rd("COS_LVL2_CLEARED", ch(2, 8), 32'h00000500);

    // Padding inside the stride and addresses around the array are unmapped
    chk_rd("PAD_READ_0", ch(0, 'h10), 32'h00000000);
    chk_rd("PAD_READ_1", ch(1, 'h1C), 32'h00000000);
    chk_rd("PAD_READ_2", ch(2, 'h10), 32'h00000000);
    chk_rd("PAD_READ_BEFORE", 'h0C, 32'h00000000);
    chk_rd("PAD_READ_AFTER", ch(3, 0), 32'h00000000);
    bus_write(ch(0, 'h10), 32'hFFFFFFFF);
    bus_write(ch(1, 'h14), 32'hFFFFFFFF);
    bus_write(ch(3, 0), 32'hFFFFFFFF);
    chk_rd("PAD_CFG0", ch(0, 0), 32'h00000005);
    chk_rd("PAD_CFG1", ch(1, 0), 32'h00000233);
    chk_rd("PAD_CFG2", ch(2, 0), 32'h00000105);
    chk_rd("PAD_CMD0", ch(0, 12), 32'h00000000);

    // Flat arrays: read-only counters, W1C flags, read-write registers
    hw_cnt(0, 16'h1111);
    hw_cnt(1, 16'h2222);
    hw_cnt(3, 16'h4444);
    tick(3);
    chk_rd("FLAT_SAMPLE0", 'h100, 32'h00001111);
    chk_rd("FLAT_SAMPLE1", 'h104, 32'h00002222);
    chk_rd("FLAT_SAMPLE2", 'h108, 32'h00000000);
    chk_rd("FLAT_SAMPLE3", 'h10C, 32'h00004444);
    hw_hit(1, 1'b1);
    tick(2);
    hw_hit(1, 1'b0);
    tick(3);
    chk_rd("FLAT_FLAGS0", 'h110, 32'h00000000);
    chk_rd("FLAT_FLAGS1", 'h114, 32'h00000001);
    bus_write('h110, 32'h00000001);
    chk_rd("FLAT_FLAGS1_AFTER_CLEAR0", 'h114, 32'h00000001);
    bus_write('h114, 32'h00000001);
    chk_rd("FLAT_FLAGS1_CLEARED", 'h114, 32'h00000000);
    bus_write('h124, 32'hDEADBEEF);
    chk_rd("FLAT_SCRATCH0", 'h120, 32'h00000000);
    chk_rd("FLAT_SCRATCH1", 'h124, 32'hDEADBEEF);
    check("FLAT_OUT_SCRATCH1", out_scratch(1), 32'hDEADBEEF);
    check("FLAT_OUT_SCRATCH0", out_scratch(0), 32'h00000000);

    // Registers without fields: the whole word is the value
    bus_write('h134, 32'h12345678);
    chk_rd("RAW0_UNTOUCHED", 'h130, 32'h5A000001);
    chk_rd("RAW1", 'h134, 32'h12345678);
    bus_write('h134, 32'hFFFFFFFF, 4'b0010);
    chk_rd("RAW1_BYTE", 'h134, 32'h1234FF78);
    check("OUT_RAW0", out_raw(0), 32'h5A000001);
    check("OUT_RAW1", out_raw(1), 32'h1234FF78);
    hw_rawin(0, 32'h0BADF00D);
    hw_rawin(1, 32'hC0FFEE01);
    hw_pair_live(1, 32'h89ABCDEF);
    tick(3);
    bus_write('h13C, 32'h00000000);
    chk_rd("RAWIN0", 'h138, 32'h0BADF00D);
    chk_rd("RAWIN1_READ_ONLY", 'h13C, 32'hC0FFEE01);
    bus_write('h158, 32'h76543210);
    chk_rd("PAIR_WORD0_UNTOUCHED", 'h150, 32'h00000000);
    chk_rd("PAIR_WORD1", 'h158, 32'h76543210);
    chk_rd("PAIR_LIVE0", 'h154, 32'h00000000);
    chk_rd("PAIR_LIVE1", 'h15C, 32'h89ABCDEF);
    check("OUT_PAIR_WORD0", out_pair_word(0), 32'h00000000);
    check("OUT_PAIR_WORD1", out_pair_word(1), 32'h76543210);

    // Scalars before and after the arrays
    bus_write('h00, 32'h00000001);
    chk_rd("SCALAR_CTRL", 'h00, 32'h00000001);
    bus_write('h140, 32'hA5A5A5A5);
    chk_rd("SCALAR_TAIL", 'h140, 32'hA5A5A5A5);
    chk_rd("SCALAR_CFG1_STILL", ch(1, 0), 32'h00000233);

    if (errors == 0) $display("==== ARRAYS DONE: ALL PASS ====");
    else $display("==== ARRAYS DONE: %0d FAIL ====", errors);
    $finish;
  end
endmodule
