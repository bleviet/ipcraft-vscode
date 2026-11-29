    -- Hardware-side accessors of the flat style: every array instance is a record of its own.
    procedure hw_stat(i : natural; busy : std_logic; level : std_logic_vector(7 downto 0)) is
    begin
      case i is
        when 0 => regs_in.ch_0_stat.busy <= busy; regs_in.ch_0_stat.level <= level;
        when 1 => regs_in.ch_1_stat.busy <= busy; regs_in.ch_1_stat.level <= level;
        when others => regs_in.ch_2_stat.busy <= busy; regs_in.ch_2_stat.level <= level;
      end case;
    end procedure;

    procedure hw_done(i : natural; v : std_logic) is
    begin
      case i is
        when 0 => regs_in.ch_0_evt_pulse.done_pulse <= v;
        when 1 => regs_in.ch_1_evt_pulse.done_pulse <= v;
        when others => regs_in.ch_2_evt_pulse.done_pulse <= v;
      end case;
    end procedure;

    procedure hw_errs(i : natural; v : std_logic_vector(1 downto 0)) is
    begin
      case i is
        when 0 => regs_in.ch_0_evt_pulse.errs_pulse <= v;
        when 1 => regs_in.ch_1_evt_pulse.errs_pulse <= v;
        when others => regs_in.ch_2_evt_pulse.errs_pulse <= v;
      end case;
    end procedure;

    procedure hw_sig(i : natural; v : std_logic) is
    begin
      case i is
        when 0 => regs_in.ch_0_evt_val.sig <= v;
        when 1 => regs_in.ch_1_evt_val.sig <= v;
        when others => regs_in.ch_2_evt_val.sig <= v;
      end case;
    end procedure;

    procedure hw_lvl(i : natural; v : std_logic_vector(3 downto 0)) is
    begin
      case i is
        when 0 => regs_in.ch_0_evt_val.lvl <= v;
        when 1 => regs_in.ch_1_evt_val.lvl <= v;
        when others => regs_in.ch_2_evt_val.lvl <= v;
      end case;
    end procedure;

    procedure hw_start_clear(i : natural; v : std_logic) is
    begin
      case i is
        when 0 => regs_in.ch_0_cmd_clear.start_clear <= v;
        when 1 => regs_in.ch_1_cmd_clear.start_clear <= v;
        when others => regs_in.ch_2_cmd_clear.start_clear <= v;
      end case;
    end procedure;

    procedure hw_mstart_clear(i : natural; v : std_logic_vector(3 downto 0)) is
    begin
      case i is
        when 0 => regs_in.ch_0_cmd_clear.mstart_clear <= v;
        when 1 => regs_in.ch_1_cmd_clear.mstart_clear <= v;
        when others => regs_in.ch_2_cmd_clear.mstart_clear <= v;
      end case;
    end procedure;

    procedure hw_cnt(i : natural; v : std_logic_vector(15 downto 0)) is
    begin
      case i is
        when 0 => regs_in.sample_0.cnt <= v;
        when 1 => regs_in.sample_1.cnt <= v;
        when 2 => regs_in.sample_2.cnt <= v;
        when others => regs_in.sample_3.cnt <= v;
      end case;
    end procedure;

    procedure hw_hit(i : natural; v : std_logic) is
    begin
      case i is
        when 0 => regs_in.flags_0_pulse.hit_pulse <= v;
        when others => regs_in.flags_1_pulse.hit_pulse <= v;
      end case;
    end procedure;

    impure function out_gain(i : natural) return std_logic_vector is
    begin
      case i is
        when 0 => return regs_out.ch_0_cfg.gain;
        when 1 => return regs_out.ch_1_cfg.gain;
        when others => return regs_out.ch_2_cfg.gain;
      end case;
    end function;

    impure function out_start(i : natural) return std_logic_vector is
    begin
      case i is
        when 0 => return "" & regs_out.ch_0_cmd.start;
        when 1 => return "" & regs_out.ch_1_cmd.start;
        when others => return "" & regs_out.ch_2_cmd.start;
      end case;
    end function;

    impure function out_mstart(i : natural) return std_logic_vector is
    begin
      case i is
        when 0 => return regs_out.ch_0_cmd.mstart;
        when 1 => return regs_out.ch_1_cmd.mstart;
        when others => return regs_out.ch_2_cmd.mstart;
      end case;
    end function;

    impure function out_scratch(i : natural) return std_logic_vector is
    begin
      case i is
        when 0 => return regs_out.scratch_0.value;
        when others => return regs_out.scratch_1.value;
      end case;
    end function;

    impure function out_raw(i : natural) return std_logic_vector is
    begin
      case i is
        when 0 => return regs_out.raw_0;
        when others => return regs_out.raw_1;
      end case;
    end function;
