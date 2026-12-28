import React, { useLayoutEffect, useRef } from 'react';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import { cursorX, flippedBadges, layoutCursorSpan } from '../logic/cursorSpan';
import { formatTime } from '../logic/timeFormat';
import type { WaveView } from '../WaveView';

interface CursorMarksProps {
  view: WaveView;
  timescale: WaveTimescale;
}

/** Moves an element, or hides it without a place. */
function placeAt(element: HTMLElement, x: number | null): void {
  element.style.display = x === null ? 'none' : '';
  if (x !== null) {
    element.style.transform = `translateX(${x}px)`;
  }
}

/** Shows the time between the cursors with a line in the ruler, if any of the two is in view. */
function placeSpan(
  span: HTMLElement,
  text: HTMLElement,
  { cursors, width }: WaveView,
  xs: readonly (number | null)[],
  timescale: WaveTimescale
): void {
  const [first, second] = cursors.times;
  const isInView = xs.some((x) => x !== null);
  if (first === null || second === null || first === second || !isInView) {
    placeAt(span, null);
    placeAt(text, null);
    return;
  }
  const time = formatTime(Math.abs(second - first), timescale);
  if (text.textContent !== time) {
    text.textContent = time;
  }
  text.style.display = '';
  const [left, right] = first < second ? xs : [xs[1], xs[0]];
  // The width is read before anything else moves, so the browser lays out only the new text.
  const layout = layoutCursorSpan(left, right, width, text.offsetWidth);
  placeAt(text, layout.textLeft);
  placeAt(span, layout.left);
  span.style.width = `${layout.right - layout.left}px`;
  span.toggleAttribute('data-left-arrow', layout.hasLeftArrow);
  span.toggleAttribute('data-right-arrow', layout.hasRightArrow);
}

/**
 * The lines of the cursors above the waves, and the time between them in the ruler. They move in
 * the frames of the view, without rendering.
 */
export function CursorMarks({ view, timescale }: CursorMarksProps) {
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const spanRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const removePainter = view.addPainter(() => {
      const { viewport, width, cursors } = view;
      const xs = cursors.times.map((time) =>
        time === null ? null : cursorX(viewport, width, window.devicePixelRatio, time)
      );
      placeSpan(spanRef.current!, textRef.current!, view, xs, timescale);
      const flipped = flippedBadges(xs, width);
      lineRefs.current.forEach((line, index) => {
        if (line) {
          placeAt(line, xs[index]);
          line.toggleAttribute('data-flipped', flipped[index]);
        }
      });
    });
    view.repaint();
    return removePainter;
  }, [view, timescale]);

  return (
    <div aria-hidden="true">
      <div ref={spanRef} className="wave-span" style={{ display: 'none' }} />
      <span ref={textRef} className="wave-span-text" style={{ display: 'none' }} />
      {[1, 2].map((cursor, index) => (
        <div
          key={cursor}
          ref={(line) => {
            lineRefs.current[index] = line;
          }}
          className="wave-cursor"
          data-cursor={cursor}
          style={{ display: 'none' }}
        >
          <span className="wave-cursor-badge">{cursor}</span>
        </div>
      ))}
    </div>
  );
}
