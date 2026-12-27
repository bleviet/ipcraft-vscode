import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { usePanDrag } from '../hooks/usePanDrag';
import {
  scrolledPercent,
  thumbOf,
  thumbStepsPerPixel,
  viewportAtThumbCenter,
} from '../logic/slider';
import type { WaveView } from '../WaveView';
import { WAVE_PANE_ID } from './WavePane';

interface TimeSliderProps {
  view: WaveView;
  paneRef: React.RefObject<HTMLDivElement>;
}

/** Shows where the visible range lies in the whole file, and moves it. */
export function TimeSlider({ view, paneRef }: TimeSliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  // Outside React, like the waves: the thumb moves in every frame of a gesture.
  useLayoutEffect(() => {
    const removePainter = view.addPainter(({ waves }) => {
      const track = trackRef.current;
      const thumb = thumbRef.current;
      if (waves && track && thumb) {
        const { left, width } = thumbOf(view.viewport, view.endTime, view.width);
        thumb.style.width = `${width}px`;
        thumb.style.transform = `translateX(${left}px)`;
        track.toggleAttribute('data-full', width >= view.width);
        track.setAttribute('aria-valuenow', String(scrolledPercent(view.viewport, view.endTime)));
      }
    });
    view.repaint();
    return removePainter;
  }, [view]);

  // The columns beside the waves and the scroll bar of the rows leave the waves their place.
  useEffect(() => {
    const pane = paneRef.current;
    const track = trackRef.current;
    if (!pane || !track) {
      return;
    }
    const observer = new ResizeObserver(() => {
      const { left, width } = pane.getBoundingClientRect();
      track.style.width = `${width}px`;
      track.style.marginLeft = `${left - track.parentElement!.getBoundingClientRect().left}px`;
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [paneRef]);

  const drag = usePanDrag({
    view,
    button: 0,
    stepsPerPixel: (viewport) => thumbStepsPerPixel(viewport, view.endTime, view.width),
    onPress: (event) => {
      const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
      const { left, width } = thumbOf(view.viewport, view.endTime, view.width);
      if (x < left || x > left + width) {
        view.show(viewportAtThumbCenter(view.viewport, view.endTime, view.width, x));
      }
    },
  });

  return (
    <div
      ref={trackRef}
      role="scrollbar"
      aria-label="Visible time range"
      aria-orientation="horizontal"
      aria-controls={WAVE_PANE_ID}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
      className="wave-slider"
      {...drag}
    >
      <div ref={thumbRef} className="wave-slider-thumb" />
    </div>
  );
}
