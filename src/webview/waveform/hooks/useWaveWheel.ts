import { useEffect, type RefObject } from 'react';
import { HEADER_HEIGHT } from '../logic/rowGeometry';
import { wheelIntent } from '../logic/waveKeys';
import type { WaveView } from '../WaveView';

interface WaveWheelOptions {
  /** Holds the scrolled rows and the slider below them. */
  areaRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  paneRef: RefObject<HTMLElement | null>;
  view: WaveView;
}

/** Zooms, pans and scrolls with the wheel over the whole wave area. */
export function useWaveWheel({ areaRef, scrollerRef, paneRef, view }: WaveWheelOptions): void {
  useEffect(() => {
    const area = areaRef.current;
    const scroller = scrollerRef.current;
    const pane = paneRef.current;
    if (!area || !scroller || !pane) {
      return;
    }
    const onWheel = (event: WheelEvent): void => {
      // Scrolling by script keeps the canvas and the rows beside it in the same frame.
      event.preventDefault();
      const { left, top, height } = pane.getBoundingClientRect();
      const x = event.clientX - left;
      const y = event.clientY - top;
      const isOverSlider = x >= 0 && y >= height;
      const isOverRuler = x >= 0 && y < HEADER_HEIGHT;
      const intent = wheelIntent(event, isOverSlider || isOverRuler);
      if (intent.type === 'scroll') {
        scroller.scrollTop += intent.pixels;
      } else if (intent.type === 'pan') {
        view.panByPixels(intent.pixels);
      } else {
        // The slider shows other times at `x` than the waves above it.
        view.zoom(intent.factor, x >= 0 && !isOverSlider ? x : undefined);
      }
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, [areaRef, scrollerRef, paneRef, view]);
}
