-- ghdl -a --std=08 vhdl-ports.vhd && ghdl -r --std=08 ports --wave=vhdl-ports.ghw
-- vhdl-selected.ghw has only the signals of vhdl-selected.txt, so single bits come before the vector:
-- ghdl -r --std=08 ports --read-wave-opt=vhdl-selected.txt --wave=vhdl-selected.ghw
library ieee;
use ieee.std_logic_1164.all;

entity leaf is
  port (b : in std_logic);
end entity;

architecture rtl of leaf is
begin
end architecture;

library ieee;
use ieee.std_logic_1164.all;

entity leaf4 is
  port (v : in std_logic_vector(3 downto 0));
end entity;

architecture rtl of leaf4 is
begin
end architecture;

library ieee;
use ieee.std_logic_1164.all;

entity ports is
end entity;

architecture sim of ports is
  signal down : std_logic_vector(3 downto 0) := "0000";
  signal up   : std_logic_vector(0 to 3) := "0000";
  signal byte : std_logic_vector(7 downto 0) := x"00";
begin
  down(0) <= '1' after 10 ns;
  down(1) <= '1' after 20 ns;
  up(0) <= '1' after 10 ns;
  byte <= x"a5" after 10 ns, x"e5" after 30 ns;

  down_bit1 : entity work.leaf port map (b => down(1));
  down_bit0 : entity work.leaf port map (b => down(0));
  down_bit3 : entity work.leaf port map (b => down(3));
  up_bit0   : entity work.leaf port map (b => up(0));
  up_bit3   : entity work.leaf port map (b => up(3));
  byte_low  : entity work.leaf4 port map (v => byte(3 downto 0));
  byte_high : entity work.leaf4 port map (v => byte(7 downto 4));
  all_down  : entity work.leaf4 port map (v => down);
end architecture;
