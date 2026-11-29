-- Behavioral testbench for the generated banked_regs register file, shared by the flat and the
-- indexed register-array style: the banked arrays (CH, BK, PGA) are rendered with array types in
-- both, so only the direct array DIRECT differs between the styles, and its accessors are
-- spliced in from banked_direct_flat.vhd.inc or banked_direct_indexed.vhd.inc at the first marker
-- below (the accessors of the banked arrays, common to both, at the second). Driven by
-- src/test/integration/register-arrays-indexed.test.ts, once per style and per G_REG_WRITE.
--
-- Address map: CTRL 0x00; SEL 0x04 (INDEX [3:0] selects CH and BK, MODE [9:8], LIVE [15:12] read
-- only); PG 0x08 (PAGE selects PGA); CH window 0x40..0x5F with CFG +0x0, STAT +0x4, EVT +0x8,
-- CMD +0xC (+0x10..+0x1C is padding), 3 instances; BK window 0x80, 3 instances; PGA window 0x90,
-- 2 instances; DIRECT 0x100 (2, direct array); TAIL 0x140.
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.banked_regs_pkg.all;

entity tb_banked_regs is
  generic (
    G_REG_WRITE : boolean := false
  );
end entity;

architecture sim of tb_banked_regs is
  signal clk      : std_logic := '0';
  signal rst      : std_logic := '1';
  signal wr_en    : std_logic := '0';
  signal wr_addr  : std_logic_vector(C_ADDR_WIDTH-1 downto 0) := (others => '0');
  signal wr_data  : std_logic_vector(31 downto 0) := (others => '0');
  signal wr_strb  : std_logic_vector(3 downto 0) := (others => '0');
  signal rd_en    : std_logic := '0';
  signal rd_addr  : std_logic_vector(C_ADDR_WIDTH-1 downto 0) := (others => '0');
  signal rd_data  : std_logic_vector(31 downto 0);
  signal rd_valid : std_logic;
  signal regs_out : t_regs_sw2hw;
  signal regs_in  : t_regs_hw2sw := C_REGS_HW2SW_RESET;
  signal done     : boolean := false;
