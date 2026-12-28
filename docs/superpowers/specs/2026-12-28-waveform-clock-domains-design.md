# Waveform viewer: colors by clock domain

Status: implemented. The user agreed to the proposal: a button that gives each clock and its
signals one color, a legend, tooltips, and a correction by hand.

A waveform file does not say which clock a signal belongs to. The viewer concludes it from the
times of the changes, so it helps to read waves and is no check of clock domain crossings (CDC).

## Detection (host)

Pure modules in `src/services/waveform/`, run in the worker, which knows the hierarchy: `clocks.ts`
finds the clocks, `clockFits.ts` compares changes with their edges, `clockDomains.ts` judges a signal.
The page only names signals and gets small answers: no values are sent for it, and the page does
not wait.

### Clocks

- Candidates: distinct signals of one bit with a variable whose name contains `clk` or `clock`, or
  is `ck`, `cp`, `sck`, `tck` (also as a part between underscores), and does not say that it is
  something else (enable, count, select, locked, valid, ...). Order: shallower scopes first, then the
  order of the file; names ending in `_n` or `_b` after others of the same scope.
- A candidate is a clock with at least 8 rising edges of which 80 % of the intervals equal the
  median (tolerance 2 %, at least one time step). Gated clocks pass this way. The period is the
  median.
- A candidate by name that is no clock, as it has fewer edges or changes its frequency, is
  *doubtful*. The page does not get it, but it can make a domain unsure (rule 6). Only one named like
  a divider (`clk_div`) without a steady pace is ignored: it is an enable or a counter.
- Copies are one clock: the same rising edges, or those of the inverse (a differential pair). The
  first stands for all.
- Without any clock by name: the first 2,000 signals of one bit are candidates. Those whose edges
  are all edges of a faster one are dropped, as they are enables or counters.
  This search is bounded, as waves cannot load meanwhile: a signal is judged on 16 short parts of its
  changes first, and it stops after 15 million changes (`isIncomplete` then).
- A large system can have hundreds of clocks. The limits are those of memory, not a small count: at
  most 10,000 candidates, 1,000 clocks with the doubtful ones, and 20 million kept edges in all. When a
  limit leaves out a clock, `isIncomplete` says so, because its signals can then seem to belong to
  another one: no domain is `sure` then unless its clock is near.
  It is also set when nothing is named like a clock and the file has more than 2,000 signals of one
  bit, as not all are looked at.
- Signals are loaded in blocks of about two million changes at most, so that memory stays bounded.

### Domain of a signal

The value at time 0 is no change. `hits` and `changes` of a clock count from its first rising edge
on, with a change on that edge. A change before it is a miss for this clock when another clock was
already running: else a gated clock that starts late would explain signals that changed long before.

1. For each clock, count the changes on its rising and on its falling edges. A signal *fits* when at
   most 5 % of its changes miss, or one change misses and at least 4 hit (an asynchronous reset).
   `both` edges are tried only when neither edge alone fits, and then no single miss is excused.
2. *Near* clocks are those with a variable in the scope of the signal, or in the nearest scope
   around it that has one; for a signal with several variables, of all of them.
3. The best fit: near before others, then fewer misses, then rising before falling, then the slowest
   clock. A slower clock that explains everything is the better explanation.
4. Is it sure? Rivals are the other near clocks if the best is near, else all other clocks. Without
   rivals it is sure. Else:
   - The chance that one change of a rival's domain hits an edge of the best by accident is the share
     of the rival's edges that are also edges of the best, at least 10 %. Only edges of the rival
     while the best runs count: else a gated clock, or one that stops, would win signals that change
     in the same transactions. It is off where its next rising edge takes more than 1.5 periods. A
     change on no edge of the rival speaks against it with 10 %.
   - Against each rival these chances, multiplied over the changes, must be at most 1 % divided by
     the number of rivals. So one change is never enough beside a rival, aligned clocks need more
     changes, and hundreds of clocks do not produce wrong ones by their number.
   - A rival that explains all changes too makes it unsure, unless the best is part of the rival,
     such as a divided clock.
5. A near clock is unsure when a clock that is not near fits better (a single edge before both, then
   the order of rule 3) and would be sure against the near ones: an input of the module, or logic on
   it. A register of the near clock changes on edges that the other clock does not have.
6. It is also unsure because of a doubtful clock in one of these cases:
   - The nearest scope has only doubtful clocks, and one has at least as many edges as there are hits.
   - One beside another clock in the nearest scope, such as an irregular clock gate, fits.
   - Any other fits: for a near clock only if it fits better.
7. No fit: `mixed` when 95 % of the changes are on rising edges of any clocks (logic fed by several
   clocks), else `none`.

