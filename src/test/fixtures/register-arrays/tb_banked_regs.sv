// Behavioral testbench for the generated banked_regs register file (SystemVerilog), shared by the
// flat and the indexed register-array style: the banked arrays (CH, BK, PGA) are rendered with
// array types in both, so only the direct array DIRECT differs between the styles, and its
// accessors are spliced in from banked_direct_flat.sv.inc or banked_direct_indexed.sv.inc at the
// first marker below (the accessors of the banked arrays, common to both, at the second). Driven
// by src/test/integration/register-arrays-indexed.test.ts.
//
// Address map: CTRL 0x00; SEL 0x04 (INDEX [3:0] selects CH and BK, MODE [9:8], LIVE [15:12] read
// only); PG 0x08 (PAGE selects PGA); CH window 0x40..0x5F with CFG +0x0, STAT +0x4, EVT +0x8,
// CMD +0xC (+0x10..+0x1C is padding), 3 instances; BK window 0x80, 3 instances; PGA window 0x90,
// 2 instances; DIRECT 0x100 (2, direct array); TAIL 0x140.
//
// regs_in is driven only through a clocked shadow register (regs_in_next -> regs_in).
`timescale 1ns/1ps
module tb_banked_regs;
  import banked_regs_pkg::*;

  logic clk = 0;
  logic rst;
  logic wr_en; logic [C_ADDR_WIDTH-1:0] wr_addr; logic [31:0] wr_data; logic [3:0] wr_strb;
  logic rd_en; logic [C_ADDR_WIDTH-1:0] rd_addr; logic [31:0] rd_data; logic rd_valid;
  regs_sw2hw_t regs_out;
  regs_hw2sw_t regs_in;
  regs_hw2sw_t regs_in_next;

  integer errors = 0;

  banked_regs_regs dut(.*);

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

  task automatic check(input string name, input [31:0] got, input [31:0] exp);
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

  task automatic chk_rd(input string name, input [C_ADDR_WIDTH-1:0] addr, input [31:0] exp);
    logic [31:0] v;
    bus_read(addr, v);
    check(name, v, exp);
  endtask

  // software selects the instance of CH and BK / of PGA
  task automatic sel(input int i);
    bus_write('h04, 32'(i));
  endtask

  task automatic page(input int i);
    bus_write('h08, 32'(i));
  endtask

  localparam logic [C_ADDR_WIDTH-1:0] CFG  = 'h40;
  localparam logic [C_ADDR_WIDTH-1:0] STAT = 'h44;
  localparam logic [C_ADDR_WIDTH-1:0] EVT  = 'h48;
  localparam logic [C_ADDR_WIDTH-1:0] CMD  = 'h4C;
  localparam logic [C_ADDR_WIDTH-1:0] BK   = 'h80;
  localparam logic [C_ADDR_WIDTH-1:0] PGA  = 'h90;

  // @DIRECT_ACCESSORS@

  // @BANKED_ACCESSORS@

  initial begin
    wr_en=0; wr_addr=0; wr_data=0; wr_strb=0; rd_en=0; rd_addr=0;
    regs_in_next = '0;
    rst = 1;
    repeat (3) @(posedge clk);
    @(posedge clk); rst = 0;
    tick(2);

    // Reset values: the selector is 0, GAIN resets to 5 in every instance, scalars are intact
    chk_rd("RST_SEL", 'h04, 32'h00000000);
    chk_rd("RST_CFG", CFG, 32'h00000005);
    chk_rd("RST_TAIL", 'h140, 32'h0000CAFE);

    // Select-then-write reaches only the selected instance (hardware side of all instances)
    sel(1);
    bus_write(CFG, 32'h00000233);
    tick(2);
    check("RW_OUT_GAIN1", out_gain(1), 32'h33);
    check("RW_OUT_GAIN0", out_gain(0), 32'h05);
    check("RW_OUT_GAIN2", out_gain(2), 32'h05);
    chk_rd("RW_CFG_SEL1", CFG, 32'h00000233);
    sel(0);
    chk_rd("RW_CFG_SEL0", CFG, 32'h00000005);
    sel(2);
    chk_rd("RW_CFG_SEL2", CFG, 32'h00000005);
    bus_write(CFG, 32'h00000102, 4'b0010);  // byte 1 only: MODE = 1, GAIN unchanged
    chk_rd("RW_CFG2_PARTIAL", CFG, 32'h00000105);
    sel(1);
    chk_rd("RW_CFG_SEL1_AFTER", CFG, 32'h00000233);

    // Read-only element register driven by hardware per instance; software writes are ignored
    hw_stat(1, 1'b1, 8'hAB);
    tick(3);
    sel(0);
    chk_rd("RO_STAT_SEL0", STAT, 32'h00000000);
    sel(1);
    chk_rd("RO_STAT_SEL1", STAT, 32'h00000AB1);
    sel(2);
    chk_rd("RO_STAT_SEL2", STAT, 32'h00000000);
    sel(1);
    bus_write(STAT, 32'hFFFFFFFF);
    chk_rd("RO_STAT_SW_WRITE_IGNORED", STAT, 32'h00000AB1);

    // W1C with hardware pulse: a pulse on instance 2 sets it, visible only with selector 2
    sel(0);
    hw_done(2, 1'b1);
    tick(2);
    hw_done(2, 1'b0);
    tick(3);
    chk_rd("W1C_EVT_SEL0", EVT, 32'h00000000);
    sel(1);
    chk_rd("W1C_EVT_SEL1", EVT, 32'h00000000);
    sel(2);
    chk_rd("W1C_EVT_SEL2_SET", EVT, 32'h00000001);
    // clearing through instance 0 clears neither of the other instances
    sel(0);
    bus_write(EVT, 32'hFFFFFFFF);
    sel(2);
    chk_rd("W1C_EVT_SEL2_AFTER_CLEAR0", EVT, 32'h00000001);
    // the hardware pulse wins over the software clear of the same cycle (pulse held across the write)
    hw_done(2, 1'b1);
    tick(2);
    bus_write(EVT, 32'h00000001);
    chk_rd("W1C_HW_PRIORITY", EVT, 32'h00000001);
    hw_done(2, 1'b0);
    tick(3);
    bus_write(EVT, 32'h00000001);
    chk_rd("W1C_SW_CLEAR2", EVT, 32'h00000000);
    // multi-bit W1C on instance 1
    hw_errs(1, 2'b10);
    tick(2);
    hw_errs(1, 2'b00);
    tick(3);
    sel(1);
    chk_rd("W1C_EVT_SEL1_ERRS", EVT, 32'h00000008);
    sel(2);
    chk_rd("W1C_EVT_SEL2_NO_ERRS", EVT, 32'h00000000);
    sel(1);
    bus_write(EVT, 32'h0000000C);
    chk_rd("W1C_SW_CLEAR1", EVT, 32'h00000000);

    // Self-clearing: software sets the selected instance, hardware clears per instance
    sel(1);
    bus_write(CMD, 32'h00000001);
    tick(1);
    check("SC_OUT_START1", out_start(1), 32'h1);
    check("SC_OUT_START0", out_start(0), 32'h0);
    check("SC_OUT_START2", out_start(2), 32'h0);
    chk_rd("SC_CMD_SEL1_READABLE", CMD, 32'h00000001);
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
    sel(2);
    bus_write(CMD, 32'h00000500);
    tick(1);
    check("SC_OUT_MSTART2", out_mstart(2), 32'h5);
    check("SC_OUT_MSTART1", out_mstart(1), 32'h0);
    hw_mstart_clear(2, 4'b0001);
    tick(2);
    hw_mstart_clear(2, 4'b0000);
    tick(3);
    check("SC_OUT_MSTART2_CLEARED", out_mstart(2), 32'h4);
    chk_rd("SC_CMD_SEL2_READABLE", CMD, 32'h00000400);

    // Change of state: instance 1 sees its own SIG change, a multi-bit LVL change hits instance 2
    hw_sig(1, 1'b1);
    tick(4);
    sel(1);
    chk_rd("COS_SIG1", EVT, 32'h00000030);
    sel(0);
    chk_rd("COS_EVT_SEL0", EVT, 32'h00000000);
    sel(2);
    chk_rd("COS_EVT_SEL2", EVT, 32'h00000000);
    sel(1);
    bus_write(EVT, 32'h00000020);
    chk_rd("COS_SIG1_CLEARED", EVT, 32'h00000010);
    hw_lvl(2, 4'h5);
    tick(4);
    sel(2);
    chk_rd("COS_LVL2", EVT, 32'h0000F500);
    sel(1);
    chk_rd("COS_LVL_SEL1", EVT, 32'h00000010);
    sel(2);
    bus_write(EVT, 32'h0000F000);
    chk_rd("COS_LVL2_CLEARED", EVT, 32'h00000500);

    // BK shares the selector of CH
    sel(2);
    bus_write(BK, 32'hDEADBEEF);
    tick(2);
    check("BK_OUT2", out_bk(2), 32'hDEADBEEF);
    check("BK_OUT0", out_bk(0), 32'h00000000);
    check("BK_OUT1", out_bk(1), 32'h00000000);
    chk_rd("BK_SEL2", BK, 32'hDEADBEEF);
    sel(0);
    chk_rd("BK_SEL0", BK, 32'h00000000);

    // Selector values of count or more select nothing: reads return 0, writes are ignored
    sel(1);
    bus_write(BK, 32'h12345678);
    for (int v = 3; v <= 15; v++) begin
      sel(v);
      chk_rd($sformatf("OOR_CFG_%0d", v), CFG, 32'h00000000);
      chk_rd($sformatf("OOR_STAT_%0d", v), STAT, 32'h00000000);
      chk_rd($sformatf("OOR_EVT_%0d", v), EVT, 32'h00000000);
      chk_rd($sformatf("OOR_CMD_%0d", v), CMD, 32'h00000000);
      chk_rd($sformatf("OOR_BK_%0d", v), BK, 32'h00000000);
    end
    sel(5);
    bus_write(CFG, 32'hFFFFFFFF);
    bus_write(EVT, 32'hFFFFFFFF);
    bus_write(CMD, 32'hFFFFFFFF);
    bus_write(BK, 32'hFFFFFFFF);
    tick(1);
    check("OOR_OUT_GAIN0", out_gain(0), 32'h05);
    check("OOR_OUT_GAIN1", out_gain(1), 32'h33);
    check("OOR_OUT_GAIN2", out_gain(2), 32'h05);
    check("OOR_OUT_START1", out_start(1), 32'h0);
    check("OOR_OUT_START2", out_start(2), 32'h0);
    check("OOR_OUT_BK0", out_bk(0), 32'h00000000);
    check("OOR_OUT_BK1", out_bk(1), 32'h12345678);
    check("OOR_OUT_BK2", out_bk(2), 32'hDEADBEEF);
    // hardware events still reach every instance while nothing is selected
    hw_done(0, 1'b1);
    tick(2);
    hw_done(0, 1'b0);
    tick(3);
    sel(0);
    chk_rd("OOR_HW_PULSE_SEL0", EVT, 32'h00000001);
    sel(1);
    chk_rd("OOR_BK_SEL1_INTACT", BK, 32'h12345678);
    chk_rd("OOR_CFG_SEL1_INTACT", CFG, 32'h00000233);

    // Padding inside the window and addresses around it are unmapped
    chk_rd("PAD_READ_50", 'h50, 32'h00000000);
    chk_rd("PAD_READ_54", 'h54, 32'h00000000);
    chk_rd("PAD_READ_5C", 'h5C, 32'h00000000);
    chk_rd("PAD_READ_BEFORE", 'h3C, 32'h00000000);
    chk_rd("PAD_READ_AFTER_WINDOW", 'h60, 32'h00000000);
    bus_write('h50, 32'hFFFFFFFF);
    bus_write('h60, 32'hFFFFFFFF);
    bus_write('h64, 32'hFFFFFFFF);
    chk_rd("PAD_CFG_SEL1", CFG, 32'h00000233);
    check("PAD_OUT_GAIN0", out_gain(0), 32'h05);
    check("PAD_OUT_GAIN2", out_gain(2), 32'h05);

    // PGA: a banked array with a one-bit selector
    page(1);
    bus_write(PGA, 32'h00001234);
    tick(2);
    check("PGA_OUT1", out_pga(1), 32'h1234);
    check("PGA_OUT0", out_pga(0), 32'h0000);
    chk_rd("PGA_PAGE1", PGA, 32'h00001234);
    page(0);
    chk_rd("PGA_PAGE0", PGA, 32'h00000000);
    chk_rd("PG_READ0", 'h08, 32'h00000000);
    page(1);
    chk_rd("PG_READ1", 'h08, 32'h00000001);

    // SEL shares its register with a read-write and a read-only field
    hw_live(4'hA);
    tick(3);
    bus_write('h04, 32'h00000102);
    chk_rd("SEL_MIXED_READ", 'h04, 32'h0000A102);
    bus_write(CFG, 32'h00000077);
    tick(2);
    check("SEL_MIXED_OUT_GAIN2", out_gain(2), 32'h77);
    chk_rd("SEL_MIXED_CFG_SEL2", CFG, 32'h00000077);
    bus_write('h04, 32'hFFFFFFFF);
    chk_rd("SEL_LIVE_READ_ONLY", 'h04, 32'h0000A30F);
    chk_rd("SEL_INVALID_CFG", CFG, 32'h00000000);
    sel(0);
    chk_rd("SEL_BACK_TO_0", 'h04, 32'h0000A000);

    // The direct array and the scalars around the banked arrays are unaffected
    bus_write('h100, 32'h11111111);
    bus_write('h104, 32'h22222222);
    chk_rd("DIRECT_0", 'h100, 32'h11111111);
    chk_rd("DIRECT_1", 'h104, 32'h22222222);
    check("DIRECT_OUT_0", out_direct(0), 32'h11111111);
    check("DIRECT_OUT_1", out_direct(1), 32'h22222222);
    bus_write('h00, 32'h00000001);
    chk_rd("SCALAR_CTRL", 'h00, 32'h00000001);
    bus_write('h140, 32'hA5A5A5A5);
    chk_rd("SCALAR_TAIL", 'h140, 32'hA5A5A5A5);

    if (errors == 0) $display("==== BANKED DONE: ALL PASS ====");
    else $display("==== BANKED DONE: %0d FAIL ====", errors);
    $finish;
  end
endmodule
