// Writes fst-arrays.fst with scopes of the type 22, as newer versions of Verilator do for unpacked
// arrays. The fstapi that comes with Verilator 5.032 makes modules of them, so its limit goes up:
//   G=/usr/share/verilator/include/gtkwave
//   sed 's/scopetype > FST_ST_MAX/scopetype > 22/' $G/fstapi.c > fstapi.c
//   gcc -w -DFST_CONFIG_INCLUDE='"fst_config.h"' -I$G fst-arrays.c fstapi.c $G/lz4.c $G/fastlz.c \
//     -lz -lpthread -o fst-arrays && ./fst-arrays fst-arrays.fst
#include "fstapi.h"

enum { MODULE = 0, STRUCT = 6, ARRAY = 22 };

static void *file;
static fstHandle signals[32];
static int widths[32];
static int count;

static void scope(int type, const char *name) { fstWriterSetScope(file, type, name, 0); }

static void end(void) { fstWriterSetUpscope(file); }

static void var(int width, const char *name) {
  widths[count] = width;
  signals[count++] = fstWriterCreateVar(file, FST_VT_SV_LOGIC, FST_VD_IMPLICIT, width, name, 0);
}

int main(int argc, char **argv) {
  file = fstWriterCreate(argv[1], 1);
  fstWriterSetDate(file, "");
  scope(MODULE, "top");
  var(1, "clk");
  scope(ARRAY, "words");
  var(8, "words[-1] [7:0]");
  var(8, "words[0] [7:0]");
  end();
  scope(ARRAY, "bits");
  var(1, "bits[2]");
  var(1, "bits[1]");
  end();
  scope(ARRAY, "flags");
  scope(ARRAY, "[4]");
  var(1, "flags[4][2]");
  var(1, "flags[4][1]");
  end();
  scope(ARRAY, "[3]");
  var(1, "flags[3][2]");
  var(1, "flags[3][1]");
  end();
  end();
  scope(ARRAY, "items");
  scope(STRUCT, "[0]");
  var(1, "valid");
  scope(ARRAY, "data");
  var(4, "data[0] [3:0]");
  end();
  end();
  scope(STRUCT, "[1]");
  var(1, "valid");
  end();
  end();
  // Modules with an array and a vector of the same name, and nothing else.
  scope(MODULE, "only");
  var(8, "only[0] [7:0]");
  var(8, "only[1] [7:0]");
  end();
  scope(MODULE, "count");
  var(4, "count [3:0]");
  end();
  end();

  fstWriterEmitTimeChange(file, 0);
  for (int i = 0; i < count; i++) {
    const char *value = i % 2 ? "00000001" : "00000000";
    fstWriterEmitValueChange(file, signals[i], value + 8 - widths[i]);
  }
  fstWriterEmitTimeChange(file, 5);
  // The bit 2 of `bits`.
  fstWriterEmitValueChange(file, signals[3], "0");
  fstWriterClose(file);
}
