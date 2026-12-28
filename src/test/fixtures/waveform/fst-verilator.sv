// Made by Verilator 5.032: --binary --trace-fst --trace-structs --timescale 1ns/1ns fst-verilator.sv
// An enumeration, a packed struct, an array, and a vector with more than 64 bits.
package colors;
  typedef enum logic [1:0] {RED, GREEN, BLUE} color_t;
  typedef struct packed {
    logic [3:0] level;
    color_t color;
  } pixel_t;
endpackage

module fst_verilator;
  import colors::*;
  logic clk = 0;
  color_t color = RED;
  pixel_t pixel = '0;
  logic [7:0] bytes[2] = '{default: 0};
  logic [99:0] wide = 1;
  real ratio = 1.0;
  int count = 0;

  always #5 clk = ~clk;
  always @(posedge clk) begin
    count <= count + 1;
    color <= color_t'((count + 1) % 3);
    pixel <= '{level: 4'(count), color: color};
    bytes[count % 2] <= 8'(count + 8'h10);
    wide <= {wide[59:0], wide[99:60]};
    ratio <= ratio * -1.5;
    if (count == 3) $finish;
  end
  initial begin
    $dumpfile("fst-verilator.fst");
    $dumpvars(0, fst_verilator);
  end
endmodule
