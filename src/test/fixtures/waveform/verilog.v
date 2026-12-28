// iverilog -o /tmp/verilog.vvp verilog.v && vvp /tmp/verilog.vvp && vcd2fst verilog.vcd verilog.fst
`timescale 1ns / 100ps
module counter (input clk, input enable, output reg [7:0] count);
  initial count = 0;
  always @(posedge clk) if (enable) count <= count + 1;
endmodule

module tb;
  reg clk = 0;
  reg enable;
  wire [7:0] count;
  wire [3:0] bus = count[0] ? 4'b1zx0 : 4'b0101;
  reg [69:0] wide = 0;
  real level = 0.5;
  event strobe;

  counter dut (.clk(clk), .enable(enable), .count(count));

  always #5 clk = ~clk;
  always @(posedge clk) wide <= {wide[68:0], 1'b1};
  initial begin
    $dumpfile("verilog.vcd");
    $dumpvars(0, tb);
    #12 enable = 1;
    #10 level = -1.25;
    -> strobe;
    #20 -> strobe;
    #8 $finish;
  end
endmodule
