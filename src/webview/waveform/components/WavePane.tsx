import React, { useEffect, useLayoutEffect, useRef } from 'react';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import { paintWaves } from '../canvas/paintWaves';
import { useCursorDrag } from '../hooks/useCursorDrag';
import { usePanDrag } from '../hooks/usePanDrag';
import { usePalette } from '../hooks/usePalette';
import { HEADER_HEIGHT } from '../logic/rowGeometry';
import { isVisible, stepsPerPixel, timeToColumn } from '../logic/viewport';
import type { WaveRows } from '../logic/waveRows';
import type { WaveView } from '../WaveView';

export const WAVE_PANE_ID = 'wave-pane';

interface WavePaneProps {
  paneRef: React.RefObject<HTMLDivElement>;
  scrollerRef: React.RefObject<HTMLDivElement>;
  view: WaveView;
  rows: WaveRows;
  timescale: WaveTimescale;
  isPanelShown: boolean;
  /** The primary button went down, on a row or (null) beside them. */
  onPress: (row: number | null) => void;
  /** The middle button went down, which pans. */
  onGrab: () => void;
}

/** Moves the lines of both cursors to the pixel column in which the waves show their time. */
function placeCursorLines(lines: (HTMLDivElement | null)[], view: WaveView, ratio: number): void {
  const { viewport, width, cursors } = view;
  lines.forEach((line, index) => {
    const time = cursors.times[index];
    if (!line) {
      return;
    }
    const isShown = time !== null && isVisible(viewport, time);
    line.style.display = isShown ? '' : 'none';
    if (isShown) {
      const pixels = Math.round(width * ratio);
      // The end of the range is one column past the last one.
      const column = Math.min(timeToColumn(viewport, pixels, time), pixels - 1);
      line.style.transform = `translateX(${column / ratio}px)`;
    }
  });
}

/** The waves with their ruler, and the cursor lines above them. */
export function WavePane({
  paneRef,
  scrollerRef,
  view,
  rows,
  timescale,
  isPanelShown,
  onPress,
  onGrab,
}: WavePaneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const palette = usePalette(canvasRef);
  const cursorDrag = useCursorDrag({ view, rows, scrollerRef, onPress });
  const panDrag = usePanDrag({
    view,
    button: 1,
    // Against the pointer: the waves move with it.
    stepsPerPixel: (viewport) => -stepsPerPixel(viewport, view.width),
    onPress: onGrab,
  });

  useLayoutEffect(() => {
    const removePainter = view.addPainter(({ waves }) => {
      const ratio = window.devicePixelRatio;
      const canvas = canvasRef.current;
      const pane = paneRef.current;
      if (waves && canvas && pane && palette) {
        const scene = {
          rows,
          timescale,
          viewport: view.viewport,
          scrollTop: scrollerRef.current?.scrollTop ?? 0,
          width: view.width,
          height: pane.clientHeight,
        };
        paintWaves(canvas, scene, palette, ratio);
      }
      placeCursorLines(lineRefs.current, view, ratio);
    });
    view.repaint();
    return removePainter;
  }, [view, rows, timescale, palette, paneRef, scrollerRef]);

  useEffect(() => {
    const pane = paneRef.current;
    const scroller = scrollerRef.current;
    if (!pane || !scroller) {
      return;
    }
    const observer = new ResizeObserver(() => {
      view.width = pane.clientWidth;
      view.repaint();
    });
    observer.observe(pane);
    // A change of the zoom level or the screen can keep the size in CSS pixels.
    window.addEventListener('resize', view.repaint);
    scroller.addEventListener('scroll', view.repaint, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', view.repaint);
      scroller.removeEventListener('scroll', view.repaint);
    };
  }, [view, paneRef, scrollerRef]);

  return (
    <div className="wave-pane-column">
      <div
        ref={paneRef}
        id={WAVE_PANE_ID}
        className="wave-pane"
        onPointerDown={(event) => {
          cursorDrag.onPointerDown(event);
          panDrag.onPointerDown(event);
        }}
        onPointerMove={(event) => {
          cursorDrag.onPointerMove(event);
          panDrag.onPointerMove(event);
        }}
        onLostPointerCapture={(event) => {
          cursorDrag.onLostPointerCapture();
          panDrag.onLostPointerCapture(event);
        }}
        onMouseDown={panDrag.onMouseDown}
        onMouseUp={panDrag.onMouseUp}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Waves of ${rows.count} ${rows.count === 1 ? 'row' : 'rows'}`}
        />
        {[1, 2].map((cursor, index) => (
          <div
            key={cursor}
            ref={(line) => {
              lineRefs.current[index] = line;
            }}
            aria-hidden="true"
            className="wave-cursor"
            data-cursor={cursor}
            style={{ display: 'none' }}
          >
            <span className="wave-cursor-badge">{cursor}</span>
          </div>
        ))}
        {rows.count === 0 && (
          <div className="wave-hint" style={{ top: HEADER_HEIGHT }}>
            <p>No signals shown</p>
            {isPanelShown ? (
              <p className="wave-muted">
                Find a signal with <kbd>Ctrl+F</kbd>, then add it with <kbd>Enter</kbd> or a
                double-click.
              </p>
            ) : (
              <p className="wave-muted">
                The signal panel is hidden. Show it with <kbd>B</kbd>, or find a signal with{' '}
                <kbd>Ctrl+F</kbd>.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
