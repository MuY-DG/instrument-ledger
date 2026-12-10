import type { MarkerStyle } from '../types';
import { clamp } from './geometry';

export const MIN_MARKER_SIZE = 0;
export const MAX_MARKER_SIZE = 120;
export const MIN_TEXT_SIZE = 0.1;
export const MAX_TEXT_SIZE = 80;
export const MIN_BORDER_WIDTH = 0;
export const MAX_BORDER_WIDTH = 8;

export type LinkedStyleKey = 'size' | 'textSize' | 'borderWidth';

export interface LinkedStyleFields {
  size: boolean;
  textSize: boolean;
  borderWidth: boolean;
}

export const DEFAULT_LINKED_FIELDS: LinkedStyleFields = {
  size: true,
  textSize: true,
  borderWidth: true,
};

const LINKED_STYLE_KEYS: readonly LinkedStyleKey[] = ['size', 'textSize', 'borderWidth'];

const STYLE_LIMITS: Record<LinkedStyleKey, { min: number; max: number }> = {
  size: { min: MIN_MARKER_SIZE, max: MAX_MARKER_SIZE },
  textSize: { min: MIN_TEXT_SIZE, max: MAX_TEXT_SIZE },
  borderWidth: { min: MIN_BORDER_WIDTH, max: MAX_BORDER_WIDTH },
};

/** Round a pt dimension cleanly to 0.1pt precision (prevents float noise like 6.5828). */
export function roundPt(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function clampStyleValue(key: LinkedStyleKey, value: number): number {
  const { min, max } = STYLE_LIMITS[key];
  return clamp(roundPt(value), min, max);
}

export function linkedKeyCount(linked: LinkedStyleFields): number {
  return (linked.size ? 1 : 0) + (linked.textSize ? 1 : 0) + (linked.borderWidth ? 1 : 0);
}

export function isLinkActive(linked: LinkedStyleFields): boolean {
  return linkedKeyCount(linked) >= 2;
}

export function serializeLinkedFields(linked: LinkedStyleFields): string {
  return `${linked.size ? 1 : 0}${linked.textSize ? 1 : 0}${linked.borderWidth ? 1 : 0}`;
}

export function normalizeLinkedFields(
  value: unknown,
  legacyLinked?: boolean,
): LinkedStyleFields {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    return {
      size: typeof rec.size === 'boolean' ? rec.size : DEFAULT_LINKED_FIELDS.size,
      textSize: typeof rec.textSize === 'boolean' ? rec.textSize : DEFAULT_LINKED_FIELDS.textSize,
      borderWidth:
        typeof rec.borderWidth === 'boolean' ? rec.borderWidth : DEFAULT_LINKED_FIELDS.borderWidth,
    };
  }
  if (legacyLinked === false) {
    return { size: false, textSize: false, borderWidth: false };
  }
  return { ...DEFAULT_LINKED_FIELDS };
}

/**
 * Effective bounding square (in PDF pt) for SVG viewBox, DOM hit-testing, and previews.
 * Keeps the coordinate space non-degenerate when `size` is 0 (pure-number mode) or very small.
 */
export function markerBoxSize(
  style: Pick<MarkerStyle, 'size' | 'textSize'>,
  number?: number,
): number {
  if (style.size <= 0) {
    const digits = number === undefined ? 2 : Math.max(1, String(number).length);
    return Math.max(style.textSize * 1.4, style.textSize * (0.65 * digits + 0.35), 8);
  }
  return Math.max(style.size, 6);
}

/**
 * Update one numeric style property (`changedKey`) and proportionally scale all other
 * selected properties in `linked` relative to `baseline`, preserving exact 2-way or 3-way
 * ratios and cleanly rounding every result to 0.1pt.
 */
export function scaleLinkedStyle<T extends MarkerStyle>(
  current: T,
  baseline: MarkerStyle,
  changedKey: LinkedStyleKey,
  nextRawValue: number,
  linked: LinkedStyleFields,
): T {
  const nextValue = clampStyleValue(changedKey, nextRawValue);
  const patch: Partial<Record<LinkedStyleKey, number>> = { [changedKey]: nextValue };

  const baseValue = baseline[changedKey];
  if (linked[changedKey] && isLinkActive(linked) && baseValue > 0 && nextValue > 0) {
    const ratio = nextValue / baseValue;
    for (const key of LINKED_STYLE_KEYS) {
      if (key === changedKey || !linked[key]) continue;
      const baseOther = baseline[key];
      if (baseOther > 0) {
        const minWhilePositive = key === 'textSize' ? MIN_TEXT_SIZE : 0.1;
        patch[key] = clamp(roundPt(baseOther * ratio), minWhilePositive, STYLE_LIMITS[key].max);
      }
    }
  }

  let changed = false;
  for (const key of LINKED_STYLE_KEYS) {
    if (patch[key] !== undefined && patch[key] !== current[key]) {
      changed = true;
      break;
    }
  }
  return changed ? { ...current, ...patch } : current;
}

/** Keep the gesture's original ratio, even after a linked property reaches a size limit. */
export function resizeStyle<T extends MarkerStyle>(
  current: T,
  baseline: MarkerStyle,
  delta: number,
  linked: LinkedStyleFields | boolean,
): T {
  const fields: LinkedStyleFields =
    typeof linked === 'boolean'
      ? linked
        ? DEFAULT_LINKED_FIELDS
        : { size: false, textSize: false, borderWidth: false }
      : linked;
  return scaleLinkedStyle(current, baseline, 'size', current.size + delta, fields);
}
