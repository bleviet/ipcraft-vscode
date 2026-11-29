  // The direct array DIRECT in the flat style: every instance is a struct of its own.
  function automatic logic [31:0] out_direct(input int i);
    case (i)
      0: return 32'(regs_out.direct_0.v);
      default: return 32'(regs_out.direct_1.v);
    endcase
  endfunction
