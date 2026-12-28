-- One run in three formats. GHDL cannot write FST together with another format.
-- ghdl -a --std=08 vhdl-types.vhd && ghdl -r --std=08 types --wave=vhdl-types.ghw --vcd=vhdl-types.vcd --vcd-nodate
-- ghdl -r --std=08 types --fst=vhdl-types.fst
library ieee;
use ieee.std_logic_1164.all;

package types_pkg is
  type state_t is (IDLE, RUN, DONE, FAIL);
  subtype active_t is state_t range RUN to DONE;
  type single_t is (only);
  type tristate_t is ('0', '1', 'Z');
  type states_t is array (natural range <>) of state_t;
  type by_state_t is array (state_t) of integer;
  type bits_by_state_t is array (state_t range <>) of std_logic;

  type matrix_t is array (0 to 1, 2 downto 0) of std_logic_vector(3 downto 0);
  type cube_t is array (0 to 1, 0 to 1, 0 to 2) of std_logic;
  type bytes_t is array (natural range <>) of std_logic_vector(7 downto 0);
  type words_t is array (natural range <>) of std_logic_vector;
  type pages_t is array (natural range <>) of words_t;
  type around_t is array (-1 to 1) of integer;
  type below_t is array (integer range <>) of std_logic;

  type volt_t is range 0 to 1000000 units uV; mV = 1000 uV; end units;
  type long_t is range -2**40 to 2**40;
  type level_t is range 0.0 to 5.0;

  type head_t is record valid : std_logic; data : std_logic_vector(3 downto 0); end record;
  type frame_t is record
    head  : head_t;
    state : active_t;
    count : integer;
    level : real;
    grid  : matrix_t;
    none  : bit_vector(-1 downto 0);
  end record;
  type frames_t is array (0 to 1) of frame_t;
  type packet_t is record data : std_logic_vector; id : natural; end record;
  type packets_t is array (natural range <>) of packet_t;

  subtype renamed_t is head_t;
  type renames_t is array (0 to 1) of renamed_t;
  subtype short_t is packet_t(data(1 downto 0));
  subtype again_t is short_t;
  type heads_t is array (natural range <>) of head_t;
  function merge (heads : heads_t) return head_t;
  subtype merged_t is merge head_t;
end package;

package body types_pkg is
  function merge (heads : heads_t) return head_t is
    variable result : head_t := ('0', x"0");
  begin
    for i in heads'range loop
      result := (result.valid or heads(i).valid, result.data or heads(i).data);
    end loop;
    return result;
  end function;
end package body;

library ieee;
use ieee.std_logic_1164.all;
use work.types_pkg.all;

entity leaf is
  port (head : in head_t; row : in std_logic_vector(1 downto 0); q : out std_logic);
end entity;

architecture rtl of leaf is
begin
  q <= row(row'left) and head.valid;
end architecture;

library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.types_pkg.all;

entity types is
end entity;

architecture sim of types is
  signal down   : std_logic_vector(7 downto 0) := x"00";
  signal up     : std_ulogic_vector(0 to 7) := x"00";
  signal wide   : std_logic_vector(130 downto 0) := (others => '0');
  signal weak   : std_logic_vector(8 downto 0) := "UX01ZWLH-";
  signal none   : std_logic_vector(-1 downto 0);
  signal one    : std_logic_vector(5 to 5) := "1";
  signal below  : below_t(1 downto -2) := "0000";
  signal sum    : signed(3 downto 0) := "0111";
  signal clean  : X01 := '0';
  signal b      : bit := '0';
  signal bits   : bit_vector(3 downto 0) := x"1";
  signal bool   : boolean := false;
  signal bools  : boolean_vector(0 to 3) := (others => true);
  signal char   : character := 'a';
  signal text   : string(1 to 5) := "hello";
  signal int    : integer := -5;
  signal nat    : natural := 3;
  signal ints   : integer_vector(0 to 2) := (1, -2, 3);
  signal long   : long_t := -1;
  signal re     : real := 1.5;
  signal level  : level_t := 0.5;
  signal t      : time := 3 ns;
  signal volt   : volt_t := 5 mV;
  signal state  : state_t := IDLE;
  signal active : active_t := RUN;
  signal states : states_t(0 to 2) := (others => IDLE);
  signal single : single_t;
  signal three  : tristate_t := 'Z';
  signal counts : by_state_t := (1, 2, 3, 4);
  signal marks  : bits_by_state_t(RUN to FAIL) := "000";
  signal matrix : matrix_t := (others => (others => x"3"));
  signal cube   : cube_t := (others => (others => (others => '0')));
  signal bytes  : bytes_t(1 downto 0) := (x"12", x"34");
  signal pages  : pages_t(0 to 1)(3 downto 2)(1 downto 0) := (others => (others => "00"));
  signal around : around_t := (7, 8, 9);
  signal frames : frames_t :=
    (others => (('0', x"a"), RUN, 7, 0.25, (others => (others => x"5")), ""));
  signal packet : packet_t(data(5 downto 0)) := ("000000", 9);
  signal queue  : packets_t(0 to 1)(data(2 downto 0)) := (others => ("000", 1));
  signal rename : renamed_t := ('0', x"1");
  signal renames : renames_t := (others => ('0', x"2"));
  signal again  : again_t := ("01", 3);
  signal merged : merged_t := ('0', x"0");
  signal q      : std_logic_vector(1 downto 0);
begin
  each_state : for s in active_t generate
    signal here : std_logic;
  begin
    here <= '1' when state = s else '0';
  end generate;

  each_row : for i in 0 to 1 generate
    u_leaf : entity work.leaf port map (
      head => frames(i).head, row => matrix(i, 1)(2 downto 1), q => q(i));
  end generate;

  merged <= ('0', x"1") after 1 ns;
  merged <= ('1', x"4") after 2 ns;

  process
  begin
    wait for 1 ns;
    rename.data <= x"8"; renames(1).valid <= '1'; again.data <= "10"; again.id <= 4;
    down <= x"a5"; up <= x"c1"; below <= "1001"; sum <= "1000"; clean <= '1'; b <= '1'; bits <= x"e";
    bool <= true; bools(2) <= false; char <= 'Z'; text <= "world"; int <= 100000; nat <= 0;
    ints(1) <= 77; long <= 2**36; re <= -2.75; level <= 4.5; t <= 5 us; volt <= 1 mV;
    state <= DONE; active <= DONE; states(1) <= FAIL; three <= '1'; counts(DONE) <= -9;
    marks(DONE) <= '1'; around(-1) <= -7;
    wait for 1 ns;
    matrix(1, 2) <= x"c"; matrix(0, 0) <= x"9"; matrix(1, 1) <= x"4"; cube(1, 0, 2) <= '1';
    bytes(1) <= x"ff"; pages(1)(2) <= "10"; packet.data(3) <= '1'; packet.id <= 10;
    queue(1).data <= "101"; wide(128) <= '1';
    frames(1).head.valid <= '1'; frames(0).grid(1, 1) <= x"0"; frames(0).state <= DONE;
    for i in 0 to 7 loop
      wait for 3 ns;
      down <= down(6 downto 0) & not down(7);
      wide(i * 16) <= not wide(i * 16);
      weak <= weak(0) & weak(8 downto 1);
      wait for 0 ns;
      up(i) <= not up(i);
    end loop;
    wait;
  end process;
end architecture;
