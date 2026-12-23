import { memo, useLayoutEffect, useRef, useState } from 'react';
import { middleEllipsis } from '../core/text';
export const Filename = memo(function Filename({ value, fit = false }: { value: string; fit?: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  const [display, setDisplay] = useState(value);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const context = document.createElement('canvas').getContext('2d');
    let cachedFont = '';
    const measure = () => {
      if (!context) return;
      if (!cachedFont) cachedFont = getComputedStyle(element).font;
      context.font = cachedFont;
      if (fit) element.style.width = `${Math.ceil(context.measureText(value).width)}px`;
      const width = element.clientWidth;
      if (context.measureText(value).width <= width) {
        setDisplay((prev) => (prev === value ? prev : value));
        return;
      }
      let low = 0,
        high = Array.from(value).length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (context.measureText(middleEllipsis(value, mid)).width <= width) low = mid;
        else high = mid - 1;
      }
      const next = middleEllipsis(value, low);
      setDisplay((prev) => (prev === next ? prev : next));
    };
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      // Debounce resize checks so sidebar slide animations never trigger per-frame forced reflows.
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(measure, 150);
    });
    observer.observe(element);
    measure();
    return () => {
      clearTimeout(resizeTimer);
      observer.disconnect();
    };
  }, [value, fit]);
  return (
    <span
      ref={host}
      className="filename-text"
      style={fit ? { maxWidth: '100%' } : undefined}
      title={value}
      aria-label={value}
      data-filename={value}
    >
      {display}
    </span>
  );
});
