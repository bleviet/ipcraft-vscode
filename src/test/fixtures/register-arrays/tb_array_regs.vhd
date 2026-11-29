-- Behavioral testbench for the generated array_regs register file, shared by the
-- flat and the indexed register-array style. Everything is checked through the
-- bus, so the two styles must give the same results; only the hardware side
-- (the accessors that drive regs_in and observe regs_out) differs, and is
-- spliced in from accessors_flat.vhd.inc or accessors_indexed.vhd.inc at the
-- marker below. Driven by src/test/integration/register-arrays-indexed.test.ts,
-- once per style and per G_REG_WRITE.
--
-- Address map: CTRL 0x00; CH (group array, 3 x 0x20) at 0x10 with CFG +0x0,
-- STAT +0x4, EVT +0x8, CMD +0xC (+0x10..+0x1C is padding inside the stride);
-- SAMPLE 0x100 (4), FLAGS 0x110 (2), SCRATCH 0x120 (2), RAW 0x130 (2) with a
-- stride of 4; TAIL 0x140.
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.array_regs_pkg.all;

entity tb_array_regs is
  generic (
    G_REG_WRITE : boolean := false
  );
end entity;

architecture sim of tb_array_regs is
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
  dut : entity work.array_regs_regs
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

    -- @ACCESSORS@

    function ch(i : natural; reg_off : natural) return natural is
    begin
      return 16#10# + 16#20# * i + reg_off;
    end function;

    procedure chk_rd(name : string; raddr : natural; exp : std_logic_vector(31 downto 0)) is
    begin
      bus_read(raddr);
      chk(name, rd_data, exp);
    end procedure;
  begin
    wait for 33 ns;
    wait until rising_edge(clk);
    rst <= '0';
    tick(2);

    -- Reset values: GAIN resets to 5 in every instance, scalars after the arrays are intact
    chk_rd("RST_CFG0", ch(0, 0), x"00000005");
    chk_rd("RST_CFG1", ch(1, 0), x"00000005");
    chk_rd("RST_CFG2", ch(2, 0), x"00000005");
    chk_rd("RST_TAIL", 16#140#, x"0000CAFE");
    chk_rd("RST_SCRATCH0", 16#120#, x"00000000");

    -- Read-write element register: writing instance 1 leaves 0 and 2 alone
    bus_write(ch(1, 0), x"00000233");
    chk_rd("RW_CFG0_UNTOUCHED", ch(0, 0), x"00000005");
    chk_rd("RW_CFG1", ch(1, 0), x"00000233");
    chk_rd("RW_CFG2_UNTOUCHED", ch(2, 0), x"00000005");
    chk("RW_OUT_GAIN1", out_gain(1), x"33");
    chk("RW_OUT_GAIN0", out_gain(0), x"05");
    chk("RW_OUT_GAIN2", out_gain(2), x"05");
    bus_write(ch(2, 0), x"00000102", "0010");  -- byte 1 only: MODE = 1, GAIN unchanged
    chk_rd("RW_CFG2_PARTIAL", ch(2, 0), x"00000105");
    chk_rd("RW_CFG1_AFTER", ch(1, 0), x"00000233");

    -- Read-only element register driven by hardware per instance; software writes are ignored
    hw_stat(1, '1', x"AB");
    tick(2);
    chk_rd("RO_STAT0", ch(0, 4), x"00000000");
    chk_rd("RO_STAT1", ch(1, 4), x"00000AB1");
    chk_rd("RO_STAT2", ch(2, 4), x"00000000");
    bus_write(ch(1, 4), x"FFFFFFFF");
    chk_rd("RO_STAT1_SW_WRITE_IGNORED", ch(1, 4), x"00000AB1");

    -- W1C with hardware pulse: a pulse on instance 2 sets only instance 2
    hw_done(2, '1');
    tick(1);
    hw_done(2, '0');
    tick(1);
    chk_rd("W1C_EVT0", ch(0, 8), x"00000000");
    chk_rd("W1C_EVT1", ch(1, 8), x"00000000");
    chk_rd("W1C_EVT2_SET", ch(2, 8), x"00000001");
    hw_errs(1, "10");
    tick(1);
    hw_errs(1, "00");
    tick(1);
    chk_rd("W1C_EVT1_ERRS", ch(1, 8), x"00000008");
    chk_rd("W1C_EVT2_UNCHANGED", ch(2, 8), x"00000001");
    -- clearing through instance 0 clears neither of the other instances
    bus_write(ch(0, 8), x"FFFFFFFF");
    chk_rd("W1C_EVT1_AFTER_CLEAR0", ch(1, 8), x"00000008");
    chk_rd("W1C_EVT2_AFTER_CLEAR0", ch(2, 8), x"00000001");
    -- the hardware pulse wins over the software clear of the same cycle (pulse held across the write)
    hw_done(2, '1');
    bus_write(ch(2, 8), x"00000001");
    chk_rd("W1C_HW_PRIORITY", ch(2, 8), x"00000001");
    hw_done(2, '0');
    bus_write(ch(2, 8), x"00000001");
    chk_rd("W1C_SW_CLEAR2", ch(2, 8), x"00000000");
    chk_rd("W1C_EVT1_AFTER_CLEAR2", ch(1, 8), x"00000008");
    bus_write(ch(1, 8), x"0000000C");
    chk_rd("W1C_SW_CLEAR1", ch(1, 8), x"00000000");

    -- Self-clearing: software sets one instance, hardware clears per instance
    bus_write(ch(1, 12), x"00000001");
    tick(1);
    chk("SC_OUT_START1", out_start(1), "1");
    chk("SC_OUT_START0", out_start(0), "0");
    chk("SC_OUT_START2", out_start(2), "0");
    chk_rd("SC_CMD1_READABLE", ch(1, 12), x"00000001");
    hw_start_clear(0, '1');
    tick(1);
    hw_start_clear(0, '0');
    tick(1);
    chk("SC_OUT_START1_AFTER_CLEAR0", out_start(1), "1");
    hw_start_clear(1, '1');
    tick(1);
    hw_start_clear(1, '0');
    tick(1);
    chk("SC_OUT_START1_CLEARED", out_start(1), "0");
    bus_write(ch(2, 12), x"00000500");
    tick(1);
    chk("SC_OUT_MSTART2", out_mstart(2), "0101");
    chk("SC_OUT_MSTART1", out_mstart(1), "0000");
    hw_mstart_clear(2, "0001");
    tick(1);
    hw_mstart_clear(2, "0000");
    tick(1);
    chk("SC_OUT_MSTART2_CLEARED", out_mstart(2), "0100");
    chk_rd("SC_CMD2_READABLE", ch(2, 12), x"00000400");

    -- Change of state: instance 1 sees its own SIG change, a multi-bit LVL change hits instance 2 only
    hw_sig(1, '1');
    tick(3);
    chk_rd("COS_SIG1", ch(1, 8), x"00000030");
    chk_rd("COS_EVT0", ch(0, 8), x"00000000");
    chk_rd("COS_EVT2", ch(2, 8), x"00000000");
    bus_write(ch(1, 8), x"00000020");
    chk_rd("COS_SIG1_CLEARED", ch(1, 8), x"00000010");
    hw_lvl(2, x"5");
    tick(3);
    chk_rd("COS_LVL2", ch(2, 8), x"0000F500");
    chk_rd("COS_LVL1", ch(1, 8), x"00000010");
    chk_rd("COS_LVL0", ch(0, 8), x"00000000");
    bus_write(ch(2, 8), x"0000F000");
    chk_rd("COS_LVL2_CLEARED", ch(2, 8), x"00000500");

    -- Padding inside the stride and addresses around the array are unmapped
    chk_rd("PAD_READ_0", ch(0, 16#10#), x"00000000");
    chk_rd("PAD_READ_1", ch(1, 16#1C#), x"00000000");
    chk_rd("PAD_READ_2", ch(2, 16#10#), x"00000000");
    chk_rd("PAD_READ_BEFORE", 16#0C#, x"00000000");
    chk_rd("PAD_READ_AFTER", ch(3, 0), x"00000000");
    bus_write(ch(0, 16#10#), x"FFFFFFFF");
    bus_write(ch(1, 16#14#), x"FFFFFFFF");
    bus_write(ch(3, 0), x"FFFFFFFF");
    chk_rd("PAD_CFG0", ch(0, 0), x"00000005");
    chk_rd("PAD_CFG1", ch(1, 0), x"00000233");
    chk_rd("PAD_CFG2", ch(2, 0), x"00000105");
    chk_rd("PAD_CMD0", ch(0, 12), x"00000000");

    -- Flat arrays: read-only counters, W1C flags, read-write registers with and without fields
    hw_cnt(0, x"1111");
    hw_cnt(1, x"2222");
    hw_cnt(3, x"4444");
    tick(2);
    chk_rd("FLAT_SAMPLE0", 16#100#, x"00001111");
    chk_rd("FLAT_SAMPLE1", 16#104#, x"00002222");
    chk_rd("FLAT_SAMPLE2", 16#108#, x"00000000");
    chk_rd("FLAT_SAMPLE3", 16#10C#, x"00004444");
    hw_hit(1, '1');
    tick(1);
    hw_hit(1, '0');
    tick(1);
    chk_rd("FLAT_FLAGS0", 16#110#, x"00000000");
    chk_rd("FLAT_FLAGS1", 16#114#, x"00000001");
    bus_write(16#110#, x"00000001");
    chk_rd("FLAT_FLAGS1_AFTER_CLEAR0", 16#114#, x"00000001");
    bus_write(16#114#, x"00000001");
    chk_rd("FLAT_FLAGS1_CLEARED", 16#114#, x"00000000");
    bus_write(16#124#, x"DEADBEEF");
    chk_rd("FLAT_SCRATCH0", 16#120#, x"00000000");
    chk_rd("FLAT_SCRATCH1", 16#124#, x"DEADBEEF");
    chk("FLAT_OUT_SCRATCH1", out_scratch(1), x"DEADBEEF");
    chk("FLAT_OUT_SCRATCH0", out_scratch(0), x"00000000");
    bus_write(16#134#, x"12345678");
    chk_rd("FLAT_RAW0", 16#130#, x"00000000");
    chk_rd("FLAT_RAW1", 16#134#, x"12345678");
    chk("FLAT_OUT_RAW1", out_raw(1), x"12345678");
    chk("FLAT_OUT_RAW0", out_raw(0), x"00000000");

    -- Scalars before and after the arrays
    bus_write(16#00#, x"00000001");
    chk_rd("SCALAR_CTRL", 16#00#, x"00000001");
    bus_write(16#140#, x"A5A5A5A5");
    chk_rd("SCALAR_TAIL", 16#140#, x"A5A5A5A5");
    chk_rd("SCALAR_CFG1_STILL", ch(1, 0), x"00000233");

    if errors = 0 then
      report "==== ARRAYS DONE: ALL PASS ====" severity note;
    else
      report "==== ARRAYS DONE: " & integer'image(errors) & " FAIL ====" severity error;
    end if;
    done <= true;
    wait;
  end process;
end architecture;
