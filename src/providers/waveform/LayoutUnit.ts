/**
 * A layout as the host has it: its file, and what is chosen for its streams and for the length of
 * its time steps. The choices in the file count. Before them go those that the user has made since
 * it was last saved or loaded.
 */

import type * as vscode from 'vscode';
import type { FormatRef } from '../../services/packetFormat/streamFormats';
import type { WaveStream } from '../../shared/messages/waveform';
import type { LayoutTimeUnit } from '../../shared/waveLayout';

/** `none`: the user wants no format. */
export type FormatChoice = FormatRef | 'none';

export type StreamName = Pick<WaveStream, 'scope' | 'prefix'>;

export interface StreamChoice extends StreamName {
  format?: FormatChoice;
  clock?: string;
}

/** All choices in a layout file. */
export interface FileChoices {
  streams: readonly StreamChoice[];
  timeUnit?: LayoutTimeUnit;
}

/** What the user has chosen for a stream. `automatic` goes before a format in the file. */
export interface UserChoice {
  format?: FormatChoice | 'automatic';
  clock?: string;
}

/** By `scope|prefix` of the stream. */
type Choices = ReadonlyMap<string, UserChoice>;

const streamKey = ({ scope, prefix }: StreamName): string => `${scope}|${prefix}`;

function streamOf(key: string): StreamName {
  const end = key.lastIndexOf('|');
  return { scope: key.slice(0, end), prefix: key.slice(end + 1) };
}

/** `over` goes before `base`, separately for format and clock. */
function merged(base: UserChoice | undefined, over: UserChoice): UserChoice {
  const { format = base?.format, clock = base?.clock } = over;
  return { ...(format !== undefined && { format }), ...(clock !== undefined && { clock }) };
}

/** Leaves out each choice for which `isObsolete` says so. */
function without(
  choices: Choices,
  isObsolete: (key: string, part: keyof UserChoice, value: unknown) => boolean
): Choices {
  const rest = new Map<string, UserChoice>();
  for (const [key, { format, clock }] of choices) {
    const kept: UserChoice = {
      ...(format !== undefined && !isObsolete(key, 'format', format) && { format }),
      ...(clock !== undefined && !isObsolete(key, 'clock', clock) && { clock }),
    };
    if (Object.keys(kept).length > 0) {
      rest.set(key, kept);
    }
  }
  return rest;
}

export class LayoutUnit {
  /** Where the layout is saved without a question. */
  file: vscode.Uri | undefined;
  private inFile: Choices = new Map();
  private timeUnitInFile: LayoutTimeUnit | undefined;

  /** The choices since the layout was last saved or loaded. */
  constructor(
    public chosen: Choices = new Map(),
    public chosenTimeUnit?: LayoutTimeUnit
  ) {}

  /** For a waveform that does not name its time unit. */
  get timeUnit(): LayoutTimeUnit | undefined {
    return this.chosenTimeUnit ?? this.timeUnitInFile;
  }

  /** Takes a file and the choices in it. */
  useFile(file: vscode.Uri | undefined, { streams, timeUnit }: FileChoices): void {
    const inFile = new Map<string, UserChoice>();
    for (const { scope, prefix, ...choice } of streams) {
      const key = streamKey({ scope, prefix });
      inFile.set(key, merged(inFile.get(key), choice));
    }
    this.file = file;
    this.inFile = inFile;
    this.timeUnitInFile = timeUnit;
  }

  /** The layout of a file that the user loads while this one is on show. It stays as it is. */
  loaded(file: vscode.Uri, choices: FileChoices): LayoutUnit {
    const unit = new LayoutUnit();
    unit.useFile(file, choices);
    unit.chosen = without(this.chosen, (key, part) => unit.inFile.get(key)?.[part] !== undefined);
    // It says something about the waveform, so a layout that names none does not take it away.
    unit.chosenTimeUnit = choices.timeUnit ? undefined : this.timeUnit;
    return unit;
  }

  choose(streams: readonly StreamName[], choice: UserChoice): void {
    const chosen = new Map(this.chosen);
    for (const stream of streams) {
      const key = streamKey(stream);
      chosen.set(key, merged(chosen.get(key), choice));
    }
    this.chosen = chosen;
  }

  formatOf(stream: StreamName): FormatChoice | undefined {
    const { format } = this.choiceFor(streamKey(stream));
    return format === 'automatic' ? undefined : format;
  }

  clockOf(stream: StreamName): string | undefined {
    return this.choiceFor(streamKey(stream)).clock;
  }

  /** The streams with a choice. */
  all(): StreamChoice[] {
    return [...new Map([...this.inFile, ...this.chosen]).keys()]
      .map(streamOf)
      .map((name) => ({ ...name, format: this.formatOf(name), clock: this.clockOf(name) }))
      .filter(({ format, clock }) => format !== undefined || clock !== undefined);
  }

  /**
   * All choices, for writing them into a file. `onWritten` makes it the file of this layout; what
   * the user has chosen since then stays.
   */
  forFile(): { choices: FileChoices; onWritten: (file: vscode.Uri) => void } {
    const { chosen: written, chosenTimeUnit: writtenTimeUnit } = this;
    const choices: FileChoices = { streams: this.all(), timeUnit: this.timeUnit };
    return {
      choices,
      onWritten: (file) => {
        this.useFile(file, choices);
        this.chosen = without(
          this.chosen,
          (key, part, value) => written.get(key)?.[part] === value
        );
        if (this.chosenTimeUnit === writtenTimeUnit) {
          this.chosenTimeUnit = undefined;
        }
      },
    };
  }

  private choiceFor(key: string): UserChoice {
    return merged(this.inFile.get(key), this.chosen.get(key) ?? {});
  }
}
