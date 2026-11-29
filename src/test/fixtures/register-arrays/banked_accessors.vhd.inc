    -- Hardware-side accessors of the banked arrays and of SEL: hardware sees every instance.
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

    procedure hw_live(v : std_logic_vector(3 downto 0)) is
    begin
      regs_in.sel_val.live <= v;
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

    impure function out_bk(i : natural) return std_logic_vector is
    begin
      return regs_out.bk(i).val;
    end function;

    impure function out_pga(i : natural) return std_logic_vector is
    begin
      return regs_out.pga(i).v;
    end function;
