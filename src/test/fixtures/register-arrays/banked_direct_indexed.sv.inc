  // The direct array DIRECT in the indexed style: a packed array indexed by the instance.
  function automatic logic [31:0] out_direct(input int i);
    case (i)
      0: return 32'(regs_out.direct[0].v);
      default: return 32'(regs_out.direct[1].v);
    endcase
  endfunction