begin
  dut : entity work.banked_regs_regs
    generic map(G_REG_WRITE => G_REG_WRITE)
    port map(clk=>clk, rst=>rst, wr_en=>wr_en, wr_addr=>wr_addr, wr_data=>wr_data,
             wr_strb=>wr_strb, rd_en=>rd_en, rd_addr=>rd_addr, rd_data=>rd_data,
             rd_valid=>rd_valid, regs_out=>regs_out, regs_in=>regs_in);

  clk <= not clk after 5 ns when not done else '0';

  stim : process
    variable errors : integer := 0;

    procedure chk(name : string; got : std_logic_vector; exp : std_logic_vector) is
    begin
      if got = exp then
        report "PASS " & name & " = 0x" & to_hstring(got);
      else
        report "FAIL " & name & " got=0x" & to_hstring(got) & " exp=0x" & to_hstring(exp) severity error;
        errors := errors + 1;
      end if;
    end procedure;

    -- wr_addr, wr_data and wr_strb stay stable one cycle past wr_en: with G_REG_WRITE
    -- the register write happens in that cycle.
    procedure bus_write(waddr : natural; wdata : std_logic_vector(31 downto 0); strb : std_logic_vector(3 downto 0) := "1111") is
    begin
      wait until rising_edge(clk);
      wr_en <= '1'; wr_addr <= std_logic_vector(to_unsigned(waddr, C_ADDR_WIDTH));
      wr_data <= wdata; wr_strb <= strb;
      wait until rising_edge(clk);
      wr_en <= '0';
      wait until rising_edge(clk);
      wr_data <= (others=>'0'); wr_strb <= "0000";
    end procedure;

    procedure bus_read(raddr : natural) is
    begin
      wait until rising_edge(clk);
      rd_en <= '1'; rd_addr <= std_logic_vector(to_unsigned(raddr, C_ADDR_WIDTH));
      wait until rising_edge(clk);
      rd_en <= '0';
      wait for 1 ns;
    end procedure;

    procedure tick(n : natural := 1) is
    begin
      for k in 1 to n loop
        wait until rising_edge(clk);
      end loop;
      wait for 1 ns;
    end procedure;

    procedure chk_rd(name : string; raddr : natural; exp : std_logic_vector(31 downto 0)) is
    begin
      bus_read(raddr);
      chk(name, rd_data, exp);
    end procedure;

    -- software selects the instance of CH and BK / of PGA
    procedure sel(i : natural) is
    begin
      bus_write(16#04#, std_logic_vector(to_unsigned(i, 32)));
    end procedure;

    procedure page(i : natural) is
    begin
      bus_write(16#08#, std_logic_vector(to_unsigned(i, 32)));
    end procedure;

    -- @DIRECT_ACCESSORS@

    -- @BANKED_ACCESSORS@

    constant CFG  : natural := 16#40#;
    constant STAT : natural := 16#44#;
    constant EVT  : natural := 16#48#;
    constant CMD  : natural := 16#4C#;
    constant BK   : natural := 16#80#;
    constant PGA  : natural := 16#90#;
  begin
    wait for 33 ns;
    wait until rising_edge(clk);
    rst <= '0';
    tick(2);

    -- Reset values: the selector is 0, GAIN resets to 5 in every instance, scalars are intact
    chk_rd("RST_SEL", 16#04#, x"00000000");
    chk_rd("RST_CFG", CFG, x"00000005");
    chk_rd("RST_TAIL", 16#140#, x"0000CAFE");

    -- Select-then-write reaches only the selected instance (hardware side of all instances)
    sel(1);
    bus_write(CFG, x"00000233");
    tick(2);
    chk("RW_OUT_GAIN1", out_gain(1), x"33");
    chk("RW_OUT_GAIN0", out_gain(0), x"05");
    chk("RW_OUT_GAIN2", out_gain(2), x"05");
    chk_rd("RW_CFG_SEL1", CFG, x"00000233");
    sel(0);
    chk_rd("RW_CFG_SEL0", CFG, x"00000005");
    sel(2);
    chk_rd("RW_CFG_SEL2", CFG, x"00000005");
    bus_write(CFG, x"00000102", "0010");  -- byte 1 only: MODE = 1, GAIN unchanged
    chk_rd("RW_CFG2_PARTIAL", CFG, x"00000105");
    sel(1);
    chk_rd("RW_CFG_SEL1_AFTER", CFG, x"00000233");

    -- Read-only element register driven by hardware per instance; software writes are ignored
    hw_stat(1, '1', x"AB");
    tick(2);
    sel(0);
    chk_rd("RO_STAT_SEL0", STAT, x"00000000");
    sel(1);
    chk_rd("RO_STAT_SEL1", STAT, x"00000AB1");
    sel(2);
    chk_rd("RO_STAT_SEL2", STAT, x"00000000");
    sel(1);
    bus_write(STAT, x"FFFFFFFF");
    chk_rd("RO_STAT_SW_WRITE_IGNORED", STAT, x"00000AB1");

    -- W1C with hardware pulse: a pulse on instance 2 sets it, visible only with selector 2
    sel(0);
    hw_done(2, '1');
    tick(2);
    hw_done(2, '0');
    tick(3);
    chk_rd("W1C_EVT_SEL0", EVT, x"00000000");
    sel(1);
    chk_rd("W1C_EVT_SEL1", EVT, x"00000000");
    sel(2);
    chk_rd("W1C_EVT_SEL2_SET", EVT, x"00000001");
    -- clearing through instance 0 clears neither of the other instances
    sel(0);
    bus_write(EVT, x"FFFFFFFF");
    sel(2);
    chk_rd("W1C_EVT_SEL2_AFTER_CLEAR0", EVT, x"00000001");
    -- the hardware pulse wins over the software clear of the same cycle (pulse held across the write)
    hw_done(2, '1');
    tick(2);
    bus_write(EVT, x"00000001");
    chk_rd("W1C_HW_PRIORITY", EVT, x"00000001");
    hw_done(2, '0');
    tick(3);
    bus_write(EVT, x"00000001");
    chk_rd("W1C_SW_CLEAR2", EVT, x"00000000");
    -- multi-bit W1C on instance 1
    hw_errs(1, "10");
    tick(2);
    hw_errs(1, "00");
    tick(3);
    sel(1);
    chk_rd("W1C_EVT_SEL1_ERRS", EVT, x"00000008");
    sel(2);
    chk_rd("W1C_EVT_SEL2_NO_ERRS", EVT, x"00000000");
    sel(1);
    bus_write(EVT, x"0000000C");
    chk_rd("W1C_SW_CLEAR1", EVT, x"00000000");

    -- Self-clearing: software sets the selected instance, hardware clears per instance
    sel(1);
    bus_write(CMD, x"00000001");
    tick(1);
    chk("SC_OUT_START1", out_start(1), "1");
    chk("SC_OUT_START0", out_start(0), "0");
    chk("SC_OUT_START2", out_start(2), "0");
    chk_rd("SC_CMD_SEL1_READABLE", CMD, x"00000001");
    hw_start_clear(0, '1');
    tick(1);
    hw_start_clear(0, '0');
    tick(2);
    chk("SC_OUT_START1_AFTER_CLEAR0", out_start(1), "1");
    hw_start_clear(1, '1');
    tick(1);
    hw_start_clear(1, '0');
    tick(2);
    chk("SC_OUT_START1_CLEARED", out_start(1), "0");
    sel(2);
    bus_write(CMD, x"00000500");
    tick(1);
    chk("SC_OUT_MSTART2", out_mstart(2), "0101");
    chk("SC_OUT_MSTART1", out_mstart(1), "0000");
    hw_mstart_clear(2, "0001");
    tick(1);
    hw_mstart_clear(2, "0000");
    tick(2);
    chk("SC_OUT_MSTART2_CLEARED", out_mstart(2), "0100");
    chk_rd("SC_CMD_SEL2_READABLE", CMD, x"00000400");

    -- Change of state: instance 1 sees its own SIG change, a multi-bit LVL change hits instance 2
    hw_sig(1, '1');
    tick(4);
    sel(1);
    chk_rd("COS_SIG1", EVT, x"00000030");
    sel(0);
    chk_rd("COS_EVT_SEL0", EVT, x"00000000");
    sel(2);
    chk_rd("COS_EVT_SEL2", EVT, x"00000000");
    sel(1);
    bus_write(EVT, x"00000020");
    chk_rd("COS_SIG1_CLEARED", EVT, x"00000010");
    hw_lvl(2, x"5");
    tick(4);
    sel(2);
    chk_rd("COS_LVL2", EVT, x"0000F500");
    sel(1);
    chk_rd("COS_LVL_SEL1", EVT, x"00000010");
    sel(2);
    bus_write(EVT, x"0000F000");
    chk_rd("COS_LVL2_CLEARED", EVT, x"00000500");

    -- BK shares the selector of CH
    sel(2);
    bus_write(BK, x"DEADBEEF");
    tick(2);
    chk("BK_OUT2", out_bk(2), x"DEADBEEF");
    chk("BK_OUT0", out_bk(0), x"00000000");
    chk("BK_OUT1", out_bk(1), x"00000000");
    chk_rd("BK_SEL2", BK, x"DEADBEEF");
    sel(0);
    chk_rd("BK_SEL0", BK, x"00000000");

    -- Selector values of count or more select nothing: reads return 0, writes are ignored
    sel(1);
    bus_write(BK, x"12345678");
    for v in 3 to 15 loop
      sel(v);
      chk_rd("OOR_CFG_" & integer'image(v), CFG, x"00000000");
      chk_rd("OOR_STAT_" & integer'image(v), STAT, x"00000000");
      chk_rd("OOR_EVT_" & integer'image(v), EVT, x"00000000");
      chk_rd("OOR_CMD_" & integer'image(v), CMD, x"00000000");
      chk_rd("OOR_BK_" & integer'image(v), BK, x"00000000");
    end loop;
    sel(5);
    bus_write(CFG, x"FFFFFFFF");
    bus_write(EVT, x"FFFFFFFF");
    bus_write(CMD, x"FFFFFFFF");
    bus_write(BK, x"FFFFFFFF");
    tick(1);
    chk("OOR_OUT_GAIN0", out_gain(0), x"05");
    chk("OOR_OUT_GAIN1", out_gain(1), x"33");
    chk("OOR_OUT_GAIN2", out_gain(2), x"05");
    chk("OOR_OUT_START1", out_start(1), "0");
    chk("OOR_OUT_START2", out_start(2), "0");
    chk("OOR_OUT_BK0", out_bk(0), x"00000000");
    chk("OOR_OUT_BK1", out_bk(1), x"12345678");
    chk("OOR_OUT_BK2", out_bk(2), x"DEADBEEF");
    -- hardware events still reach every instance while nothing is selected
    hw_done(0, '1');
    tick(2);
    hw_done(0, '0');
    tick(3);
    sel(0);
    chk_rd("OOR_HW_PULSE_SEL0", EVT, x"00000001");
    sel(1);
    chk_rd("OOR_BK_SEL1_INTACT", BK, x"12345678");
    chk_rd("OOR_CFG_SEL1_INTACT", CFG, x"00000233");

    -- Padding inside the window and addresses around it are unmapped
    chk_rd("PAD_READ_50", 16#50#, x"00000000");
    chk_rd("PAD_READ_54", 16#54#, x"00000000");
    chk_rd("PAD_READ_5C", 16#5C#, x"00000000");
    chk_rd("PAD_READ_BEFORE", 16#3C#, x"00000000");
    chk_rd("PAD_READ_AFTER_WINDOW", 16#60#, x"00000000");
    bus_write(16#50#, x"FFFFFFFF");
    bus_write(16#60#, x"FFFFFFFF");
    bus_write(16#64#, x"FFFFFFFF");
    chk_rd("PAD_CFG_SEL1", CFG, x"00000233");
    chk("PAD_OUT_GAIN0", out_gain(0), x"05");
    chk("PAD_OUT_GAIN2", out_gain(2), x"05");

    -- PGA: a banked array with a one-bit selector
    page(1);
    bus_write(PGA, x"00001234");
    tick(2);
    chk("PGA_OUT1", out_pga(1), x"1234");
    chk("PGA_OUT0", out_pga(0), x"0000");
    chk_rd("PGA_PAGE1", PGA, x"00001234");
    page(0);
    chk_rd("PGA_PAGE0", PGA, x"00000000");
    chk_rd("PG_READ0", 16#08#, x"00000000");
    page(1);
    chk_rd("PG_READ1", 16#08#, x"00000001");

    -- SEL shares its register with a read-write and a read-only field
    hw_live(x"A");
    tick(2);
    bus_write(16#04#, x"00000102");
    chk_rd("SEL_MIXED_READ", 16#04#, x"0000A102");
    bus_write(CFG, x"00000077");
    tick(2);
    chk("SEL_MIXED_OUT_GAIN2", out_gain(2), x"77");
    chk_rd("SEL_MIXED_CFG_SEL2", CFG, x"00000077");
    bus_write(16#04#, x"FFFFFFFF");
    chk_rd("SEL_LIVE_READ_ONLY", 16#04#, x"0000A30F");
    chk_rd("SEL_INVALID_CFG", CFG, x"00000000");
    sel(0);
    chk_rd("SEL_BACK_TO_0", 16#04#, x"0000A000");

    -- The direct array and the scalars around the banked arrays are unaffected
    bus_write(16#100#, x"11111111");
    bus_write(16#104#, x"22222222");
    chk_rd("DIRECT_0", 16#100#, x"11111111");
    chk_rd("DIRECT_1", 16#104#, x"22222222");
    chk("DIRECT_OUT_0", out_direct(0), x"11111111");
    chk("DIRECT_OUT_1", out_direct(1), x"22222222");
    bus_write(16#00#, x"00000001");
    chk_rd("SCALAR_CTRL", 16#00#, x"00000001");
    bus_write(16#140#, x"A5A5A5A5");
    chk_rd("SCALAR_TAIL", 16#140#, x"A5A5A5A5");

    if errors = 0 then
      report "==== BANKED DONE: ALL PASS ====" severity note;
    else
      report "==== BANKED DONE: " & integer'image(errors) & " FAIL ====" severity error;
    end if;
    done <= true;
    wait;
  end process;
end architecture;
