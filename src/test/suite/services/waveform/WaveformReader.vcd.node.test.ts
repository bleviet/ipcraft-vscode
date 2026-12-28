/** @jest-environment node */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fixture, hexValues, logicValues, read, times } from './readWaveform';
import { removeWaveformFolder } from '../../../helpers/removeWaveformFolder';

/** The declarations of `readBody`. */
const DECLARATIONS = `$timescale 1 ns $end
$scope module top $end
$var wire 1 ! bit $end
$var wire 4 " nibble [3:0] $end
$var wire 12 # word [11:0] $end
$var real 64 $ level $end
$var string 1 % text $end
$var event 1 & strobe $end
$upscope $end
$enddefinitions $end
`;
const FIRST_BODY_LINE = DECLARATIONS.split('\n').length;

describe('WaveformReader with VCD files', () => {
  let folder: string;
  beforeAll(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'waveform-reader-vcd-'));
  });
  afterAll(() => {
    removeWaveformFolder(folder);
  });

  function readText(text: string) {
    const filePath = path.join(folder, 'test.vcd');
    fs.writeFileSync(filePath, text, 'latin1');
    return read(filePath);
  }
  const readBody = (body: string) => readText(DECLARATIONS + body);
  /** `declarations` in a scope `top`. */
  const readScope = (declarations: string, body: string) =>
    readText(`$scope module top $end\n${declarations}$upscope $end\n$enddefinitions $end\n${body}`);
  const rangesOf = ({ hierarchy }: ReturnType<typeof read>) =>
    hierarchy.vars.map(({ name, range }) => name + (range ?? ''));

  describe('values', () => {
    it('extends vectors that are written short', () => {
      const { signal } = readBody(
        '#0\nb1 "\nb101 #\n#1\nbx1 "\n#2\nbz "\n#3\nb1x "\n#4\nb0 "\n#5\n1"\n#6\nx"\n'
      );
      expect(logicValues(signal('top.nibble'))).toEqual([
        '0001',
        'xxx1',
        'zzzz',
        '001x',
        '0000',
        '0001',
        'xxxx',
      ]);
      expect(hexValues(signal('top.word'))).toEqual(['0005']);
    });

    it('keeps the lowest bits of vectors that are written too long', () => {
      const { signal } = readBody('#0\nb00001010 "\nb01 !\n#1\nbx1111 "\n');
      expect(hexValues(signal('top.nibble'))).toEqual(['0a', '0f']);
      expect(hexValues(signal('top.bit'))).toEqual(['01']);
    });

    it('reads uppercase letters and the states of VHDL', () => {
      const { signal } = readBody('#0\nX!\nBUWLH "\nR1.5 $\n#1\nZ!\nb-01- "\n#2\nH!\n');
      expect(logicValues(signal('top.bit'))).toEqual(['x', 'z', 'h']);
      expect(logicValues(signal('top.nibble'))).toEqual(['uwlh', '-01-']);
      expect(signal('top.level')).toMatchObject({ values: Float64Array.of(1.5) });
    });

    it('reads all forms of real numbers', () => {
      const { signal } = readBody('#0\nr-1.5e3 $\n#1\nr.25 $\n#2\nrinf $\n#3\nrnan $\n#4\nr7 $\n');
      expect(signal('top.level')).toMatchObject({
        values: Float64Array.of(-1500, 0.25, Infinity, NaN, 7),
      });
    });

    it.each([
      ['r-nan(ind)', NaN],
      ['r1.#QNAN', NaN],
      ['r-1.#IND00', NaN],
      ['r1.#INF', Infinity],
      ['r-1.#INF', -Infinity],
    ])('reads %s of the C libraries of Microsoft', (text, value) => {
      const { signal } = readBody(`#0\n${text} $\n`);
      expect(signal('top.level')).toMatchObject({ values: Float64Array.of(value) });
    });

    it('decodes escapes in strings', () => {
      const { signal } = readBody('#0\nsa\\040b\\x21 %\n#1\ns\\n\\t\\\\\\"\\q\\ %\n#2\ns %\n');
      expect(signal('top.text')).toMatchObject({ values: ['a b!', '\n\t\\"\\q\\', ''] });
    });

    it('takes the strings of a variable that is declared real', () => {
      // MyHDL writes enumerations like this.
      const { vars, signal } = readScope(
        '$var real 1 ! state $end\n$var real 1 " level $end\n$var real 1 # both $end\n',
        '#0\nscount !\nr0.5 "\nr0.25 #\n#1\nr-3 #\n#2\nsresult !\nshold #\n#4\nr7.0 #\n'
      );
      expect(vars.get('top.state')!.width).toBe(0);
      expect(signal('top.state')).toMatchObject({
        kind: 'string',
        times: Float64Array.of(0, 2),
        values: ['count', 'result'],
      });
      expect(signal('top.level')).toMatchObject({ kind: 'real', values: Float64Array.of(0.5) });
      expect(signal('top.both')).toMatchObject({
        kind: 'string',
        times: Float64Array.of(0, 1, 2, 4),
        values: ['0.25', '-3', 'hold', '7'],
      });
    });

    it('takes any value for a string, also one of a variable declared real', () => {
      const { signal } = readBody('#0\nsidle $\nb1 %\n#1\nb101 $\n#2\n1$\n#3\nr7.0 $\n');
      expect(signal('top.level')).toMatchObject({ values: ['idle', '101', '1', '7'] });
      expect(signal('top.text')).toMatchObject({ values: ['1'] });
    });

    it('gives a value only to those variables of an identifier that can have it', () => {
      const { signal } = readScope(
        '$var real 64 ! level $end\n$var wire 4 ! nibble [3:0] $end\n',
        '#0\nr0.5 !\n#1\nb101 !\n#2\nsidle !\n#3\nb110 !\n'
      );
      expect(signal('top.level')).toMatchObject({
        times: Float64Array.of(0, 2, 3),
        values: ['0.5', 'idle', '110'],
      });
      expect(times(signal('top.nibble'))).toEqual([1, 3]);
      expect(hexValues(signal('top.nibble'))).toEqual(['05', '06']);
    });

    it('counts an event for each of its changes', () => {
      const { signal } = readBody('#1\n1&\n#2\n1&\n1&\n#4\n0&\n');
      expect(times(signal('top.strobe'))).toEqual([1, 2, 4]);
    });
  });

  describe('the changes', () => {
    it('may stand on one line, and lines may end with CR LF', () => {
      const { signal, endTime } = readBody('#0 0! b1\t"\t#5 1!\r\n\tb10 "\r\n#7\r\n0!\r\n');
      expect(times(signal('top.bit'))).toEqual([0, 5, 7]);
      expect(hexValues(signal('top.nibble'))).toEqual(['01', '02']);
      expect(endTime).toBe(7);
    });

    it('may come in $dump commands, with comments between them', () => {
      const { signal } = readBody(
        '#0\n$dumpvars\n0!\n$end\n$comment #3 1! $end\n#5\n$dumpoff\nx!\n$end\n' +
          '#7\n$dumpon\n1!\n$end\n#9\n$dumpall\n1!\n$end\n'
      );
      expect(times(signal('top.bit'))).toEqual([0, 5, 7]);
      expect(logicValues(signal('top.bit'))).toEqual(['0', 'x', '1']);
    });

    it('are at time 0 before the first time', () => {
      const { signal } = readBody('$dumpvars\n1!\n$end\n#5\n0!\n');
      expect(times(signal('top.bit'))).toEqual([0, 5]);
    });

    it('do not count while the time is behind an earlier one', () => {
      const { signal, endTime } = readBody('#0\n0!\n#10\n1!\n#5\n0!\n#10\nb1 "\n#12\n0!\n');
      expect(times(signal('top.bit'))).toEqual([0, 10, 12]);
      expect(times(signal('top.nibble'))).toEqual([10]);
      expect(endTime).toBe(12);
    });

    it('may have times with decimals, of which the whole part counts', () => {
      const { signal, endTime } = readBody('#0\n0!\n#3.0\n1!\n#4.25\n0!\n#4.75\n1!\n#6.5\n0!\n');
      expect(times(signal('top.bit'))).toEqual([0, 3, 6]);
      expect(times(readBody('#4.25\n0!\n#4.75\n1!\n').signal('top.bit'))).toEqual([4]);
      expect(endTime).toBe(6);
    });

    it('of undeclared identifiers are ignored', () => {
      const { signal } = readBody('#0\n1!\n0~\n0toolongforatable\nb1 "x\n#1\nr1 q\n0!\n');
      expect(times(signal('top.bit'))).toEqual([0, 1]);
      expect(times(signal('top.nibble'))).toEqual([]);
    });
  });

  describe('identifiers', () => {
    it('may have any length and gaps between them', () => {
      const { signal } = readScope(
        '$var wire 1 !! a $end\n$var wire 1 ~~~~ b $end\n$var wire 1 clock_signal c $end\n',
        '#1\n1!!\n#2\n1~~~~\n#3\n1clock_signal\n'
      );
      expect(['top.a', 'top.b', 'top.c'].map((name) => times(signal(name)))).toEqual([
        [1],
        [2],
        [3],
      ]);
    });

    it('may stand for variables of several widths', () => {
      const { vars, signal } = readScope(
        '$var wire 1 ! a $end\n$var wire 4 ! b [3:0] $end\n$var wire 4 ! c [3:0] $end\n',
        '#0\nb110 !\n#1\n1!\n'
      );
      expect(hexValues(signal('top.a'))).toEqual(['00', '01']);
      expect(hexValues(signal('top.b'))).toEqual(['06', '01']);
      expect(vars.get('top.c')!.signalId).toBe(vars.get('top.b')!.signalId);
    });
  });

  describe('vectors declared bit by bit', () => {
    it('are one variable with the changes of all bits', () => {
      const wave = readScope(
        '$var wire 1 ! bus [1] $end\n$var wire 1 " bus [0] $end\n$var wire 1 # clk $end\n',
        '#0\n0#\n#1\n0!\n0"\n1#\n#2\n1!\n1"\n0#\n#3\n0!\n0"\n1#\n#4\n0#\n'
      );
      expect(rangesOf(wave)).toEqual(['bus[1:0]', 'clk']);
      expect(times(wave.signal('top.bus'))).toEqual([1, 2, 3]);
      expect(hexValues(wave.signal('top.bus'))).toEqual(['00', '03', '00']);
    });

    it('have x for bits without a value yet', () => {
      const wave = readScope(
        '$var wire 1 ! up [0] $end\n$var wire 1 " up [1] $end\n$var wire 2 # up [3:2] $end\n',
        '#5\n1!\n#6\nb10 #\n#7\n0"\n'
      );
      expect(rangesOf(wave)).toEqual(['up[3:0]']);
      expect(logicValues(wave.signal('top.up'))).toEqual(['xxx1', '10x1', '1001']);
    });

    it('stay apart when bits are missing between them', () => {
      const wave = readScope('$var wire 1 ! a [3] $end\n$var wire 1 " a [1] $end\n', '');
      expect(rangesOf(wave)).toEqual(['a[3]', 'a[1]']);
    });
  });

  it('makes scopes of arrays', () => {
    const wave = readScope(
      '$var reg 8 ! mem[0][1] [7:0] $end\n$var reg 8 " mem[0][2] [7:0] $end\n',
      ''
    );
    expect(wave.hierarchy.scopes.map(({ name }) => name)).toEqual(['top', 'mem', '[0]']);
    expect(rangesOf(wave)).toEqual(['[1][7:0]', '[2][7:0]']);
  });

  it.each([
    ['a vector', '$var reg 4 ! top [3:0] $end\n', ['top.top']],
    [
      'a vector of single bits',
      '$var reg 1 ! top [1] $end\n$var reg 1 " top [0] $end\n',
      ['top.top'],
    ],
    [
      'an array',
      '$var reg 4 ! top[0] [3:0] $end\n$var reg 4 " top[1] [3:0] $end\n',
      ['top.top.[0]', 'top.top.[1]'],
    ],
  ])('keeps the name of a module and in it %s of the same name', (_, declarations, names) => {
    expect([...readScope(declarations, '').vars.keys()]).toEqual(names);
  });

  it('reads the enumerations that GTKWave writes', () => {
    const { hierarchy } = readScope(
      '$attrbegin misc 07 state_t 2 idle run 0 1 5 $end\n$attrbegin misc 07 "" 5 $end\n' +
        '$var reg 1 ! state $end\n$var reg 1 " other $end\n',
      ''
    );
    expect(hierarchy.enums).toEqual([{ name: 'state_t', labels: { '0': 'idle', '1': 'run' } }]);
    expect(hierarchy.vars.map(({ enumId }) => enumId)).toEqual([0, undefined]);
  });

  it.each([
    ['1ns', 1, -9],
    ['\n  100 fs\n', 100, -15],
    ['10 s', 10, 0],
    ['1.0 PS', 1, -12],
    ['', 1, -9],
  ])('reads the time scale %j', (text, factor, exponent) => {
    const { timescale } = readText(`$timescale ${text} $end\n$enddefinitions $end\n`);
    expect(timescale).toEqual({ factor, exponent });
  });

  it.each(['1 parsec', '100', 'ns', '1.5 ns', '0 ns', '1 ps;'])(
    'rejects the time scale %j',
    (text) => {
      expect(() => readText(`$date today $end\n$timescale\n  ${text}\n$end\n`)).toThrow(
        `Line 2 of the file cannot be read: \`${text}\` is not a time scale.`
      );
    }
  );

  it('reads changes after declarations without $enddefinitions', () => {
    const { signal } = readText('$var wire 1 ! a $end\n#0\n0!\n#3\n1!\n');
    expect(times(signal('a'))).toEqual([0, 3]);
    const dumped = readText('$var wire 1 ! a $end\n$dumpvars\n0!\n$end\n#3\n1!\n');
    expect(times(dumped.signal('a'))).toEqual([0, 3]);
  });

  describe('files that end too early', () => {
    it('are read up to the last whole change', () => {
      const text = fs.readFileSync(fixture('verilog.vcd'), 'latin1');
      const cut = text.indexOf('b1zx0 #') + 'b1zx0 '.length;
      const { signal, endTime } = readText(text.slice(0, cut));
      expect(hexValues(signal('tb.bus'))).toEqual(['05']);
      expect(endTime).toBeGreaterThan(0);
    });

    it('do not get a time that may lack digits', () => {
      const { endTime } = readBody('#100\n1!\n#20');
      expect(endTime).toBe(100);
    });

    it('get a change without its line end only if its identifier must be whole', () => {
      expect(times(readBody('#0\n0!\n#1\n1!').signal('top.bit'))).toEqual([0, 1]);
      const long = '$var wire 1 ! a $end\n$var wire 1 !" b $end\n';
      expect(times(readScope(long, '#0\n0!\n#1\n1!').signal('top.a'))).toEqual([0]);
      expect(times(readScope(long, '#0\n0!\n#1\n1!"').signal('top.b'))).toEqual([1]);
    });
  });

  // The file is read in pieces of 1 MiB. The steps at the border have 26 bytes, so the shifts move
  // it through all parts of a step.
  it.each([0, 3, 6, 9, 12, 15, 18, 21, 24])(
    'reads files of more than one piece, with the text shifted by %i bytes',
    (shift) => {
      const steps = 80_000;
      const word = (i: number) => `1${(i % 1024).toString(2).padStart(10, '0')}x`;
      const lines = Array.from({ length: steps }, (_, i) => `#${i}\n${i % 2}!\nb${word(i)} #\n`);
      const body = `$comment ${'-'.repeat(shift)} $end\n${lines.join('')}`;
      expect(body.length).toBeGreaterThan(1.5 * 2 ** 20);
      const { signal, endTime } = readBody(body);

      const everyStep = Float64Array.from({ length: steps }, (_, i) => i);
      const words = Array.from({ length: steps }, (_, i) => word(i)).join('');
      const bit = signal('top.bit');
      const vector = signal('top.word');
      expect(endTime).toBe(steps - 1);
      // Buffers, as comparing the elements one by one takes seconds.
      expect(Buffer.from(bit.times.buffer).equals(Buffer.from(everyStep.buffer))).toBe(true);
      expect(Buffer.from(vector.times.buffer).equals(Buffer.from(everyStep.buffer))).toBe(true);
      expect(bit.kind === 'binary' && bit.values.every((value, i) => value === i % 2)).toBe(true);
      expect(vector.kind === 'logic' && Buffer.from(vector.values).toString() === words).toBe(true);
    }
  );

  describe('problems', () => {
    const line = (offset: number) =>
      `Line ${FIRST_BODY_LINE + offset} of the file cannot be read: `;

    it.each([
      ['an unknown state', '#0\n2!\n', 1, '`2!` is neither a change nor a time.'],
      [
        'a vector with an unknown state',
        '#0\n1!\nb012 "\n',
        2,
        '`b012` is not the value of a vector',
      ],
      ['a real for a vector', '#0\nr1.5 "\n', 1, '`r1.5` is not the value of a vector of 4 bits.'],
      ['a real for a bit', 'r1.5 !\n', 0, '`r1.5` is not the value of a bit.'],
      ['a vector for a real', 'b101 $\n', 0, '`b101` is not the value of a real number.'],
      ['a bit for a real', '1$\n', 0, '`1` is not the value of a real number.'],
      ['a wrong real', 'r1,5 $\n', 0, '`r1,5` is not the value of a real number.'],
      ['a wrong time', '#5x\n', 0, '`#5x` is not a time.'],
      ['a time without a whole part', '#.5\n', 0, '`#.5` is not a time.'],
      ['a time with two points', '#5.5.5\n', 0, '`#5.5.5` is not a time.'],
      ['a value without an identifier', '1 !\n', 0, '`1` has no identifier.'],
      ['an unknown command', '#0\n$scope\n', 1, '`$scope` is neither a change nor a time.'],
      ['the values of $dumpports', 'pL 6 0 !\n', 0, 'this is an extended VCD file ($dumpports)'],
    ])('names the line of %s', (_name, body, offset, message) => {
      expect(() => readBody(body)).toThrow(line(offset) + message);
    });

    it.each([
      ['$var wire x ! a $end\n', '`x` is not a width.'],
      ['$var wire 4000000000 ! a $end\n', 'a vector of 4000000000 bits is too wide to be shown.'],
      ['$var wire 1 ! $end\n', 'a variable without a type, a width, an identifier or a name.'],
      ['$var port [3:0] ! a $end\n', 'this is an extended VCD file ($dumpports)'],
      ['$upscope $end\n', '$upscope without a scope to leave.'],
    ])('names the line of %j', (declaration, message) => {
      expect(() => readText(`$comment two\nlines $end\n${declaration}`)).toThrow(
        `Line 3 of the file cannot be read: ${message}`
      );
    });

    it('rejects a file that ends inside its declarations', () => {
      const text = DECLARATIONS.slice(0, DECLARATIONS.indexOf('$enddefinitions'));
      expect(() => readText(text)).toThrow('The file ends inside its declarations.');
    });
  });
});
