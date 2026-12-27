import { useEffect, useRef, useState } from 'react';

/** Gives a value on, but holds it while a pointer button is down: what it moves must not move. */
export function useHeldWhilePressed<T>(value: T): T {
  const [isPressed, setIsPressed] = useState(false);
  const held = useRef(value);

  useEffect(() => {
    let timer: number | undefined;
    const press = (): void => {
      window.clearTimeout(timer);
      setIsPressed(true);
    };
    // After the click that follows, which must reach what is under the pointer now.
    const release = (): void => {
      timer = window.setTimeout(() => setIsPressed(false));
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, []);

  useEffect(() => {
    if (!isPressed) {
      held.current = value;
    }
  }, [isPressed, value]);

  return isPressed ? held.current : value;
}
