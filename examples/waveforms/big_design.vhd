-- A large design to see how the waveform viewer copes: many channels, each with the bus
-- traffic of bus_protocols.vhd and a bank of filters that is built from single taps.
-- Not synthesizable.

------------------------------------------------------------------------------------------------
-- One multiplier and adder of a systolic filter
------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity filter_tap is
  generic (COEFFICIENT : integer);
  port (
    clk, enable : in  std_logic;
    sample_in   : in  signed(15 downto 0);
    sum_in      : in  signed(39 downto 0);
    sample_out  : out signed(15 downto 0) := (others => '0');
    sum_out     : out signed(39 downto 0) := (others => '0')
  );
end entity;

architecture sim of filter_tap is
  signal delayed : signed(15 downto 0) := (others => '0');
  signal product : signed(31 downto 0) := (others => '0');
begin
  process (clk)
  begin
    if rising_edge(clk) and enable = '1' then
      delayed    <= sample_in;
      sample_out <= delayed;
      product    <= delayed * to_signed(COEFFICIENT, 16);
      sum_out    <= sum_in + product;
    end if;
  end process;
end architecture;

------------------------------------------------------------------------------------------------
-- A filter that takes a sample now and then, and checks its result
------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use ieee.math_real.all;

entity filter is
  generic (NUMBER, TAPS, CLOCKS_PER_SAMPLE : positive);
  port (clk, resetn : in std_logic);
end entity;

architecture sim of filter is
  type samples_t is array (0 to TAPS) of signed(15 downto 0);
  type sums_t is array (0 to TAPS) of signed(39 downto 0);
  signal samples : samples_t := (others => (others => '0'));
  signal sums    : sums_t := (others => (others => '0'));
  signal enable  : std_logic := '0';
  signal result  : signed(39 downto 0);

  function coefficient(tap : natural) return integer is
  begin
    return integer(1000.0 * sin(MATH_PI * real(tap + 1) / real(TAPS + 1)));
  end function;
begin
  source : process (clk)
    variable count : natural := 0;
  begin
    if rising_edge(clk) and resetn = '1' then
      count := count + 1;
      enable <= '1' when count mod CLOCKS_PER_SAMPLE = NUMBER mod CLOCKS_PER_SAMPLE else '0';
      if enable = '1' then
        samples(0) <= to_signed(integer(20000.0 * sin(real(count) * real(NUMBER) / 20000.0)), 16);
      end if;
    end if;
  end process;

  g_tap : for i in 0 to TAPS - 1 generate
    u_tap : entity work.filter_tap
      generic map (coefficient(i))
      port map (clk, enable, samples(i), sums(i), samples(i + 1), sums(i + 1));
  end generate;
  result <= sums(TAPS);

  monitor : process (clk)
    type history_t is array (0 to 2 * TAPS + 1) of signed(15 downto 0);
    variable history  : history_t := (others => (others => '0'));
    variable expected : signed(39 downto 0);
  begin
    if rising_edge(clk) and enable = '1' then
      expected := (others => '0');
      for i in 0 to TAPS - 1 loop
        expected := expected + history(TAPS + 1 + i) * to_signed(coefficient(i), 16);
      end loop;
      assert result = expected report "Filter: wrong result" severity failure;
      history := samples(0) & history(0 to history'high - 1);
    end if;
  end process;
end architecture;

------------------------------------------------------------------------------------------------
-- One channel: every interface of bus_protocols.vhd and eight filters
------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;

entity channel is
  generic (NUMBER : positive);
  port (avalon_clk, axi_aclk, start : in std_logic; is_done : out std_logic);
end entity;

architecture sim of channel is
  signal avalon_reset : std_logic := '1';
  signal axi_aresetn  : std_logic := '0';
  signal done         : std_logic_vector(5 downto 0);
begin
  -- The channels start one after the other, so that their traffic is not the same.
  avalon_reset <= '0' after NUMBER * 170 ns + 2 ns when start = '1';
  axi_aresetn  <= '1' after NUMBER * 170 ns when start = '1';

  u_avalon_mm : entity work.avalon_mm port map (avalon_clk, avalon_reset, done(0));
  u_avalon_st : entity work.avalon_st port map (avalon_clk, avalon_reset, done(1));
  u_axi4      : entity work.axi4_full port map (axi_aclk, axi_aresetn, done(2));
  u_axi4_lite : entity work.axi4_lite port map (axi_aclk, axi_aresetn, done(3));
  u_video     : entity work.stream_subsystem
    generic map (2 * NUMBER) port map (axi_aclk, axi_aresetn, done(4));
  u_audio     : entity work.stream_subsystem
    generic map (2 * NUMBER + 1) port map (axi_aclk, axi_aresetn, done(5));

  g_filter : for i in 1 to 8 generate
    u_filter : entity work.filter
      generic map (8 * NUMBER + i, TAPS => 32, CLOCKS_PER_SAMPLE => 61) port map (axi_aclk, axi_aresetn);
  end generate;

  is_done <= and done;
end architecture;

------------------------------------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use work.bus_traffic.all;

entity big_design is
  generic (CHANNELS : positive := 64);
end entity;

architecture sim of big_design is
  signal avalon_clk : std_logic := '0'; -- 100 MHz
  signal axi_aclk   : std_logic := '0'; -- 125 MHz
  signal start      : std_logic := '0';
  signal is_done    : std_logic_vector(1 to CHANNELS);
begin
  avalon_clk <= not avalon_clk after 5 ns;
  axi_aclk   <= not axi_aclk after 4 ns;
  start      <= '1' after 50 ns;

  g_channel : for i in 1 to CHANNELS generate
    u_channel : entity work.channel generic map (i) port map (avalon_clk, axi_aclk, start, is_done(i));
  end generate;

  stop : process
  begin
    wait until (and is_done) = '1' for RUN_TIME + 20 us;
    assert (and is_done) = '1' report "Not all channels finished" severity failure;
    wait for 100 ns;
    report "All channels finished without an error";
    std.env.stop;
  end process;
end architecture;
