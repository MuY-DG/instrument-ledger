import { memo } from 'react';
import type { MarkerStyle } from '../types';
import { markerBoxSize } from '../core/marker-size';

export const MarkerGlyph = memo(function MarkerGlyph({
  style,
  number,
}: {
  style: MarkerStyle;
  number: number;
}) {
  const size = Math.max(0, style.size);
  const box = markerBoxSize(style, number);
  const center = box / 2;
  const bw = size > 0 && style.borderColor ? style.borderWidth : 0;
  const solidBorderDisk = size > 0 && bw >= size && Boolean(style.borderColor);
  const drawCircle = size > 0 && (solidBorderDisk || Boolean(style.fillColor) || bw > 0);
  return (
    <svg viewBox={`0 0 ${box} ${box}`} aria-hidden="true">
      {drawCircle && (
        <circle
          cx={center}
          cy={center}
          r={solidBorderDisk ? size / 2 : Math.max(0, (size - bw) / 2)}
          fill={solidBorderDisk ? style.borderColor! : (style.fillColor ?? 'none')}
          stroke={!solidBorderDisk && bw ? style.borderColor! : 'none'}
          strokeWidth={!solidBorderDisk ? bw : 0}
        />
      )}
      <text
        x={center}
        y={center + style.textSize * 0.358}
        textAnchor="middle"
        fontFamily="Arial,Helvetica,sans-serif"
        fontWeight="700"
        fontSize={style.textSize}
        fill={style.textColor}
      >
        {number}
      </text>
    </svg>
  );
});
