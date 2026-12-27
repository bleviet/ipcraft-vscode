import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';

/** Pixels that the pointer moves before a press is no click any more. */
const DRAG_DISTANCE = 4;

/** A position in client pixels. */
export interface Point {
  x: number;
  y: number;
}

/** What the primary button went down on. */
export interface PressedItem {
  /** The pointer has moved away: shows the drag. Returns whether there is anything to drag. */
  start: () => boolean;
  /** The button was released before that. */
  click?: () => void;
}

interface Press {
  pointerId: number;
  from: Point;
  item: PressedItem;
}

interface PointerDragOptions {
  /** Gets where the pointer is, from the press on. */
  at: MutableRefObject<Point>;
  /** Gets the pointer during a drag. It stays in the page, unlike what was pressed. */
  captureRef: RefObject<HTMLElement | null>;
  /** The pointer moved during a drag. */
  onMove: () => void;
  /** The button was released during a drag; `onEnd` follows. */
  onDrop: () => void;
  /** The drag is over, also when it was canceled. */
  onEnd: () => void;
}

interface PointerDrag {
  isDragging: boolean;
  /** A button went down. Only the primary one drags, and no touch, which scrolls. */
  onPress: (event: React.PointerEvent, item: PressedItem) => void;
  /** Forgets the press and cancels the drag, if any. */
  cancel: () => void;
}

/** Whether a button that went down can start a drag. */
export function canDrag({ button, pointerType }: React.PointerEvent): boolean {
  return button === 0 && pointerType !== 'touch';
}

/**
 * Tells a drag from a click. A drag takes all keys and ends with the release; with Escape or
 * without the pointer or the focus of the window it is canceled.
 */
export function usePointerDrag({
  at,
  captureRef,
  onMove,
  onDrop,
  onEnd,
}: PointerDragOptions): PointerDrag {
  const [isDragging, setIsDragging] = useState(false);
  const isActive = useRef(false);
  const press = useRef<Press | null>(null);

  const onPress = useCallback(
    (event: React.PointerEvent, item: PressedItem): void => {
      if (canDrag(event)) {
        at.current = { x: event.clientX, y: event.clientY };
        press.current = { pointerId: event.pointerId, from: at.current, item };
      }
    },
    [at]
  );

  const cancel = useCallback((): void => {
    press.current = null;
    if (isActive.current) {
      isActive.current = false;
      setIsDragging(false);
      onEnd();
    }
  }, [onEnd]);

  useEffect(() => {
    const start = ({ pointerId, item }: Press): void => {
      flushSync(() => {
        isActive.current = item.start();
        setIsDragging(isActive.current);
      });
      if (isActive.current) {
        captureRef.current?.setPointerCapture(pointerId);
      } else {
        press.current = null;
      }
    };
    const onPointerMove = (event: PointerEvent): void => {
      const { pointerId, clientX: x, clientY: y } = event;
      const isPressed = (event.buttons & 1) !== 0;
      if (!isPressed && captureRef.current?.hasPointerCapture(pointerId)) {
        captureRef.current.releasePointerCapture(pointerId);
      }
      const current = press.current;
      if (pointerId !== current?.pointerId) {
        return;
      }
      if (!isPressed) {
        // Released where no `pointerup` came from, or while another button is down.
        cancel();
        return;
      }
      at.current = { x, y };
      if (isActive.current) {
        onMove();
      } else if (Math.hypot(x - current.from.x, y - current.from.y) >= DRAG_DISTANCE) {
        start(current);
      }
    };
    const onPointerUp = ({ pointerId, clientX: x, clientY: y }: PointerEvent): void => {
      const current = press.current;
      if (pointerId !== current?.pointerId) {
        return;
      }
      at.current = { x, y };
      if (isActive.current) {
        onDrop();
      } else {
        current.item.click?.();
      }
      cancel();
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    // A press that opens the menu, as with Ctrl on macOS, is none that drags.
    window.addEventListener('contextmenu', cancel);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('contextmenu', cancel);
    };
  }, [at, captureRef, onMove, onDrop, cancel]);

  useLayoutEffect(() => {
    const element = captureRef.current;
    if (!isDragging || !element) {
      return;
    }
    const swallow = (event: Event): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      swallow(event);
      if (event.key === 'Escape') {
        // The element keeps the pointer until the release, which would be a click where it is.
        cancel();
      }
    };
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) {
        swallow(event);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('contextmenu', swallow, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    element.addEventListener('lostpointercapture', cancel);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('contextmenu', swallow, true);
      window.removeEventListener('wheel', onWheel, true);
      element.removeEventListener('lostpointercapture', cancel);
    };
  }, [isDragging, captureRef, cancel]);

  return { isDragging, onPress, cancel };
}
