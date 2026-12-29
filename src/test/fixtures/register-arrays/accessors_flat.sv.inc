  // Hardware-side accessors of the flat style: every array instance is a struct of its own.
  task automatic hw_stat(input int i, input logic busy, input logic [7:0] level);
    case (i)
      0: begin regs_in_next.ch_0_stat.busy = busy; regs_in_next.ch_0_stat.level = level; end
      1: begin regs_in_next.ch_1_stat.busy = busy; regs_in_next.ch_1_stat.level = level; end
      default: begin regs_in_next.ch_2_stat.busy = busy; regs_in_next.ch_2_stat.level = level; end
    endcase
  endtask

  task automatic hw_done(input int i, input logic v);
    case (i)
      0: regs_in_next.ch_0_evt_pulse.done_pulse = v;
      1: regs_in_next.ch_1_evt_pulse.done_pulse = v;
      default: regs_in_next.ch_2_evt_pulse.done_pulse = v;
    endcase
  endtask

  task automatic hw_errs(input int i, input logic [1:0] v);
    case (i)
      0: regs_in_next.ch_0_evt_pulse.errs_pulse = v;
      1: regs_in_next.ch_1_evt_pulse.errs_pulse = v;
      default: regs_in_next.ch_2_evt_pulse.errs_pulse = v;
    endcase
  endtask

  task automatic hw_sig(input int i, input logic v);
    case (i)
      0: regs_in_next.ch_0_evt_val.sig = v;
      1: regs_in_next.ch_1_evt_val.sig = v;
      default: regs_in_next.ch_2_evt_val.sig = v;
    endcase
  endtask

  task automatic hw_lvl(input int i, input logic [3:0] v);
    case (i)
      0: regs_in_next.ch_0_evt_val.lvl = v;
      1: regs_in_next.ch_1_evt_val.lvl = v;
      default: regs_in_next.ch_2_evt_val.lvl = v;
    endcase
  endtask

  task automatic hw_start_clear(input int i, input logic v);
    case (i)
      0: regs_in_next.ch_0_cmd_clear.start_clear = v;
      1: regs_in_next.ch_1_cmd_clear.start_clear = v;
      default: regs_in_next.ch_2_cmd_clear.start_clear = v;
    endcase
  endtask

  task automatic hw_mstart_clear(input int i, input logic [3:0] v);
    case (i)
      0: regs_in_next.ch_0_cmd_clear.mstart_clear = v;
      1: regs_in_next.ch_1_cmd_clear.mstart_clear = v;
      default: regs_in_next.ch_2_cmd_clear.mstart_clear = v;
    endcase
  endtask

  task automatic hw_cnt(input int i, input logic [15:0] v);
    case (i)
      0: regs_in_next.sample_0.cnt = v;
      1: regs_in_next.sample_1.cnt = v;
      2: regs_in_next.sample_2.cnt = v;
      default: regs_in_next.sample_3.cnt = v;
    endcase
  endtask

  task automatic hw_hit(input int i, input logic v);
    case (i)
      0: regs_in_next.flags_0_pulse.hit_pulse = v;
      default: regs_in_next.flags_1_pulse.hit_pulse = v;
    endcase
  endtask

  function automatic logic [31:0] out_gain(input int i);
    case (i)
      0: return 32'(regs_out.ch_0_cfg.gain);
      1: return 32'(regs_out.ch_1_cfg.gain);
      default: return 32'(regs_out.ch_2_cfg.gain);
    endcase
  endfunction

  function automatic logic [31:0] out_start(input int i);
    case (i)
      0: return 32'(regs_out.ch_0_cmd.start);
      1: return 32'(regs_out.ch_1_cmd.start);
      default: return 32'(regs_out.ch_2_cmd.start);
    endcase
  endfunction

  function automatic logic [31:0] out_mstart(input int i);
    case (i)
      0: return 32'(regs_out.ch_0_cmd.mstart);
      1: return 32'(regs_out.ch_1_cmd.mstart);
      default: return 32'(regs_out.ch_2_cmd.mstart);
    endcase
  endfunction

  function automatic logic [31:0] out_scratch(input int i);
    case (i)
      0: return 32'(regs_out.scratch_0.value);
      default: return 32'(regs_out.scratch_1.value);
    endcase
  endfunction

  function automatic logic [31:0] out_raw(input int i);
    case (i)
      0: return regs_out.raw_0.value;
      default: return regs_out.raw_1.value;
    endcase
  endfunction

  function automatic logic [31:0] out_pair_word(input int i);
    case (i)
      0: return regs_out.pair_0_word.value;
      default: return regs_out.pair_1_word.value;
    endcase
  endfunction

  task automatic hw_rawin(input int i, input logic [31:0] v);
    case (i)
      0: regs_in_next.rawin_0.value = v;
      default: regs_in_next.rawin_1.value = v;
    endcase
  endtask

  task automatic hw_pair_live(input int i, input logic [31:0] v);
    case (i)
      0: regs_in_next.pair_0_live.value = v;
      default: regs_in_next.pair_1_live.value = v;
    endcase
  endtask
