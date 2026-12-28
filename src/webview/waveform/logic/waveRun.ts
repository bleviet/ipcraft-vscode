/** A run of the simulation: what the host has read from the file, and what follows from it. */

import type { WaveformToWebviewMessage, WaveTimescale } from '../../../shared/messages/waveform';
import { findScopeInterfaces, type ScopeInterfaces } from './groupPlan';
import { nextHierarchy } from './nextRun';
import { buildSignalTree, type SignalTree } from './signalTree';
import { findStreams, keepStreams, type StreamInfo } from './streams';

export type OpenedMessage = Extract<WaveformToWebviewMessage, { type: 'opened' }>;

export interface WaveRun {
  /** The number that the host gave it. */
  id: number;
  timescale: WaveTimescale;
  /** The file does not name its time unit; `timescale` is the usual one of its format. */
  isTimescaleAssumed: boolean;
  /** Time of the last recorded change. */
  endTime: number;
  tree: SignalTree;
  interfaces: ScopeInterfaces;
  /** Also those that only an earlier run has. */
  streams: readonly StreamInfo[];
}

/** The run of a message. Its scopes, variables and streams have the indices of the run before. */
export function openRun(message: OpenedMessage, before?: WaveRun): WaveRun {
  const { run: id, timescale, isTimescaleAssumed = false, endTime, hierarchy } = message;
  const tree = buildSignalTree(
    before ? nextHierarchy(before.tree.hierarchy, hierarchy) : hierarchy
  );
  const interfaces = findScopeInterfaces(tree);
  const streams = keepStreams(findStreams(tree, interfaces), before?.streams ?? []);
  return { id, timescale, isTimescaleAssumed, endTime, tree, interfaces, streams };
}
