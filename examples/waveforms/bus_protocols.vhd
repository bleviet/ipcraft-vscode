-- Bus traffic to look at in a waveform viewer: Avalon-MM, Avalon-ST, AXI4, AXI4-Lite and
-- AXI4-Stream. Each interface has a source, a sink and a monitor that stops the simulation
-- when a handshake rule is broken or data arrives wrong. Not synthesizable.

library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use ieee.math_real.all;

package bus_traffic is
  -- Every interface repeats its traffic until then, and completes what it has begun.
  constant RUN_TIME : time := 25 us;

  constant RESP_OKAY   : std_logic_vector(1 downto 0) := "00";
  constant RESP_SLVERR : std_logic_vector(1 downto 0) := "10";
  constant RESP_DECERR : std_logic_vector(1 downto 0) := "11";

  -- Seeds of one process.
  type seeds_t is record
    first, second : positive;
  end record;

  -- '1' with the given probability.
  procedure toss(variable seeds : inout seeds_t; probability : in real; variable result : out std_logic);
  -- Random length 0 .. limit.
  procedure draw(variable seeds : inout seeds_t; limit : in natural; variable result : out natural);

  -- Offers a transfer until it is taken; the payload is set before the call.
  procedure offer(signal clk : in std_logic; signal valid : out std_logic; signal ready : in std_logic);

  -- An offered transfer must stay as it is until it is taken. Call on every clock edge.
  type held_t is record
    waiting : boolean;
    payload : std_logic_vector(127 downto 0);
  end record;
  procedure check_held(variable held : inout held_t; valid, ready : in std_logic;
                       payload : in std_logic_vector; name : in string);

  function pattern(seed : natural; width : positive) return std_logic_vector;
end package;

