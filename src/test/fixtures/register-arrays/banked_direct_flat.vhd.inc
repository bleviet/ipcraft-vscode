    -- The direct array DIRECT in the flat style: every instance is a record of its own.
    impure function out_direct(i : natural) return std_logic_vector is
    begin
      case i is
        when 0 => return regs_out.direct_0.v;
        when others => return regs_out.direct_1.v;
      end case;
    end function;
