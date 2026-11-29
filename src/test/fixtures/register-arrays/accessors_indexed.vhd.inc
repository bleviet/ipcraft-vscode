    -- Hardware-side accessors of the indexed style: array types indexed by the instance.
    procedure hw_stat(i : natural; busy : std_logic; level : std_logic_vector(7 downto 0)) is
    begin
      regs_in.ch(i).stat.busy <= busy;
      regs_in.ch(i).stat.level <= level;
    end procedure;

    procedure hw_done(i : natural; v : std_logic) is
    begin
      regs_in.ch(i).evt_pulse.done_pulse <= v;
    end procedure;

    procedure hw_errs(i : natural; v : std_logic_vector(1 downto 0)) is
    begin
      regs_in.ch(i).evt_pulse.errs_pulse <= v;
    end procedure;

    procedure hw_sig(i : natural; v : std_logic) is
    begin
      regs_in.ch(i).evt_val.sig <= v;
    end procedure;

    procedure hw_lvl(i : natural; v : std_logic_vector(3 downto 0)) is
    begin
      regs_in.ch(i).evt_val.lvl <= v;
    end procedure;

    procedure hw_start_clear(i : natural; v : std_logic) is
    begin
      regs_in.ch(i).cmd_clear.start_clear <= v;
    end procedure;

    procedure hw_mstart_clear(i : natural; v : std_logic_vector(3 downto 0)) is
    begin
      regs_in.ch(i).cmd_clear.mstart_clear <= v;
    end procedure;

    procedure hw_cnt(i : natural; v : std_logic_vector(15 downto 0)) is
    begin
      regs_in.sample(i).cnt <= v;
    end procedure;

    procedure hw_hit(i : natural; v : std_logic) is
    begin
      regs_in.flags_pulse(i).hit_pulse <= v;
    end procedure;

    impure function out_gain(i : natural) return std_logic_vector is
    begin
      return regs_out.ch(i).cfg.gain;
    end function;

    impure function out_start(i : natural) return std_logic_vector is
    begin
      return "" & regs_out.ch(i).cmd.start;
    end function;

    impure function out_mstart(i : natural) return std_logic_vector is
    begin
      return regs_out.ch(i).cmd.mstart;
    end function;

    impure function out_scratch(i : natural) return std_logic_vector is
    begin
      return regs_out.scratch(i).value;
    end function;

    impure function out_raw(i : natural) return std_logic_vector is
    begin
      return regs_out.raw(i);
    end function;
