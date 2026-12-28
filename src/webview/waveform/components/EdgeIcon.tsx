import React from 'react';
import type { Edge } from '../logic/edges';

const LINES: Record<Edge, string> = {
  rising: 'M2 12.5H8V3.5H14',
  falling: 'M2 3.5H8V12.5H14',
};

interface EdgeIconProps {
  edge: Edge;
  direction: 1 | -1;
}

/** An edge with an arrow head at its end in the direction of the jump. */
export function EdgeIcon({ edge, direction }: EdgeIconProps) {
  const isHigh = (edge === 'rising') === (direction === 1);
  const y = isHigh ? 3.5 : 12.5;
  const [tip, back] = direction === 1 ? [16, 11.5] : [0, 4.5];
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
      <path d={LINES[edge]} fill="none" stroke="currentColor" />
      <path d={`M${tip} ${y}L${back} ${y - 3.5}V${y + 3.5}Z`} fill="currentColor" />
    </svg>
  );
}
