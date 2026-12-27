/** Whether the host can send more data of the run on show: `outdated` when the file has changed. */
export type Supply = 'open' | 'outdated' | 'ended';

/** What a row says while its data is not there. */
export const NO_DATA_NOTES: Record<Supply, string> = {
  open: 'Loading…',
  outdated: 'Reload to show',
  ended: 'Not available',
};

/** What a row says when only an earlier run has its signal or stream. */
export const NOT_IN_RUN_NOTE = 'Not in this run';
