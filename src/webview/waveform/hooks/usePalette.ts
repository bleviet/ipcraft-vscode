import { useEffect, useState, type RefObject } from 'react';
import { readPalette, type Palette } from '../canvas/palette';

/** The canvas colors of the current theme; VS Code changes them in place when the theme changes. */
export function usePalette(elementRef: RefObject<HTMLElement | null>): Palette | null {
  const [palette, setPalette] = useState<Palette | null>(null);
  useEffect(() => {
    const read = (): void => {
      if (elementRef.current) {
        setPalette(readPalette(elementRef.current));
      }
    };
    read();
    const observer = new MutationObserver(read);
    const attributes = { attributes: true, attributeFilter: ['class', 'style'] };
    observer.observe(document.documentElement, attributes);
    observer.observe(document.body, attributes);
    return () => observer.disconnect();
  }, [elementRef]);
  return palette;
}
