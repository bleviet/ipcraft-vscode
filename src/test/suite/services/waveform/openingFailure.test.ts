import { openingFailure } from '../../../../services/waveform/openingFailure';

const systemError = (code: string) =>
  Object.assign(new Error(`${code}: details, open '/ws/run.fst'`), { code, syscall: 'open' });
const stamp = { size: 5, mtimeMs: 1 };

describe('openingFailure', () => {
  it.each([
    ['a missing file', systemError('ENOENT'), undefined, 'The file does not exist.'],
    ['an empty file', new Error('unknown format'), { size: 0, mtimeMs: 1 }, 'The file is empty.'],
    ['a file without permission', systemError('EACCES'), stamp, 'cannot be read (EACCES)'],
  ])('explains %s', (_name, error, before, text) => {
    expect(openingFailure(error, before, true)).toContain(text);
    expect(openingFailure(error, before, false)).toContain(text);
  });

  it('gives the reason of the reader, on a reload with what probably caused it', () => {
    const error = new Error('failed to load Fst:\nI/O operation failed');
    expect(openingFailure(error, stamp, false)).toBe(error.message);
    expect(openingFailure(error, stamp, true)).toBe(
      'The file cannot be read. The simulation may still be writing it. (failed to load Fst: I/O operation failed)'
    );
  });

  it('takes a crash of the worker for no problem of the file', () => {
    const error = Object.assign(new Error('out of memory'), { code: 'ERR_WORKER_OUT_OF_MEMORY' });
    expect(openingFailure(error, stamp, false)).toBe('out of memory');
  });
});
