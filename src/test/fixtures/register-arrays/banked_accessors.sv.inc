  // Hardware-side accessors of the banked arrays and of SEL: hardware sees every instance. A tool
  // that cannot index a packed array inside a struct with a variable gets a case of constant
  // indices; the interface of the DUT is regs_in.ch[i].stat.busy for any i.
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

  task automatic hw_live(input logic [3:0] v);
    regs_in_next.sel_val.live = v;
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

  function automatic logic [31:0] out_bk(input int i);
    case (i)
      0: return 32'(regs_out.bk[0].val);
      1: return 32'(regs_out.bk[1].val);
      default: return 32'(regs_out.bk[2].val);
    endcase
  endfunction

  function automatic logic [31:0] out_pga(input int i);
    case (i)
      0: return 32'(regs_out.pga[0].v);
      default: return 32'(regs_out.pga[1].v);
    endcase
  endfunction
