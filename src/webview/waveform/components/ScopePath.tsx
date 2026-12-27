import React from 'react';

/** The scopes above a signal. Cut at the start when too long: the end tells signals apart. */
export function ScopePath({ path }: { path: string }) {
  return (
    <span className="wave-path">
      {/* The style sheet cuts at the start by writing from right to left; the path itself is not. */}
      <bdi dir="ltr">{path}</bdi>
    </span>
  );
}
