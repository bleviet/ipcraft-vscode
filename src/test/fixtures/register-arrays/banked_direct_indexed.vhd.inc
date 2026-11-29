    -- The direct array DIRECT in the indexed style: an array indexed by the instance.
    impure function out_direct(i : natural) return std_logic_vector is
    begin
      return regs_out.direct(i).v;
    end function;
