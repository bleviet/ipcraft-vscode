// iverilog -g2012 -o blocks.vvp fst-blocks.v && vvp blocks.vvp -fst
// $dumpflush ends a block of changes, so this small file has several.
// fst-blocks.vcd is from the same run without -fst, and the others are converted from it:
// vcd2fst -Z, vcd2fst -F, and vcd2fst -4 -c, which packs the whole file.
`timescale 1ns / 1ns
module sub (input [1:0] part, output reg q = 0);
  parameter WIDTH = 5;
  always @(part) q <= ^part;
endmodule

module fst_blocks;
  reg clk = 0;
  reg [11:0] count = 0;
  reg [7:0] late;
  wire [3:0] mixed = {count[0], 1'bz, count[1], 1'bx};
  real level = 0.5;
  event tick;
  reg idle = 1;
  reg [99:0] wide = 1;
  wire q;
  sub u (.part(count[4:3]), .q(q));

  always #5 clk = ~clk;
  always @(posedge clk) begin
    count <= count + 3;
    wide <= {wide[98:0], wide[99]};
    level = 0.25 - count;
    if (count % 4 == 0) -> tick;
  end
  initial begin
    $dumpfile("fst-blocks.vcd");
    $dumpvars(0, fst_blocks);
    #100 $dumpflush;
    #20 late = 8'ha5; idle = 0;
    #40 $dumpflush;
    #20 $dumpoff;
    #20 $dumpon;
    #40 $dumpflush;
    #60 $finish;
  end
endmodule
