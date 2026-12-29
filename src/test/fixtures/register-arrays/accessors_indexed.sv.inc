  // Hardware-side accessors of the indexed style: packed arrays indexed by the instance.
  // A tool that cannot index a packed array inside a struct with a variable gets a case of
  // constant indices; the interface of the DUT is regs_in.ch[i].stat.busy for any i.
  task automatic hw_stat(input int i, input logic busy, input logic [7:0] level);
    case (i)
      0: begin regs_in_next.ch[0].stat.busy = busy; regs_in_next.ch[0].stat.level = level; end
      1: begin regs_in_next.ch[1].stat.busy = busy; regs_in_next.ch[1].stat.level = level; end
      default: begin regs_in_next.ch[2].stat.busy = busy; regs_in_next.ch[2].stat.level = level; end
    endcase
  endtask

  task automatic hw_done(input int i, input logic v);
    case (i)
      0: regs_in_next.ch[0].evt_pulse.done_pulse = v;
      1: regs_in_next.ch[1].evt_pulse.done_pulse = v;
      default: regs_in_next.ch[2].evt_pulse.done_pulse = v;
    endcase
  endtask

  task automatic hw_errs(input int i, input logic [1:0] v);
    case (i)
      0: regs_in_next.ch[0].evt_pulse.errs_pulse = v;
      1: regs_in_next.ch[1].evt_pulse.errs_pulse = v;
      default: regs_in_next.ch[2].evt_pulse.errs_pulse = v;
    endcase
  endtask

  task automatic hw_sig(input int i, input logic v);
    case (i)
      0: regs_in_next.ch[0].evt_val.sig = v;
      1: regs_in_next.ch[1].evt_val.sig = v;
      default: regs_in_next.ch[2].evt_val.sig = v;
    endcase
  endtask

  task automatic hw_lvl(input int i, input logic [3:0] v);
    case (i)
      0: regs_in_next.ch[0].evt_val.lvl = v;
      1: regs_in_next.ch[1].evt_val.lvl = v;
      default: regs_in_next.ch[2].evt_val.lvl = v;
    endcase
  endtask

  task automatic hw_start_clear(input int i, input logic v);
    case (i)
      0: regs_in_next.ch[0].cmd_clear.start_clear = v;
      1: regs_in_next.ch[1].cmd_clear.start_clear = v;
      default: regs_in_next.ch[2].cmd_clear.start_clear = v;
    endcase
  endtask

  task automatic hw_mstart_clear(input int i, input logic [3:0] v);
    case (i)
      0: regs_in_next.ch[0].cmd_clear.mstart_clear = v;
      1: regs_in_next.ch[1].cmd_clear.mstart_clear = v;
      default: regs_in_next.ch[2].cmd_clear.mstart_clear = v;
    endcase
  endtask

  task automatic hw_cnt(input int i, input logic [15:0] v);
    case (i)
      0: regs_in_next.sample[0].cnt = v;
      1: regs_in_next.sample[1].cnt = v;
      2: regs_in_next.sample[2].cnt = v;
      default: regs_in_next.sample[3].cnt = v;
    endcase
  endtask

  task automatic hw_hit(input int i, input logic v);
    case (i)
      0: regs_in_next.flags_pulse[0].hit_pulse = v;
      default: regs_in_next.flags_pulse[1].hit_pulse = v;
    endcase
  endtask

  function automatic logic [31:0] out_gain(input int i);
    case (i)
      0: return 32'(regs_out.ch[0].cfg.gain);
      1: return 32'(regs_out.ch[1].cfg.gain);
      default: return 32'(regs_out.ch[2].cfg.gain);
    endcase
  endfunction

  function automatic logic [31:0] out_start(input int i);
    case (i)
      0: return 32'(regs_out.ch[0].cmd.start);
      1: return 32'(regs_out.ch[1].cmd.start);
      default: return 32'(regs_out.ch[2].cmd.start);
    endcase
  endfunction

  function automatic logic [31:0] out_mstart(input int i);
    case (i)
      0: return 32'(regs_out.ch[0].cmd.mstart);
      1: return 32'(regs_out.ch[1].cmd.mstart);
      default: return 32'(regs_out.ch[2].cmd.mstart);
    endcase
  endfunction

  function automatic logic [31:0] out_scratch(input int i);
    case (i)
      0: return 32'(regs_out.scratch[0].value);
      default: return 32'(regs_out.scratch[1].value);
    endcase
  endfunction

  function automatic logic [31:0] out_raw(input int i);
    case (i)
      0: return regs_out.raw[0].value;
      default: return regs_out.raw[1].value;
    endcase
  endfunction

  function automatic logic [31:0] out_pair_word(input int i);
    case (i)
      0: return regs_out.pair[0].word.value;
      default: return regs_out.pair[1].word.value;
    endcase
  endfunction

  task automatic hw_rawin(input int i, input logic [31:0] v);
    case (i)
      0: regs_in_next.rawin[0].value = v;
      default: regs_in_next.rawin[1].value = v;
    endcase
  endtask

  task automatic hw_pair_live(input int i, input logic [31:0] v);
    case (i)
      0: regs_in_next.pair[0].live.value = v;
      default: regs_in_next.pair[1].live.value = v;
    endcase
  endtask
