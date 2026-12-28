-- GHDL writes time steps, and the units of the type time only if a signal has it:
-- ghdl -a --std=08 vhdl-time.vhd
-- ghdl -r --std=08 --time-resolution=ps with_time --wave=vhdl-time-ps.ghw
-- ghdl -r --std=08 --time-resolution=ns with_time --wave=vhdl-time-ns.ghw
-- ghdl -r --std=08 --time-resolution=ps with_own_time --wave=vhdl-own-time.ghw
entity with_time is
end entity;

architecture sim of with_time is
  signal period : delay_length := 2 ns;
begin
  period <= 3 ns after 10 ns;
end architecture;

package own is
  type time is range 0 to 1000000 units fs; ps = 1000 fs; ns = 1000 ps; end units;
  constant start : time := 2 ps;
end package;

entity with_own_time is
end entity;

architecture sim of with_own_time is
  signal period : work.own.time := work.own.start;
  signal bool : boolean := false;
begin
  bool <= true after 10 ns;
end architecture;
