-- ghdl -a --std=08 vhdl.vhd && ghdl -r --std=08 tb --wave=vhdl.ghw --stop-time=50ns
library ieee;
use ieee.std_logic_1164.all;

entity stage is
  port (clk : in std_logic);
end entity;

architecture rtl of stage is
  type state_t is (idle, run, done);
  signal state : state_t := idle;
begin
  process (clk) begin
    if rising_edge(clk) then
      case state is
        when idle => state <= run;
        when run  => state <= done;
        when done => state <= idle;
      end case;
    end if;
  end process;
end architecture;

library ieee;
use ieee.std_logic_1164.all;

entity tb is
end entity;

architecture sim of tb is
  signal clk   : std_logic := '0';
  signal undef : std_logic_vector(3 downto 0);
  signal data  : std_logic_vector(0 to 9) := (others => '0');
  signal flags : bit_vector(2 downto 0) := "101";
  signal level : real := 0.5;
begin
  clk <= not clk after 10 ns;
  undef <= "1ZLH" after 15 ns;
  data <= "1000000001" after 25 ns;
  level <= -2.5 after 30 ns;
  u_stage : entity work.stage port map (clk => clk);
end architecture;
