import { memo } from 'react';
import { canonicalizeGdtSymbol, getGdtSymbolMeta, type GdtSymbolChar } from '../core/gdt-symbols';

interface Props {
  symbol?: string;
  size?: number | string;
  className?: string;
  title?: string;
}

/**
 * Renders crisp, ISO 1101 / ASME Y14.5 vector glyphs for all 14 GD&T special tolerance symbols
 * so macOS and Windows never suffer from missing system font glyphs (tofu boxes).
 */
export const GdtSymbolIcon = memo(function GdtSymbolIcon({
  symbol,
  size = '1em',
  className,
  title,
}: Props) {
  const canonical: GdtSymbolChar =
    canonicalizeGdtSymbol(symbol, { allowLooseAliases: true }) ?? '⏥';
  const meta = getGdtSymbolMeta(canonical);

  let paths: JSX.Element;
  switch (canonical) {
    case '⏤': // 直线度 Straightness
      paths = <line x1="2" y1="8" x2="14" y2="8" />;
      break;
    case '⏥': // 平面度 Flatness
      paths = <polygon points="1.8,11.5 11,11.5 14.2,4.5 5,4.5" />;
      break;
    case '○': // 圆度 Circularity
      paths = <circle cx="8" cy="8" r="5.2" />;
      break;
    case '⌭': // 圆柱度 Cylindricity
      paths = (
        <>
          <circle cx="8" cy="8" r="3.2" />
          <line x1="1.8" y1="13" x2="5.4" y2="3" />
          <line x1="10.6" y1="13" x2="14.2" y2="3" />
        </>
      );
      break;
    case '⊥': // 垂直度 Perpendicularity
      paths = (
        <>
          <line x1="2.2" y1="13" x2="13.8" y2="13" />
          <line x1="8" y1="13" x2="8" y2="2.5" />
        </>
      );
      break;
    case '∥': // 平行度 Parallelism
      paths = (
        <>
          <line x1="4.4" y1="13.2" x2="7.6" y2="2.8" />
          <line x1="8.4" y1="13.2" x2="11.6" y2="2.8" />
        </>
      );
      break;
    case '∠': // 倾斜度 Angularity
      paths = <polyline points="12.8,3.2 2.4,12.8 13.6,12.8" />;
      break;
    case '⌖': // 位置度 Position
      paths = (
        <>
          <circle cx="8" cy="8" r="3.9" />
          <line x1="1.6" y1="8" x2="14.4" y2="8" />
          <line x1="8" y1="1.6" x2="8" y2="14.4" />
        </>
      );
      break;
    case '◎': // 同轴度 Concentricity
      paths = (
        <>
          <circle cx="8" cy="8" r="5.6" />
          <circle cx="8" cy="8" r="2.7" />
        </>
      );
      break;
    case '⌯': // 对称度 Symmetry
      paths = (
        <>
          <line x1="4.5" y1="4" x2="11.5" y2="4" />
          <line x1="2" y1="8" x2="14" y2="8" />
          <line x1="4.5" y1="12" x2="11.5" y2="12" />
        </>
      );
      break;
    case '↗': // 圆跳动 Circular Runout
      paths = (
        <>
          <line x1="3.4" y1="13" x2="11.8" y2="3" />
          <polyline points="7.6,3.6 11.8,3 11.8,7.3" />
        </>
      );
      break;
    case '⌰': // 全跳动 Total Runout
      paths = (
        <>
          <line x1="1.8" y1="13" x2="9.4" y2="13" />
          <line x1="1.8" y1="13" x2="7.4" y2="3.2" />
          <polyline points="4.3,4.3 7.4,3.2 7.8,6.5" />
          <line x1="9.4" y1="13" x2="14.2" y2="3.2" />
          <polyline points="11.1,4.3 14.2,3.2 14.5,6.5" />
        </>
      );
      break;
    case '⌒': // 线轮廓度 Profile of a Line
      paths = <path d="M 2.2 11.5 A 5.8 5.8 0 0 1 13.8 11.5" />;
      break;
    case '⌓': // 面轮廓度 Profile of a Surface
      paths = <path d="M 2.2 11.5 A 5.8 5.8 0 0 1 13.8 11.5 Z" />;
      break;
  }

  return (
    <svg
      className={className ? `gdt-symbol-svg ${className}` : 'gdt-symbol-svg'}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.45}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-label={title ?? meta?.name ?? canonical}
      role="img"
    >
      {title && <title>{title}</title>}
      {paths}
    </svg>
  );
});
