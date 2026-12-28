import React, { useEffect, useLayoutEffect, useRef } from 'react';
import type { WaveTimescale } from '../../../shared/messages/waveform';
import { paintWaves } from '../canvas/paintWaves';
import { useCursorDrag } from '../hooks/useCursorDrag';
import { usePanDrag } from '../hooks/usePanDrag';
import { usePalette } from '../hooks/usePalette';
import type { PinnedGroups } from '../logic/pinnedGroups';
import { HEADER_HEIGHT } from '../logic/rowGeometry';
import { stepsPerPixel } from '../logic/viewport';
import { wavePointAt, type WavePoint } from '../logic/wavePoint';
import type { WaveRows } from '../logic/waveRows';
import type { WaveView } from '../WaveView';
import { CursorMarks } from './CursorMarks';

export const WAVE_PANE_ID = 'wave-pane';

interface WavePaneProps {
  paneRef: React.RefObject<HTMLDivElement>;
  scrollerRef: React.RefObject<HTMLDivElement>;
  view: WaveView;
  rows: WaveRows;
  /** The headers to keep in view. */
  pinnedGroups: PinnedGroups;
  timescale: WaveTimescale;
  /** Shows in the place of the waves while there are no rows. */
  emptyWaves: React.ReactNode;
  /** The primary button went down, on a row or (null) beside them. */
  onPress: (row: number | null) => void;
  /** The middle button went down, which pans. */
  onGrab: () => void;
  /** Something opens a context menu, with rows on show. */
  onMenu: (event: React.MouseEvent, point: WavePoint) => void;
}

/** The waves with their ruler, and the cursor lines above them. */
export function WavePane({
  paneRef,
  scrollerRef,
  view,
  rows,
  pinnedGroups,
  timescale,
  emptyWaves,
  onPress,
  onGrab,
  onMenu,
}: WavePaneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const palette = usePalette(canvasRef);
  const pointOf = (event: React.MouseEvent<HTMLElement>): WavePoint => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    const { viewport, width } = view;
    const scrollTop = scrollerRef.current?.scrollTop ?? 0;
    const pinned = pinnedGroups.at(scrollTop, event.currentTarget.clientHeight - HEADER_HEIGHT);
    const shown = { rows, pinned, scrollTop, viewport, width };
    return wavePointAt(shown, event.clientX - left, event.clientY - top);
  };
  const cursorDrag = useCursorDrag({ view, pointOf, onPress });
  const panDrag = usePanDrag({
    view,
    button: 1,
    // Against the pointer: the waves move with it.
    stepsPerPixel: (viewport) => -stepsPerPixel(viewport, view.width),
    onPress: onGrab,
  });

  useLayoutEffect(() => {
    const removePainter = view.addPainter(({ waves }) => {
      const canvas = canvasRef.current;
      const pane = paneRef.current;
      if (waves && canvas && pane && palette) {
        const scrollTop = scrollerRef.current?.scrollTop ?? 0;
        const height = pane.clientHeight;
        const scene = {
          rows,
          pinned: pinnedGroups.at(scrollTop, height - HEADER_HEIGHT),
          timescale,
          viewport: view.viewport,
          scrollTop,
          width: view.width,
          height,
        };
        paintWaves(canvas, scene, palette, window.devicePixelRatio);
      }
    });
    view.repaint();
    return removePainter;
  }, [view, rows, pinnedGroups, timescale, palette, paneRef, scrollerRef]);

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
        onContextMenu={(event) => {
          if (rows.count > 0) {
            onMenu(event, pointOf(event));
          }
        }}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Waves of ${rows.count} ${rows.count === 1 ? 'row' : 'rows'}`}
        />
        <CursorMarks view={view} timescale={timescale} />
        {rows.count === 0 && emptyWaves}
      </div>
    </div>
  );
}