Wrong by design: a register that changes only with a regular enable, such as on every 2nd or 4th edge
of its clock, looks like one of a divided or slower aligned clock with these edges, and gets that
clock. The times cannot tell them apart, and beside such a clock a signal that changes only on its
edges nearly always belongs to it. The guide says so.

With hundreds of clocks in one scope, a clock is first compared with up to 64 changes spread over the
signal, and given up when more than 16 miss (8 of the first 16). That is far above the 5 % of rule 1,
and random tests compare it with the full count. Few changes among many edges are found by searching,
not by walking over all edges.

A signal without counted changes is `constant`. A clock or a copy of one is `clock`. Reals, strings
and events are judged by the times of their changes like others.

Not covered, and said so in the guide: a fixed delay after the edge (gate level simulation, `#1`).

## Messages

See `src/shared/messages/waveform.ts`: `loadClockDomains` and `clockDomains`. An empty list asks for
the clocks only. Reading errors go the way of `loadSignals`.

## The switch and the layout

- `toggleClockDomains` / `clockDomainsShown`, `WaveLayout.clockDomains`: made like the time unit
  (`LayoutUnit`, `ShownLayout`): the host keeps it for the layout on show, remembers it for the next
  opening, writes it to the layout file (only when on), and tells the page after a load, an undo or
  a redo of a load. A layout file without the key is off, unless it is the user's own choice since.
  The page only asks to change it, and the host decides to what: a load can cross a press of the key.
- `LayoutSignal.clock`: full path of the clock that the user has chosen for a signal. A path that is
  no clock of the run stays in the layout and has no effect.

## Page

- **Toolbar**: a toggle button (`aria-pressed`) "Colors by clock domain (Shift+C)", icon `watch`.
  `Shift+C` does the same in the waves; `C` still zooms, also with Caps Lock.
- **Colors** while on. The colors are for the clocks of the rows on show, not for all of the file,
  and no two clocks ever have the same one: with hundreds of clocks, repeated colors would mislead.
  - Five colors: blue, orange, green, magenta, cyan; the first two differ most, also for color
    blindness. The clocks of the rows on show get them in the
    order of the rows. A clock keeps its color when rows are added, moved or removed; a free color,
    of a clock without rows, goes to the next one that needs it.
  - Signals of a clock without a color are gray, like unsure, mixed, none and constant ones. Their
    tooltip and the bar name the clock.
  - The clock itself has its color too. A color that the user has given to a wave goes before. X and
    Z keep theirs. Rows of a packet format have the domain of the data of their stream. Until the
    answer comes a wave has its usual color. Off, or without any clock in the
    file: exactly the view as it is without the feature.
- **Clock bar** below the toolbar, one line, only while on: a button for each clock with a color,
  with its name and frequency (`axi_aclk 125 MHz`) and the full path in the tooltip; when two names
  are equal, as much of the path as tells them apart. Then "N more", a menu with the other clocks of
  the rows on show, and a gray mark "no color: other clocks, unsure or mixed".
  - Choosing a clock selects the rows on show that belong to it, with the clock itself, sure or
    chosen by the user, and brings the first into view.
  - A clock from the menu also gets a color: a free one, else that of the clock that has had its
    color the longest.
  - Without enough room the words beside the gray mark go first, then the frequencies, then long names
    are cut in the middle, and last the text of the active row.
  - At the end, for the active row in words, what the tooltip says, so that it is there without a
    pointer. The clock of the active row is marked.
  - Without any clock in the file: "No clock found". With `isIncomplete`: "Not all possible clocks
    were compared". It must stay usable with hundreds of clocks and at 720 px.
- **Tooltip** of a name, after what is there now: `Clock: axi_aclk, 125 MHz, 98% of changes on its
  rising edges`; unsure with fewer than 7
  changes: `Clock: unclear, only 1 change to judge by`; unsure with a
  rival that fits too: `Clock: perhaps axi_aclk`, and that other clocks fit too; mixed: `Clock: several, no single clock fits`; none: `Clock: none
  found, changes are not on clock edges`; constant: `Clock: unknown, no changes`; `Clock: axi_aclk,
  125 MHz, chosen by you`. Never "100%" or "0%" by rounding when it is not so.
- **Correction**: "Clock domain..." in the menu of the rows, only while on and with clocks: a menu at
  the same place with "Automatic" and the clocks (those near the rows on show first, all others after them; it scrolls and finds a
  clock by typing its first letters), with their colors, the present choice marked, by
  keyboard too. It acts on all selected signals as the colors do, is one undo step, and is saved in
  the layout.
- Domains are asked for all rows on show, each signal once per run, those in view first, in blocks
  of 2,000 one after the other so that waves still load meanwhile. After a reload
  they are asked for again. When the run can load no more, the bar says that reloading helps.

## Order of work

The contract first, then the host and the page at the same time, then the audit.
