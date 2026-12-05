import { useRef, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

interface PressTargetProps {
  onTap: (e: MouseEvent | React.KeyboardEvent) => void;
  onLongPress: () => void;
  className?: string;
  label?: string;
  children: ReactNode;
}

const LONG_PRESS_MS = 420;
const MOVE_TOLERANCE_PX = 10;

/**
 * A tile that distinguishes tap from long-press without breaking scroll.
 * The browser cancels the pointer when a scroll starts, which also cancels the long-press timer.
 */
export function PressTarget({ onTap, onLongPress, className = '', label, children }: PressTargetProps) {
  const timer = useRef<number | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const fired = useRef(false);

  function clear() {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }

  function handleDown(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    fired.current = false;
    origin.current = { x: e.clientX, y: e.clientY };
    clear();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      fired.current = true;
      try {
        navigator.vibrate?.(12);
      } catch {
        // not supported (iOS)
      }
      onLongPress();
    }, LONG_PRESS_MS);
  }

  function handleMove(e: PointerEvent) {
    if (timer.current === null) return;
    if (Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > MOVE_TOLERANCE_PX) {
      clear();
    }
  }

  function handleClick(e: MouseEvent) {
    if (fired.current) {
      fired.current = false;
      e.preventDefault();
      return;
    }
    onTap(e);
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={clear}
      onPointerCancel={clear}
      onPointerLeave={clear}
      onContextMenu={(e) => e.preventDefault()}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onTap(e);
        }
      }}
      className={`no-callout ${className}`}
    >
      {children}
    </div>
  );
}
