-- ghdl -a --std=08 fst-vhdl.vhd && ghdl -r --std=08 fst_vhdl --fst=fst-vhdl.fst --stop-time=30ns
-- A record in a record, an enumeration, a string, and a generate statement.
library ieee;
use ieee.std_logic_1164.all;

package bus_types is
  type state_t is (idle, busy, failed);
  type tag_t is record
    state : state_t;
    valid : std_logic;
  end record;
  type request_t is record
    address : std_logic_vector(7 downto 0);
    tag : tag_t;
  end record;
end package;

library ieee;
use ieee.std_logic_1164.all;
use work.bus_types.all;

entity fst_vhdl is
end entity;

architecture sim of fst_vhdl is
  signal request : request_t := (address => x"0f", tag => (state => idle, valid => 'U'));
  signal name : string(1 to 3) := "abc";
  signal is_ready : boolean := false;
begin
  request.address <= x"a5" after 10 ns, "ZZ-W01HL" after 20 ns;
  request.tag.state <= busy after 10 ns, failed after 25 ns;
  request.tag.valid <= '1' after 10 ns;
  name <= "xyz" after 15 ns;
  is_ready <= true after 5 ns;
  lanes : for i in 0 to 1 generate
    signal lane : natural := i;
  begin
    lane <= 7 after 12 ns;
  end generate;
end architecture;