package body bus_traffic is
  procedure toss(variable seeds : inout seeds_t; probability : in real; variable result : out std_logic) is
    variable value : real;
  begin
    uniform(seeds.first, seeds.second, value);
    result := '1' when value < probability else '0';
  end procedure;

  procedure draw(variable seeds : inout seeds_t; limit : in natural; variable result : out natural) is
    variable value : real;
  begin
    uniform(seeds.first, seeds.second, value);
    result := integer(floor(value * real(limit + 1)));
  end procedure;

  procedure offer(signal clk : in std_logic; signal valid : out std_logic; signal ready : in std_logic) is
  begin
    valid <= '1';
    loop
      wait until rising_edge(clk);
      exit when ready = '1';
    end loop;
    valid <= '0';
  end procedure;

  procedure check_held(variable held : inout held_t; valid, ready : in std_logic;
                       payload : in std_logic_vector; name : in string) is
    variable now_offered : std_logic_vector(127 downto 0) := (others => '0');
  begin
    now_offered(payload'length - 1 downto 0) := payload;
    assert not held.waiting or (valid = '1' and now_offered = held.payload)
      report name & " changed before it was accepted" severity failure;
    held := (waiting => valid = '1' and ready = '0', payload => now_offered);
  end procedure;

  function pattern(seed : natural; width : positive) return std_logic_vector is
    variable result : std_logic_vector(width - 1 downto 0);
    variable state  : unsigned(31 downto 0) := to_unsigned(seed, 32) xor x"9E3779B9";
  begin
    for bit_index in result'reverse_range loop
      state := state(30 downto 0) & (state(31) xor state(21) xor state(1) xor state(0));
      result(bit_index) := state(0) xor state(13);
    end loop;
    return result;
  end function;
end package body;

------------------------------------------------------------------------------------------------
-- Avalon-MM: single and byte writes, bursts, pipelined reads, a decode error
------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.bus_traffic.all;

entity avalon_mm is
  port (clk, reset : in std_logic; done : out std_logic := '0');
end entity;

architecture sim of avalon_mm is
  type phase_t is (RESETTING, SINGLE_WRITES, SINGLE_READS, BYTE_WRITES, BURST_WRITE, BURST_READ,
                   PIPELINED_READS, DECODE_ERROR, FINISHED);
  signal phase : phase_t := RESETTING;
  signal round : natural := 0;

  signal avmm_address       : std_logic_vector(11 downto 0) := (others => '0');
  signal avmm_burstcount    : std_logic_vector(3 downto 0) := x"1";
  signal avmm_read          : std_logic := '0';
  signal avmm_write         : std_logic := '0';
  signal avmm_byteenable    : std_logic_vector(3 downto 0) := x"F";
  signal avmm_writedata     : std_logic_vector(31 downto 0) := (others => '0');
  signal avmm_waitrequest   : std_logic := '1';
  signal avmm_readdata      : std_logic_vector(31 downto 0) := (others => '0');
  signal avmm_readdatavalid : std_logic := '0';
  signal avmm_response      : std_logic_vector(1 downto 0) := RESP_OKAY;

  type memory_t is array (0 to 255) of std_logic_vector(31 downto 0);
  type queue_t is array (0 to 63) of natural;
begin
  host : process
    variable words_asked, words_received : natural := 0;

    procedure next_cycle is
    begin
      wait until rising_edge(clk);
      if avmm_readdatavalid = '1' then
        words_received := words_received + 1;
      end if;
    end procedure;

    -- Longer if read data is still on its way: a write could overtake it.
    procedure settle(cycles : positive) is
      variable passed : natural := 0;
    begin
      while passed < cycles or words_received < words_asked loop
        next_cycle;
        passed := passed + 1;
      end loop;
    end procedure;

    procedure transfer(signal request : out std_logic) is
    begin
      request <= '1';
      loop
        next_cycle;
        exit when avmm_waitrequest = '0';
      end loop;
      request <= '0';
    end procedure;

    procedure write_burst(address, beats : natural; enable : std_logic_vector(3 downto 0) := x"F";
                          seed : natural := 0) is
    begin
      avmm_address    <= std_logic_vector(to_unsigned(address, 12));
      avmm_burstcount <= std_logic_vector(to_unsigned(beats, 4));
      avmm_byteenable <= enable;
      for beat in 0 to beats - 1 loop
        avmm_writedata <= pattern(address + 4 * beat + seed + 10000 * round, 32);
        transfer(avmm_write);
      end loop;
    end procedure;

    procedure read_burst(address, beats : natural) is
    begin
      avmm_address    <= std_logic_vector(to_unsigned(address, 12));
      avmm_burstcount <= std_logic_vector(to_unsigned(beats, 4));
      avmm_byteenable <= x"F";
      transfer(avmm_read);
      words_asked := words_asked + beats;
    end procedure;
  begin
    wait until rising_edge(clk) and reset = '0';
    settle(2);
    while now < RUN_TIME loop
      round <= round + 1;
      phase <= SINGLE_WRITES;
      for i in 0 to 3 loop
        write_burst(16#040# + 4 * i, 1);
        settle(1);
      end loop;
      phase <= SINGLE_READS;
      for i in 0 to 3 loop
        read_burst(16#040# + 4 * i, 1);
        settle(5);
      end loop;
      phase <= BYTE_WRITES;
      write_burst(16#044#, 1, "0001", seed => 5000);
      write_burst(16#048#, 1, "1100", seed => 5000);
      read_burst(16#044#, 1);
      read_burst(16#048#, 1);
      settle(8);
      phase <= BURST_WRITE;
      write_burst(16#100#, 8);
      settle(4);
      phase <= BURST_READ;
      read_burst(16#100#, 8);
      settle(18);
      phase <= PIPELINED_READS;
      for i in 0 to 5 loop
        read_burst(16#100# + 4 * i, 1);
      end loop;
      settle(16);
      phase <= DECODE_ERROR;
      read_burst(16#800#, 1);
      settle(8);
    end loop;
    phase <= FINISHED;
    done  <= '1';
    wait;
  end process;

  agent : process (clk)
    variable seeds    : seeds_t := (11, 23);
    variable memory   : memory_t := (others => (others => '0'));
    variable queue    : queue_t;
    variable pushed   : natural := 0;
    variable popped   : natural := 0;
    variable delay    : natural := 0;
    variable beat     : natural := 0;
    variable word     : natural;
    variable is_busy  : std_logic;
    variable is_ready : std_logic;
  begin
    if rising_edge(clk) then
      avmm_readdatavalid <= '0';
      toss(seeds, 0.8, is_ready);
      if popped < pushed and delay = 0 and is_ready = '1' then
        word := queue(popped mod 64);
        popped := popped + 1;
        avmm_readdatavalid <= '1';
        if word < 256 then
          avmm_readdata <= memory(word);
          avmm_response <= RESP_OKAY;
        else
          avmm_readdata <= x"DEADBEEF";
          avmm_response <= RESP_DECERR;
        end if;
      end if;
      delay := delay - 1 when delay > 0;

      if avmm_waitrequest = '0' and avmm_write = '1' then
        word := to_integer(unsigned(avmm_address(11 downto 2))) + beat;
        for lane in 0 to 3 loop
          if avmm_byteenable(lane) = '1' then
            memory(word)(8 * lane + 7 downto 8 * lane) := avmm_writedata(8 * lane + 7 downto 8 * lane);
          end if;
        end loop;
        beat := beat + 1 when beat + 1 < unsigned(avmm_burstcount) else 0;
      elsif avmm_waitrequest = '0' and avmm_read = '1' then
        delay := 2 when popped = pushed;
        for i in 0 to to_integer(unsigned(avmm_burstcount)) - 1 loop
          queue(pushed mod 64) := to_integer(unsigned(avmm_address(11 downto 2))) + i;
          pushed := pushed + 1;
        end loop;
      end if;
      toss(seeds, 0.35, is_busy);
      avmm_waitrequest <= is_busy or reset;
    end if;
  end process;

  monitor : process (clk)
    variable held     : held_t := (false, (others => '0'));
    variable expected : memory_t := (others => (others => '0'));
    variable queue    : queue_t;
    variable pushed   : natural := 0;
    variable popped   : natural := 0;
    variable beat     : natural := 0;
    variable word     : natural;
  begin
    if rising_edge(clk) and reset = '0' then
      assert not (avmm_read and avmm_write) report "Avalon-MM: read and write together" severity failure;
      check_held(held, avmm_read or avmm_write, not avmm_waitrequest,
                 avmm_read & avmm_write & avmm_address & avmm_burstcount & avmm_byteenable & avmm_writedata,
                 "Avalon-MM command");
      if avmm_readdatavalid = '1' then
        assert popped < pushed report "Avalon-MM: read data nobody asked for" severity failure;
        word := queue(popped mod 64);
        popped := popped + 1;
        if word < 256 then
          assert avmm_response = RESP_OKAY and avmm_readdata = expected(word)
            report "Avalon-MM: wrong read data" severity failure;
        else
          assert avmm_response = RESP_DECERR report "Avalon-MM: error expected" severity failure;
        end if;
      end if;
      if avmm_waitrequest = '0' and avmm_write = '1' then
        word := to_integer(unsigned(avmm_address(11 downto 2))) + beat;
        for lane in 0 to 3 loop
          if avmm_byteenable(lane) = '1' then
            expected(word)(8 * lane + 7 downto 8 * lane) := avmm_writedata(8 * lane + 7 downto 8 * lane);
          end if;
        end loop;
        beat := beat + 1 when beat + 1 < unsigned(avmm_burstcount) else 0;
      elsif avmm_waitrequest = '0' and avmm_read = '1' then
        for i in 0 to to_integer(unsigned(avmm_burstcount)) - 1 loop
          queue(pushed mod 64) := to_integer(unsigned(avmm_address(11 downto 2))) + i;
          pushed := pushed + 1;
        end loop;
      end if;
      assert done = '0' or popped = pushed report "Avalon-MM: read data missing" severity failure;
    end if;
  end process;
end architecture;

------------------------------------------------------------------------------------------------
-- Avalon-ST: packets on several channels, backpressure, empty bytes, a packet with an error
------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.bus_traffic.all;

entity avalon_st is
  port (clk, reset : in std_logic; done : out std_logic := '0');
end entity;

architecture sim of avalon_st is
  signal packet_number : natural := 0;

  -- One beat as described by the format event_list in streams.pkt.yml.
  function to_beat(packet, beat, events : natural) return std_logic_vector is
    variable result : std_logic_vector(31 downto 0) := (others => '0');
  begin
    if beat = 0 then
      result(15 downto 0)  := std_logic_vector(to_unsigned(packet mod 2 ** 16, 16));
      result(19 downto 16) := std_logic_vector(to_unsigned(packet mod 3, 4));
      result(31 downto 24) := std_logic_vector(to_unsigned(events, 8));
    else
      result(7 downto 0)   := std_logic_vector(to_unsigned(16 + (packet * beat) mod 7, 8));
      result(9 downto 8)   := std_logic_vector(to_unsigned((packet + beat) mod 4, 2));
      result(31 downto 12) := std_logic_vector(to_unsigned(25 * (40 * packet + beat) mod 2 ** 20, 20));
    end if;
    return result;
  end function;

  signal avst_data          : std_logic_vector(31 downto 0) := (others => '0');
  signal avst_valid         : std_logic := '0';
  signal avst_ready         : std_logic := '0';
  signal avst_startofpacket : std_logic := '0';
  signal avst_endofpacket   : std_logic := '0';
  signal avst_empty         : std_logic_vector(1 downto 0) := "00";
  signal avst_channel       : std_logic_vector(1 downto 0) := "00";
  signal avst_error         : std_logic := '0';
begin
  source : process
    variable seeds  : seeds_t := (31, 47);
    variable beats  : natural;
    variable gap    : natural;
    variable spare  : natural;
    variable packet : natural := 0;
  begin
    wait until rising_edge(clk) and reset = '0';
    while now < RUN_TIME loop
      packet := packet + 1;
      packet_number <= packet;
      draw(seeds, 10, beats);
      draw(seeds, 3, spare);
      avst_channel <= std_logic_vector(to_unsigned(packet mod 4, 2));
      for beat in 0 to beats loop
        avst_data          <= to_beat(packet, beat, beats);
        avst_startofpacket <= '1' when beat = 0 else '0';
        avst_endofpacket   <= '1' when beat = beats else '0';
        avst_empty         <= std_logic_vector(to_unsigned(spare, 2)) when beat = beats else "00";
        avst_error         <= '1' when packet mod 12 = 7 and beat = beats else '0';
        offer(clk, avst_valid, avst_ready);
        draw(seeds, 5, gap);
        if gap > 3 then
          wait until rising_edge(clk);
        end if;
      end loop;
      avst_startofpacket <= '0';
      avst_endofpacket   <= '0';
      avst_error         <= '0';
      draw(seeds, 6, gap);
      for i in 1 to gap loop
        wait until rising_edge(clk);
      end loop;
    end loop;
    done <= '1';
    wait;
  end process;

  sink : process (clk)
    variable seeds    : seeds_t := (53, 61);
    variable is_ready : std_logic;
  begin
    if rising_edge(clk) then
      toss(seeds, 0.7, is_ready);
      avst_ready <= is_ready and not reset;
    end if;
  end process;

  monitor : process (clk)
    variable held      : held_t := (false, (others => '0'));
    variable in_packet : boolean := false;
    variable packets   : natural := 0;
    variable beat      : natural := 0;
    variable events    : natural := 0;
  begin
    if rising_edge(clk) and reset = '0' then
      check_held(held, avst_valid, avst_ready,
                 avst_data & avst_startofpacket & avst_endofpacket & avst_empty & avst_channel & avst_error,
                 "Avalon-ST beat");
      if avst_valid = '1' and avst_ready = '1' then
        assert (avst_startofpacket = '1') = not in_packet
          report "Avalon-ST: packet start in the wrong place" severity failure;
        if avst_startofpacket = '1' then
          packets := packets + 1;
          beat := 0;
        end if;
        if beat = 0 then
          events := to_integer(unsigned(avst_data(31 downto 24)));
        end if;
        assert avst_data = to_beat(packets, beat, events) report "Avalon-ST: wrong data" severity failure;
        assert (avst_endofpacket = '1') = (beat = events)
          report "Avalon-ST: the length in the header is wrong" severity failure;
        beat := beat + 1;
        in_packet := avst_endofpacket = '0';
      end if;
      assert done = '0' or (packets = packet_number and not in_packet) report "Avalon-ST: packet missing" severity failure;
    end if;
  end process;
end architecture;

------------------------------------------------------------------------------------------------
-- AXI4-Lite: register access, address and data in any order, strobes, error responses
------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.bus_traffic.all;

entity axi4_lite is
  port (aclk, aresetn : in std_logic; done : out std_logic := '0');
end entity;

architecture sim of axi4_lite is
  -- Registers: 0x00 ID (read only), 0x04 CTRL, 0x08 STATUS (read only), 0x0C to 0x3C DATA.
  type phase_t is (RESETTING, READ_ID, WRITE_TOGETHER, ADDRESS_FIRST, DATA_FIRST, READ_BACK,
                   WRITE_READ_ONLY, UNMAPPED, FILL_REGISTERS, CHECK_REGISTERS, FINISHED);
  signal phase : phase_t := RESETTING;
  signal round : natural := 0;

  signal s_axil_awaddr  : std_logic_vector(7 downto 0) := (others => '0');
  signal s_axil_awprot  : std_logic_vector(2 downto 0) := "000";
  signal s_axil_awvalid : std_logic := '0';
  signal s_axil_awready : std_logic := '0';
  signal s_axil_wdata   : std_logic_vector(31 downto 0) := (others => '0');
  signal s_axil_wstrb   : std_logic_vector(3 downto 0) := x"F";
  signal s_axil_wvalid  : std_logic := '0';
  signal s_axil_wready  : std_logic := '0';
  signal s_axil_bresp   : std_logic_vector(1 downto 0) := RESP_OKAY;
  signal s_axil_bvalid  : std_logic := '0';
  signal s_axil_bready  : std_logic := '0';
  signal s_axil_araddr  : std_logic_vector(7 downto 0) := (others => '0');
  signal s_axil_arprot  : std_logic_vector(2 downto 0) := "000";
  signal s_axil_arvalid : std_logic := '0';
  signal s_axil_arready : std_logic := '0';
  signal s_axil_rdata   : std_logic_vector(31 downto 0) := (others => '0');
  signal s_axil_rresp   : std_logic_vector(1 downto 0) := RESP_OKAY;
  signal s_axil_rvalid  : std_logic := '0';
  signal s_axil_rready  : std_logic := '0';

  constant ID_VALUE     : std_logic_vector(31 downto 0) := x"1BC40100";
  constant STATUS_VALUE : std_logic_vector(31 downto 0) := x"00000001";
begin
  manager : process
    procedure write_register(address : natural; data : std_logic_vector(31 downto 0);
                             strobe : std_logic_vector(3 downto 0) := x"F";
                             address_delay, data_delay, response_delay : natural := 0;
                             response : std_logic_vector(1 downto 0) := RESP_OKAY) is
      variable address_done, data_done : boolean := false;
      variable cycle : natural := 0;
    begin
      while not (address_done and data_done) loop
        if cycle = address_delay then
          s_axil_awaddr  <= std_logic_vector(to_unsigned(address, 8));
          s_axil_awvalid <= '1';
        end if;
        if cycle = data_delay then
          s_axil_wdata  <= data;
          s_axil_wstrb  <= strobe;
          s_axil_wvalid <= '1';
        end if;
        wait until rising_edge(aclk);
        if s_axil_awvalid = '1' and s_axil_awready = '1' then
          s_axil_awvalid <= '0';
          address_done := true;
        end if;
        if s_axil_wvalid = '1' and s_axil_wready = '1' then
          s_axil_wvalid <= '0';
          data_done := true;
        end if;
        cycle := cycle + 1;
      end loop;
      for i in 1 to response_delay loop
        wait until rising_edge(aclk);
      end loop;
      offer(aclk, s_axil_bready, s_axil_bvalid);
      assert s_axil_bresp = response report "AXI4-Lite: wrong write response" severity failure;
      wait until rising_edge(aclk);
    end procedure;

    procedure read_register(address : natural; data : std_logic_vector(31 downto 0);
                            response : std_logic_vector(1 downto 0) := RESP_OKAY) is
    begin
      s_axil_araddr <= std_logic_vector(to_unsigned(address, 8));
      offer(aclk, s_axil_arvalid, s_axil_arready);
      offer(aclk, s_axil_rready, s_axil_rvalid);
      assert s_axil_rdata = data and s_axil_rresp = response
        report "AXI4-Lite: wrong read data" severity failure;
      wait until rising_edge(aclk);
    end procedure;
  begin
    wait until rising_edge(aclk) and aresetn = '1';
    wait until rising_edge(aclk);
    while now < RUN_TIME loop
      round <= round + 1;
      phase <= READ_ID;
      read_register(16#00#, ID_VALUE);
      phase <= WRITE_TOGETHER;
      write_register(16#04#, x"00000003");
      write_register(16#0C#, x"CAFE0001");
      phase <= ADDRESS_FIRST;
      write_register(16#10#, x"CAFE0002", data_delay => 4);
      phase <= DATA_FIRST;
      write_register(16#14#, x"CAFE0003", address_delay => 4, response_delay => 5);
      write_register(16#14#, x"55AA55AA", strobe => "0011");
      phase <= READ_BACK;
      read_register(16#04#, x"00000003");
      read_register(16#0C#, x"CAFE0001");
      read_register(16#10#, x"CAFE0002");
      read_register(16#14#, x"CAFE55AA");
      read_register(16#08#, STATUS_VALUE);
      phase <= WRITE_READ_ONLY;
      write_register(16#00#, x"FFFFFFFF", response => RESP_SLVERR);
      read_register(16#00#, ID_VALUE);
      phase <= UNMAPPED;
      write_register(16#80#, x"12345678", response => RESP_DECERR);
      read_register(16#80#, x"00000000", RESP_DECERR);
      phase <= FILL_REGISTERS;
      for i in 6 to 15 loop
        write_register(4 * i, pattern(100 * round + i, 32), address_delay => i mod 3, data_delay => i mod 2,
                       response_delay => i mod 4);
      end loop;
      phase <= CHECK_REGISTERS;
      for i in 6 to 15 loop
        read_register(4 * i, pattern(100 * round + i, 32));
      end loop;
    end loop;
    phase <= FINISHED;
    done  <= '1';
    wait;
  end process;

  subordinate : process (aclk)
    type registers_t is array (0 to 15) of std_logic_vector(31 downto 0);
    variable registers     : registers_t := (0 => ID_VALUE, 2 => STATUS_VALUE, others => (others => '0'));
    variable seeds         : seeds_t := (71, 83);
    variable write_address : natural;
    variable write_data    : std_logic_vector(31 downto 0);
    variable write_strobe  : std_logic_vector(3 downto 0);
    variable has_address, has_data, has_read : boolean := false;
    variable read_address  : natural;
    variable latency       : natural := 0;
    variable coin          : std_logic;
  begin
    if rising_edge(aclk) then
      if s_axil_awvalid = '1' and s_axil_awready = '1' then
        write_address := to_integer(unsigned(s_axil_awaddr));
        has_address := true;
      end if;
      if s_axil_wvalid = '1' and s_axil_wready = '1' then
        write_data := s_axil_wdata;
        write_strobe := s_axil_wstrb;
        has_data := true;
      end if;
      if s_axil_bvalid = '1' and s_axil_bready = '1' then
        s_axil_bvalid <= '0';
      elsif s_axil_bvalid = '0' and has_address and has_data then
        s_axil_bvalid <= '1';
        if write_address >= 64 then
          s_axil_bresp <= RESP_DECERR;
        elsif write_address = 0 or write_address = 8 then
          s_axil_bresp <= RESP_SLVERR;
        else
          s_axil_bresp <= RESP_OKAY;
          for lane in 0 to 3 loop
            if write_strobe(lane) = '1' then
              registers(write_address / 4)(8 * lane + 7 downto 8 * lane) :=
                write_data(8 * lane + 7 downto 8 * lane);
            end if;
          end loop;
        end if;
        has_address := false;
        has_data := false;
      end if;

      latency := latency - 1 when latency > 0;
      if s_axil_arvalid = '1' and s_axil_arready = '1' then
        read_address := to_integer(unsigned(s_axil_araddr));
        has_read := true;
        draw(seeds, 3, latency);
      end if;
      if s_axil_rvalid = '1' and s_axil_rready = '1' then
        s_axil_rvalid <= '0';
      elsif s_axil_rvalid = '0' and has_read and latency = 0 then
        s_axil_rvalid <= '1';
        s_axil_rdata  <= registers(read_address / 4) when read_address < 64 else x"00000000";
        s_axil_rresp  <= RESP_OKAY when read_address < 64 else RESP_DECERR;
        has_read := false;
      end if;

      toss(seeds, 0.6, coin);
      s_axil_awready <= coin when not has_address and aresetn = '1' else '0';
      toss(seeds, 0.6, coin);
      s_axil_wready <= coin when not has_data and aresetn = '1' else '0';
      toss(seeds, 0.6, coin);
      s_axil_arready <= coin when not has_read and aresetn = '1' else '0';
    end if;
  end process;

  monitor : process (aclk)
    variable aw, w, b, ar, r : held_t := (false, (others => '0'));
  begin
    if rising_edge(aclk) and aresetn = '1' then
      check_held(aw, s_axil_awvalid, s_axil_awready, s_axil_awaddr & s_axil_awprot, "AXI4-Lite AW");
      check_held(w, s_axil_wvalid, s_axil_wready, s_axil_wdata & s_axil_wstrb, "AXI4-Lite W");
      check_held(b, s_axil_bvalid, s_axil_bready, s_axil_bresp, "AXI4-Lite B");
      check_held(ar, s_axil_arvalid, s_axil_arready, s_axil_araddr & s_axil_arprot, "AXI4-Lite AR");
      check_held(r, s_axil_rvalid, s_axil_rready, s_axil_rdata & s_axil_rresp, "AXI4-Lite R");
    end if;
  end process;
end architecture;

------------------------------------------------------------------------------------------------
-- AXI4: INCR, WRAP and FIXED bursts, reads and writes at once, reads answered out of order
------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.bus_traffic.all;

entity axi4_full is
  port (aclk, aresetn : in std_logic; done : out std_logic := '0');
end entity;

architecture sim of axi4_full is
  signal m_axi_awid    : std_logic_vector(3 downto 0) := x"0";
  signal m_axi_awaddr  : std_logic_vector(31 downto 0) := (others => '0');
  signal m_axi_awlen   : std_logic_vector(7 downto 0) := (others => '0');
  signal m_axi_awsize  : std_logic_vector(2 downto 0) := "011";
  signal m_axi_awburst : std_logic_vector(1 downto 0) := "01";
  signal m_axi_awlock  : std_logic := '0';
  signal m_axi_awcache : std_logic_vector(3 downto 0) := x"3";
  signal m_axi_awprot  : std_logic_vector(2 downto 0) := "000";
  signal m_axi_awvalid : std_logic := '0';
  signal m_axi_awready : std_logic := '0';
  signal m_axi_wdata   : std_logic_vector(63 downto 0) := (others => '0');
  signal m_axi_wstrb   : std_logic_vector(7 downto 0) := x"FF";
  signal m_axi_wlast   : std_logic := '0';
  signal m_axi_wvalid  : std_logic := '0';
  signal m_axi_wready  : std_logic := '0';
  signal m_axi_bid     : std_logic_vector(3 downto 0) := x"0";
  signal m_axi_bresp   : std_logic_vector(1 downto 0) := RESP_OKAY;
  signal m_axi_bvalid  : std_logic := '0';
  signal m_axi_bready  : std_logic := '0';
  signal m_axi_arid    : std_logic_vector(3 downto 0) := x"0";
  signal m_axi_araddr  : std_logic_vector(31 downto 0) := (others => '0');
  signal m_axi_arlen   : std_logic_vector(7 downto 0) := (others => '0');
  signal m_axi_arsize  : std_logic_vector(2 downto 0) := "011";
  signal m_axi_arburst : std_logic_vector(1 downto 0) := "01";
  signal m_axi_arlock  : std_logic := '0';
  signal m_axi_arcache : std_logic_vector(3 downto 0) := x"3";
  signal m_axi_arprot  : std_logic_vector(2 downto 0) := "000";
  signal m_axi_arvalid : std_logic := '0';
  signal m_axi_arready : std_logic := '0';
  signal m_axi_rid     : std_logic_vector(3 downto 0) := x"0";
  signal m_axi_rdata   : std_logic_vector(63 downto 0) := (others => 'X');
  signal m_axi_rresp   : std_logic_vector(1 downto 0) := RESP_OKAY;
  signal m_axi_rlast   : std_logic := '0';
  signal m_axi_rvalid  : std_logic := '0';
  signal m_axi_rready  : std_logic := '0';

  type burst_kind_t is (FIXED, INCR, WRAP);
  -- Within a round each burst has its own ID, so no ID has two transactions in flight.
  type burst_t is record
    id, address, beats : natural;
    kind               : burst_kind_t;
    strobe             : std_logic_vector(7 downto 0);
    response           : std_logic_vector(1 downto 0);
  end record;
  type bursts_t is array (natural range <>) of burst_t;

  constant WRITES : bursts_t := (
    (1, 16#1000#, 8, INCR, x"FF", RESP_OKAY),
    (2, 16#1100#, 4, INCR, x"FF", RESP_OKAY),
    (3, 16#1310#, 4, WRAP, x"FF", RESP_OKAY),
    (4, 16#1400#, 1, INCR, x"0F", RESP_OKAY),
    -- From here on, together with the reads.
    (5, 16#2000#, 16, INCR, x"FF", RESP_OKAY),
    (6, 16#2100#, 2, FIXED, x"FF", RESP_OKAY),
    (7, 16#8000#, 2, INCR, x"FF", RESP_DECERR),
    (8, 16#2200#, 32, INCR, x"FF", RESP_OKAY),
    (9, 16#2400#, 24, INCR, x"FF", RESP_OKAY));
  constant FIRST_WRITES : positive := 4;
  constant READS : bursts_t := (
    (9, 16#1000#, 8, INCR, x"FF", RESP_OKAY),
    (10, 16#1100#, 4, INCR, x"FF", RESP_OKAY),
    (11, 16#1400#, 1, INCR, x"FF", RESP_OKAY),
    (12, 16#1310#, 4, WRAP, x"FF", RESP_OKAY),
    (13, 16#1300#, 4, INCR, x"FF", RESP_OKAY),
    (14, 16#8000#, 2, INCR, x"FF", RESP_DECERR),
    (15, 16#1000#, 40, INCR, x"FF", RESP_OKAY));

  constant WORDS : positive := 2048;
  type memory_t is array (0 to WORDS - 1) of std_logic_vector(63 downto 0);
  type slots_t is array (0 to 15) of burst_t;
  type counts_t is array (0 to 15) of natural;
  constant NO_BURST : burst_t := (0, 0, 0, INCR, x"00", RESP_OKAY);

  signal round : natural := 0;
  signal writes_issued, writes_answered, reads_finished : natural := 0;

  -- 64-bit word that a beat transfers.
  function beat_word(burst : burst_t; beat : natural) return natural is
    variable first : natural := burst.address / 8;
  begin
    case burst.kind is
      when FIXED => return first;
      when INCR  => return first + beat;
      when WRAP  => return first / burst.beats * burst.beats + (first + beat) mod burst.beats;
    end case;
  end function;

  function to_burst(id, address, len, kind : std_logic_vector) return burst_t is
  begin
    return (to_integer(unsigned(id)), to_integer(unsigned(address)), to_integer(unsigned(len)) + 1,
            burst_kind_t'val(to_integer(unsigned(kind))), x"FF", RESP_OKAY);
  end function;

  procedure store(variable memory : inout memory_t; word : in natural;
                  data : in std_logic_vector(63 downto 0); strobe : in std_logic_vector(7 downto 0)) is
  begin
    for lane in 0 to 7 loop
      if strobe(lane) = '1' then
        memory(word)(8 * lane + 7 downto 8 * lane) := data(8 * lane + 7 downto 8 * lane);
      end if;
    end loop;
  end procedure;
begin
  -- Starts a round when the one before is complete.
  rounds : process
  begin
    wait until rising_edge(aclk) and aresetn = '1';
    while now < RUN_TIME loop
      round <= round + 1;
      wait until rising_edge(aclk) and writes_answered = round * WRITES'length
        and reads_finished = round * READS'length;
    end loop;
    done <= '1';
    wait;
  end process;

  write_addresses : process
  begin
    wait on round;
    for i in WRITES'range loop
      if i = FIRST_WRITES then
        wait until rising_edge(aclk) and writes_answered = (round - 1) * WRITES'length + FIRST_WRITES;
      end if;
      m_axi_awid    <= std_logic_vector(to_unsigned(WRITES(i).id, 4));
      m_axi_awaddr  <= std_logic_vector(to_unsigned(WRITES(i).address, 32));
      m_axi_awlen   <= std_logic_vector(to_unsigned(WRITES(i).beats - 1, 8));
      m_axi_awburst <= std_logic_vector(to_unsigned(burst_kind_t'pos(WRITES(i).kind), 2));
      offer(aclk, m_axi_awvalid, m_axi_awready);
      writes_issued <= writes_issued + 1;
    end loop;
  end process;

  write_data : process
    variable seeds : seeds_t := (101, 103);
    variable pause : std_logic;
  begin
    wait on round;
    for i in WRITES'range loop
      while writes_issued <= (round - 1) * WRITES'length + i loop
        wait until rising_edge(aclk);
      end loop;
      for beat in 0 to WRITES(i).beats - 1 loop
        m_axi_wdata <= pattern(WRITES(i).address + 8 * beat + 100000 * round, 64);
        m_axi_wstrb <= WRITES(i).strobe;
        m_axi_wlast <= '1' when beat = WRITES(i).beats - 1 else '0';
        offer(aclk, m_axi_wvalid, m_axi_wready);
        toss(seeds, 0.15, pause);
        if pause = '1' then
          wait until rising_edge(aclk);
        end if;
      end loop;
      m_axi_wlast <= '0';
    end loop;
  end process;

  read_addresses : process
  begin
    wait on round;
    wait until rising_edge(aclk) and writes_answered = (round - 1) * WRITES'length + FIRST_WRITES;
    for i in READS'range loop
      m_axi_arid    <= std_logic_vector(to_unsigned(READS(i).id, 4));
      m_axi_araddr  <= std_logic_vector(to_unsigned(READS(i).address, 32));
      m_axi_arlen   <= std_logic_vector(to_unsigned(READS(i).beats - 1, 8));
      m_axi_arburst <= std_logic_vector(to_unsigned(burst_kind_t'pos(READS(i).kind), 2));
      offer(aclk, m_axi_arvalid, m_axi_arready);
    end loop;
  end process;

  responses : process (aclk)
    variable seeds : seeds_t := (107, 109);
    variable coin  : std_logic;
  begin
    if rising_edge(aclk) then
      toss(seeds, 0.5, coin);
      m_axi_bready <= coin and aresetn;
      toss(seeds, 0.8, coin);
      m_axi_rready <= coin and aresetn;
    end if;
  end process;

  memory_writes : process (aclk)
    variable seeds    : seeds_t := (113, 127);
    variable coin     : std_logic;
    variable accepted : bursts_t(0 to 15) := (others => NO_BURST);
    variable taken    : natural := 0;
    variable finished : natural := 0;
    variable answered : natural := 0;
  begin
    if rising_edge(aclk) then
      if m_axi_awvalid = '1' and m_axi_awready = '1' then
        accepted(taken mod 16) := to_burst(m_axi_awid, m_axi_awaddr, m_axi_awlen, m_axi_awburst);
        taken := taken + 1;
      end if;
      if m_axi_bvalid = '0' or m_axi_bready = '1' then
        toss(seeds, 0.4, coin);
        m_axi_bvalid <= '0';
        if answered < finished and coin = '1' then
          m_axi_bvalid <= '1';
          m_axi_bid    <= std_logic_vector(to_unsigned(accepted(answered mod 16).id, 4));
          m_axi_bresp  <= RESP_OKAY when accepted(answered mod 16).address / 8 < WORDS else RESP_DECERR;
          answered := answered + 1;
        end if;
      end if;
      if m_axi_wvalid = '1' and m_axi_wready = '1' and m_axi_wlast = '1' then
        finished := finished + 1;
      end if;
      toss(seeds, 0.6, coin);
      m_axi_awready <= coin and aresetn;
      toss(seeds, 0.8, coin);
      m_axi_wready <= coin and aresetn;
    end if;
  end process;

  memory_reads : process (aclk)
    variable seeds   : seeds_t := (131, 137);
    variable coin    : std_logic;
    variable pending : bursts_t(0 to 3) := (others => NO_BURST);
    variable count   : natural := 0;
    variable latency : natural := 0;
    variable current : burst_t := NO_BURST;
    variable beat    : natural := 0;
    variable pick    : natural;
    variable memory  : memory_t := (others => (others => '0'));
    -- Follows the write channels, so that this process alone holds the memory.
    variable accepted : bursts_t(0 to 15) := (others => NO_BURST);
    variable taken, finished, write_beat : natural := 0;
  begin
    if rising_edge(aclk) then
      if m_axi_awvalid = '1' and m_axi_awready = '1' then
        accepted(taken mod 16) := to_burst(m_axi_awid, m_axi_awaddr, m_axi_awlen, m_axi_awburst);
        taken := taken + 1;
      end if;
      if m_axi_wvalid = '1' and m_axi_wready = '1' then
        if beat_word(accepted(finished mod 16), write_beat) < WORDS then
          store(memory, beat_word(accepted(finished mod 16), write_beat), m_axi_wdata, m_axi_wstrb);
        end if;
        write_beat := write_beat + 1;
        if m_axi_wlast = '1' then
          finished := finished + 1;
          write_beat := 0;
        end if;
      end if;

      if m_axi_rvalid = '0' or m_axi_rready = '1' then
        m_axi_rvalid <= '0';
        m_axi_rlast  <= '0';
        m_axi_rdata  <= (others => 'X');
        if beat = current.beats and count > 0 and latency = 0 then
          -- The shortest burst first: answers can overtake each other.
          pick := 0;
          for i in 1 to count - 1 loop
            pick := i when pending(i).beats < pending(pick).beats;
          end loop;
          current := pending(pick);
          pending(pick) := pending(count - 1);
          count := count - 1;
          beat := 0;
        end if;
        toss(seeds, 0.85, coin);
        if beat < current.beats and coin = '1' then
          m_axi_rvalid <= '1';
          m_axi_rid    <= std_logic_vector(to_unsigned(current.id, 4));
          if beat_word(current, beat) < WORDS then
            m_axi_rdata <= memory(beat_word(current, beat));
            m_axi_rresp <= RESP_OKAY;
          else
            m_axi_rdata <= (others => '0');
            m_axi_rresp <= RESP_DECERR;
          end if;
          beat := beat + 1;
          m_axi_rlast <= '1' when beat = current.beats else '0';
        end if;
      end if;
      latency := latency - 1 when latency > 0;
      if m_axi_arvalid = '1' and m_axi_arready = '1' then
        latency := 6 when count = 0;
        pending(count) := to_burst(m_axi_arid, m_axi_araddr, m_axi_arlen, m_axi_arburst);
        count := count + 1;
      end if;
      toss(seeds, 0.7, coin);
      m_axi_arready <= coin when count < 3 and aresetn = '1' else '0';
    end if;
  end process;

  monitor : process (aclk)
    variable aw, w, b, ar, r : held_t := (false, (others => '0'));
    variable expected : memory_t := (others => (others => '0'));
    variable accepted : bursts_t(0 to 15) := (others => NO_BURST);
    variable taken, finished, write_beat, answers, reads_done : natural := 0;
    variable reading  : slots_t := (others => NO_BURST);
    variable beats    : counts_t := (others => 0);
    variable id, word : natural;
  begin
    if rising_edge(aclk) and aresetn = '1' then
      check_held(aw, m_axi_awvalid, m_axi_awready,
                 m_axi_awid & m_axi_awaddr & m_axi_awlen & m_axi_awsize & m_axi_awburst, "AXI4 AW");
      check_held(w, m_axi_wvalid, m_axi_wready, m_axi_wdata & m_axi_wstrb & m_axi_wlast, "AXI4 W");
      check_held(b, m_axi_bvalid, m_axi_bready, m_axi_bid & m_axi_bresp, "AXI4 B");
      check_held(ar, m_axi_arvalid, m_axi_arready,
                 m_axi_arid & m_axi_araddr & m_axi_arlen & m_axi_arsize & m_axi_arburst, "AXI4 AR");
      check_held(r, m_axi_rvalid, m_axi_rready, m_axi_rid & m_axi_rdata & m_axi_rresp & m_axi_rlast, "AXI4 R");

      if m_axi_bvalid = '1' and m_axi_bready = '1' then
        assert answers < finished and to_integer(unsigned(m_axi_bid)) = WRITES(answers mod WRITES'length).id
          and m_axi_bresp = WRITES(answers mod WRITES'length).response report "AXI4: wrong write response" severity failure;
        answers := answers + 1;
      end if;
      if m_axi_awvalid = '1' and m_axi_awready = '1' then
        accepted(taken mod 16) := to_burst(m_axi_awid, m_axi_awaddr, m_axi_awlen, m_axi_awburst);
        taken := taken + 1;
      end if;
      if m_axi_wvalid = '1' and m_axi_wready = '1' then
        assert finished < taken report "AXI4: write data before its address" severity failure;
        word := beat_word(accepted(finished mod 16), write_beat);
        if word < WORDS then
          store(expected, word, m_axi_wdata, m_axi_wstrb);
        end if;
        write_beat := write_beat + 1;
        assert (m_axi_wlast = '1') = (write_beat = accepted(finished mod 16).beats)
          report "AXI4: WLAST in the wrong place" severity failure;
        if m_axi_wlast = '1' then
          finished := finished + 1;
          write_beat := 0;
        end if;
      end if;

      if m_axi_rvalid = '1' and m_axi_rready = '1' then
        id := to_integer(unsigned(m_axi_rid));
        assert beats(id) < reading(id).beats report "AXI4: read data nobody asked for" severity failure;
        word := beat_word(reading(id), beats(id));
        if word < WORDS then
          assert m_axi_rdata = expected(word) and m_axi_rresp = RESP_OKAY
            report "AXI4: wrong read data" severity failure;
          -- The third beat of the WRAP burst to 0x1310 went to 0x1300.
          assert id /= 13 or beats(id) /= 0 or m_axi_rdata = pattern(16#1310# + 16 + 100000 * round, 64)
            report "AXI4: WRAP burst did not wrap" severity failure;
        else
          assert m_axi_rresp = RESP_DECERR report "AXI4: error expected" severity failure;
        end if;
        beats(id) := beats(id) + 1;
        assert (m_axi_rlast = '1') = (beats(id) = reading(id).beats)
          report "AXI4: RLAST in the wrong place" severity failure;
        if m_axi_rlast = '1' then
          reads_done := reads_done + 1;
        end if;
      end if;
      if m_axi_arvalid = '1' and m_axi_arready = '1' then
        id := to_integer(unsigned(m_axi_arid));
        reading(id) := to_burst(m_axi_arid, m_axi_araddr, m_axi_arlen, m_axi_arburst);
        beats(id) := 0;
      end if;
      writes_answered <= answers;
      reads_finished  <= reads_done;
    end if;
  end process;
end architecture;

------------------------------------------------------------------------------------------------
-- AXI4-Stream: packets to several destinations, gaps, backpressure, a partly filled last beat
------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use ieee.math_real.all;
use work.bus_traffic.all;

entity axi4_stream is
  generic (SEED : positive);
  port (aclk, aresetn : in std_logic; done : out std_logic := '0');
end entity;

architecture sim of axi4_stream is
  signal packet_number : natural := 0;

  -- One beat as described by the format sample_block in streams.pkt.yml.
  function to_beat(packet, beat, samples : natural) return std_logic_vector is
    variable result : std_logic_vector(63 downto 0) := (others => '0');
    variable angle  : real;
  begin
    if beat = 0 then
      result(3 downto 0)   := std_logic_vector(to_unsigned(boolean'pos(packet mod 8 = 0), 4));
      result(7 downto 4)   := std_logic_vector(to_unsigned(packet mod 4, 4));
      result(15 downto 8)  := std_logic_vector(to_unsigned(packet mod 5, 8));
      result(31 downto 16) := std_logic_vector(to_unsigned(packet mod 2 ** 16, 16));
      result(47 downto 32) := std_logic_vector(to_unsigned(samples, 16));
      result(59 downto 48) := std_logic_vector(to_signed(400 - 8 * (packet mod 60), 12));
      return result;
    end if;
    for i in 0 to 3 loop
      angle := MATH_2_PI * real(4 * (beat - 1) + i) / 16.0;
      result(16 * i + 15 downto 16 * i) := std_logic_vector(to_signed(integer(1500.0 * sin(angle)), 16));
    end loop;
    return result;
  end function;

  signal axis_tdata  : std_logic_vector(63 downto 0) := (others => 'X');
  signal axis_tkeep  : std_logic_vector(7 downto 0) := x"00";
  signal axis_tvalid : std_logic := '0';
  signal axis_tready : std_logic := '0';
  signal axis_tlast  : std_logic := '0';
  signal axis_tid    : std_logic_vector(1 downto 0) := "00";
  signal axis_tdest  : std_logic_vector(1 downto 0) := "00";
  signal axis_tuser  : std_logic := '0'; -- marks the first beat of a packet
begin
  source : process
    variable seeds : seeds_t := (SEED, 149);
    variable beats, unused, gap : natural;
    variable packet : natural := 0;
  begin
    wait until rising_edge(aclk) and aresetn = '1';
    while now < RUN_TIME loop
      packet := packet + 1;
      packet_number <= packet;
      draw(seeds, 11, beats);
      beats := beats + 1;
      draw(seeds, 3, unused); -- samples missing in the last beat
      axis_tid   <= std_logic_vector(to_unsigned(packet mod 3, 2));
      axis_tdest <= std_logic_vector(to_unsigned(packet mod 4, 2));
      for beat in 0 to beats loop
        axis_tdata <= to_beat(packet, beat, 4 * beats - unused);
        axis_tuser <= '1' when beat = 0 else '0';
        axis_tlast <= '1' when beat = beats else '0';
        axis_tkeep <= std_logic_vector(shift_right(unsigned'(x"FF"), 2 * unused)) when beat = beats else x"FF";
        offer(aclk, axis_tvalid, axis_tready);
        draw(seeds, 9, gap);
        if gap > 7 or beat = beats then
          axis_tdata <= (others => 'X');
          axis_tuser <= '0';
          axis_tlast <= '0';
          for i in 1 to gap / 2 loop
            wait until rising_edge(aclk);
          end loop;
        end if;
      end loop;
    end loop;
    done <= '1';
    wait;
  end process;

  -- Takes everything for a few packets, then stalls more and more often, and starts over.
  sink : process (aclk)
    variable seeds : seeds_t := (SEED, 157);
    variable share : real;
    variable coin  : std_logic;
  begin
    if rising_edge(aclk) then
      share := 1.0 when packet_number mod 15 < 5 else 0.7 when packet_number mod 15 < 10 else 0.35;
      toss(seeds, share, coin);
      axis_tready <= coin and aresetn;
    end if;
  end process;

  monitor : process (aclk)
    variable held      : held_t := (false, (others => '0'));
    variable in_packet : boolean := false;
    variable packets, beat, samples : natural := 0;
  begin
    if rising_edge(aclk) and aresetn = '1' then
      check_held(held, axis_tvalid, axis_tready,
                 axis_tdata & axis_tkeep & axis_tlast & axis_tid & axis_tdest & axis_tuser, "AXI4-Stream beat");
      if axis_tvalid = '1' and axis_tready = '1' then
        assert (axis_tuser = '1') = not in_packet
          report "AXI4-Stream: packet start in the wrong place" severity failure;
        if axis_tuser = '1' then
          packets := packets + 1;
          beat := 0;
        end if;
        if beat = 0 then
          samples := to_integer(unsigned(axis_tdata(47 downto 32)));
        end if;
        assert axis_tdata = to_beat(packets, beat, samples)
          report "AXI4-Stream: wrong data" severity failure;
        assert (axis_tlast = '1') = (4 * beat >= samples)
          report "AXI4-Stream: the length in the header is wrong" severity failure;
        beat := beat + 1;
        in_packet := axis_tlast = '0';
      end if;
      assert done = '0' or (packets = packet_number and not in_packet)
        report "AXI4-Stream: packet missing" severity failure;
    end if;
  end process;
end architecture;

------------------------------------------------------------------------------------------------
-- Holds an instance with the same name in every subsystem.
------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;

entity stream_subsystem is
  generic (SEED : positive);
  port (aclk, aresetn : in std_logic; done : out std_logic);
end entity;

architecture sim of stream_subsystem is
begin
  u_axi4_stream : entity work.axi4_stream generic map (SEED) port map (aclk, aresetn, done);
end architecture;

------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use work.bus_traffic.all;

entity bus_protocols is
end entity;

architecture sim of bus_protocols is
  signal avalon_clk   : std_logic := '0'; -- 100 MHz
  signal avalon_reset : std_logic := '1';
  signal axi_aclk     : std_logic := '0'; -- 125 MHz
  signal axi_aresetn  : std_logic := '0';
  signal done         : std_logic_vector(5 downto 0);
begin
  avalon_clk   <= not avalon_clk after 5 ns;
  axi_aclk     <= not axi_aclk after 4 ns;
  avalon_reset <= '0' after 52 ns;
  axi_aresetn  <= '1' after 50 ns;

  u_avalon_mm : entity work.avalon_mm port map (avalon_clk, avalon_reset, done(0));
  u_avalon_st : entity work.avalon_st port map (avalon_clk, avalon_reset, done(1));
  u_axi4      : entity work.axi4_full port map (axi_aclk, axi_aresetn, done(2));
  u_axi4_lite : entity work.axi4_lite port map (axi_aclk, axi_aresetn, done(3));
  u_video     : entity work.stream_subsystem generic map (139) port map (axi_aclk, axi_aresetn, done(4));
  u_audio     : entity work.stream_subsystem generic map (163) port map (axi_aclk, axi_aresetn, done(5));

  stop : process
  begin
    wait until done = "111111" for RUN_TIME + 20 us;
    assert done = "111111" report "Not all interfaces finished" severity failure;
    wait for 100 ns;
    report "All interfaces finished without a protocol or data error";
    std.env.stop;
  end process;
end architecture;
