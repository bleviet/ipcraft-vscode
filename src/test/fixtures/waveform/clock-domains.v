// Signals of several clocks. The names say which clock a signal belongs to.
//   iverilog -g2012 -o clock-domains clock-domains.v && vvp clock-domains -fst
`timescale 1ns/1ps

module counter (input clk, input rst_n, output reg [7:0] count, output wrap);
  assign wrap = &count[2:0];
  always @(posedge clk or negedge rst_n)
    if (!rst_n) count <= 0;
    else count <= count + 1;
endmodule

module sync (input clk, input from_100, output reg to_74);
  reg meta;
  always @(posedge clk) {to_74, meta} <= {meta, from_100};
endmodule

module tb;
  reg clk_200 = 0, clk_100 = 0, clk_74 = 0, clk_div4 = 0, rst_n = 1;
  reg [1:0] phase_100 = 0;
  reg enable_100 = 0, enable_low = 0, falling_100 = 0, delayed_100 = 0;
  wire clk_100_n = ~clk_100;
  // The clock gate opens after most signals have changed many times.
  wire clk_gated = clk_100 & enable_low;
  wire [7:0] count_200, count_100, count_74, count_div4, count_gated;
  wire wrap_200, wrap_100, wrap_74, wrap_div4, wrap_gated;
  wire mixed = wrap_100 ^ wrap_74;

  always #2.5 clk_200 = ~clk_200;
  always #5 clk_100 = ~clk_100;
  always #6.734 clk_74 = ~clk_74;
  always @(posedge clk_100) begin
    phase_100 <= phase_100 + 1;
    clk_div4 <= phase_100[1];
    enable_100 <= $time > 1000;
    delayed_100 <= #1 phase_100[0];
  end
  always @(negedge clk_100) begin
    falling_100 <= count_100[0];
    enable_low <= enable_100;
  end

  counter u_200 (clk_200, rst_n, count_200, wrap_200);
  counter u_100 (clk_100, rst_n, count_100, wrap_100);
  counter u_74 (clk_74, rst_n, count_74, wrap_74);
  counter u_div4 (clk_div4, rst_n, count_div4, wrap_div4);
  counter u_gated (clk_gated, rst_n, count_gated, wrap_gated);
  sync u_sync (clk_74, count_100[2], to_74);

  initial begin
    $dumpfile("clock-domains.fst");
    $dumpvars(0, tb);
    #1 rst_n = 0;
    #22 rst_n = 1;
    // On no edge of a clock.
    #1980.3 rst_n = 0;
    #0.4 rst_n = 1;
    #500 $finish;
  end
endmodule
