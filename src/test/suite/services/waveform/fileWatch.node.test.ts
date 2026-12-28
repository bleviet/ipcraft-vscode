/** @jest-environment node */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FileWatch, stampNow } from '../../../../services/waveform/fileWatch';

/** Real files and real polling, only faster. */
const TIMING = { pollMs: 50, settleMs: 300 };
/** Enough for the first poll. */
const STARTED_MS = 120;
const REPORTED_MS = 600;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('FileWatch', () => {
  let folder: string;
  let file: string;
  let watches: FileWatch[];

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'file-watch-'));
    file = path.join(folder, 'run.vcd');
    fs.writeFileSync(file, 'first run');
    // Older than any later change, whatever the resolution of the file system.
    fs.utimesSync(file, 1_000_000_000, 1_000_000_000);
    watches = [];
  });
  afterEach(() => {
    watches.forEach((watch) => watch.dispose());
    fs.rmSync(folder, { recursive: true, force: true });
  });

  function watch(known = stampNow(file)) {
    const onChanged = jest.fn();
    const created = new FileWatch(file, known, onChanged, TIMING);
    watches.push(created);
    return { onChanged, watch: created };
  }

  it('reports appended data once, when it has stopped growing', async () => {
    const { onChanged } = watch();
    await wait(STARTED_MS);
    for (let i = 0; i < 5; i++) {
      fs.appendFileSync(file, 'more');
      await wait(100);
    }
    expect(onChanged).not.toHaveBeenCalled();
    await wait(REPORTED_MS);
    expect(onChanged).toHaveBeenCalledTimes(1);
    fs.appendFileSync(file, 'more');
    await wait(REPORTED_MS);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => void | Promise<void>]>([
    [
      'replaced by another file',
      () => {
        fs.writeFileSync(`${file}.new`, 'other run');
        fs.renameSync(`${file}.new`, file);
      },
    ],
    [
      'deleted and written again',
      async () => {
        fs.rmSync(file);
        await wait(400);
        fs.writeFileSync(file, 'other run');
      },
    ],
    [
      'emptied and written again',
      async () => {
        fs.truncateSync(file);
        await wait(400);
        fs.writeFileSync(file, 'other run');
      },
    ],
  ])(
    'reports a file that is %s',
    async (_name, change) => {
      const { onChanged } = watch();
      await wait(STARTED_MS);
      await change();
      await wait(REPORTED_MS);
      expect(onChanged).toHaveBeenCalledTimes(1);
    },
    10000
  );

  it.each<[string, () => void]>([
    ['deleted', () => fs.rmSync(file)],
    ['empty', () => fs.truncateSync(file)],
    ['only read', () => void fs.readFileSync(file)],
  ])('does not report a file that is %s', async (_name, change) => {
    const { onChanged } = watch();
    await wait(STARTED_MS);
    change();
    await wait(REPORTED_MS);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('does not report a file that gets its old state back', async () => {
    const { onChanged } = watch();
    await wait(STARTED_MS);
    fs.writeFileSync(file, 'other run');
    await wait(STARTED_MS);
    fs.writeFileSync(file, 'first run');
    fs.utimesSync(file, 1_000_000_000, 1_000_000_000);
    await wait(REPORTED_MS);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('reports what changed before it started', async () => {
    const known = stampNow(file);
    fs.writeFileSync(file, 'other run');
    const { onChanged } = watch(known);
    await wait(REPORTED_MS);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('reports a file that was missing at first', async () => {
    fs.rmSync(file);
    const { onChanged } = watch();
    await wait(500);
    expect(onChanged).not.toHaveBeenCalled();
    fs.writeFileSync(file, 'first run');
    await wait(REPORTED_MS);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('ends without ending another watch of the same file', async () => {
    const closed = watch();
    const other = watch();
    await wait(STARTED_MS);
    fs.writeFileSync(file, 'other run');
    closed.watch.dispose();
    await wait(REPORTED_MS);
    expect(closed.onChanged).not.toHaveBeenCalled();
    expect(other.onChanged).toHaveBeenCalledTimes(1);
  });
});
