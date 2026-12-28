-- A run that fails at time 0. GHDL then writes the first values, but no section of cycles:
-- ghdl -a --std=08 vhdl-stopped.vhd && ghdl -r --std=08 stopped --wave=vhdl-stopped.ghw
library ieee;
use ieee.std_logic_1164.all;

entity stopped is
end entity;

architecture sim of stopped is
  signal ready : std_logic := '1';
  signal count : std_logic_vector(3 downto 0) := x"a";
  signal level : real := 0.5;
begin
  process begin
    count <= x"5";
    assert false severity failure;
    wait;
  end process;
end architecture;
