import type { Marker } from '../types';

export interface RenumberResult {
  items: Marker[];
  nextNumber: number;
}

export function computeNextNumber(items: Marker[]): number {
  let max = 0;
  for (const item of items) {
    if (item.number > max) max = item.number;
  }
  return max + 1;
}

/**
 * Deletes the specified marker IDs and optionally shifts down subsequent marker numbers
 * so numbering stays contiguous (e.g. deleting #5 shifts #6 -> #5, #7 -> #6, etc.).
 */
export function deleteAndRenumberMarkers(
  items: Marker[],
  idsToDelete: Set<string>,
  autoRenumber: boolean,
): RenumberResult {
  if (!idsToDelete.size) {
    return { items, nextNumber: computeNextNumber(items) };
  }

  const deletedNumbers: number[] = [];
  const remaining: Marker[] = [];
  for (const item of items) {
    if (idsToDelete.has(item.id)) {
      deletedNumbers.push(item.number);
    } else {
      remaining.push(item);
    }
  }

  if (!autoRenumber || !deletedNumbers.length) {
    return {
      items: remaining,
      nextNumber: computeNextNumber(remaining),
    };
  }

  // Deduplicate deleted numbers in case duplicate numbers existed, sort ascending
  const uniqueDeleted = [...new Set(deletedNumbers)].sort((a, b) => a - b);

  const renumbered = remaining.map((item) => {
    let shift = 0;
    for (const del of uniqueDeleted) {
      if (del < item.number) shift++;
      else break;
    }
    return shift > 0 ? { ...item, number: Math.max(1, item.number - shift) } : item;
  });

  return {
    items: renumbered,
    nextNumber: computeNextNumber(renumbered),
  };
}

/**
 * Compactly renumbers all markers sequentially 1..N preserving their current numeric order
 * (breaking ties by page, then y, then x).
 */
export function renumberMarkersSequential(items: Marker[], startAt = 1): RenumberResult {
  if (!items.length) {
    return { items: [], nextNumber: startAt };
  }
  const orderedIds = [...items]
    .sort((a, b) => a.number - b.number || a.page - b.page || a.y - b.y || a.x - b.x)
    .map((m) => m.id);
  const numberById = new Map<string, number>();
  orderedIds.forEach((id, index) => numberById.set(id, startAt + index));

  const renumbered = items.map((m) => {
    const nextNum = numberById.get(m.id)!;
    return nextNum === m.number ? m : { ...m, number: nextNum };
  });

  return {
    items: renumbered,
    nextNumber: startAt + items.length,
  };
}

/**
 * Sorts arbitrary 2D boxes in natural engineering reading order:
 * top-to-bottom visual rows (adaptive sweep-line clustering without arbitrary fixed-grid cutoffs),
 * then strictly left-to-right within each row (breaking same-column vertical pairs top-to-bottom).
 */
export function sortItemsByReadingOrder<T>(
  items: readonly T[],
  getRect: (item: T) => { x: number; y: number; width: number; height: number },
): T[] {
  if (items.length <= 1) return [...items];

  const entries = items.map((item) => {
    const r = getRect(item);
    const minor = Math.min(r.width, r.height);
    return {
      item,
      x: r.x,
      y: r.y,
      w: r.width,
      h: r.height,
      cx: r.x + r.width / 2,
      cy: r.y + r.height / 2,
      minor: Math.max(6, minor),
    };
  });

  // Compute characteristic line height across the page for adaptive row tolerance
  const sortedMinors = entries.map((e) => e.minor).sort((a, b) => a - b);
  const medianMinor = sortedMinors[Math.floor(sortedMinors.length / 2)] ?? 10;
  const rowTol = Math.max(8, Math.min(14, medianMinor * 0.95));

  // Initial sort by visual center Y ascending, then center X ascending
  entries.sort((a, b) => a.cy - b.cy || a.cx - b.cx);

  // Sweep-line cluster into clean visual rows
  const rows: Array<{
    anchorCy: number;
    minY: number;
    maxY: number;
    members: typeof entries;
  }> = [];

  for (const e of entries) {
    const lastRow = rows[rows.length - 1];
    if (!lastRow) {
      rows.push({
        anchorCy: e.cy,
        minY: e.y,
        maxY: e.y + e.h,
        members: [e],
      });
      continue;
    }

    // Never merge a same-column stacked item directly below an existing row member into the same row
    // if there is a clean vertical separation, so stacked columns read strictly top-to-bottom!
    const sharesColumnWithRowMember = lastRow.members.some((m) => {
      const xOverlap = Math.min(m.x + m.w, e.x + e.w) - Math.max(m.x, e.x);
      return (
        xOverlap > Math.min(m.w, e.w) * 0.35 &&
        e.cy - m.cy >= Math.max(7, Math.min(m.h, e.h) * 0.72)
      );
    });

    const dyFromAnchor = e.cy - lastRow.anchorCy;
    const verticalOverlap = Math.min(lastRow.maxY, e.y + e.h) - Math.max(lastRow.minY, e.y);
    const minRowSpan = Math.min(lastRow.maxY - lastRow.minY, e.h);
    const sameVisualRow =
      !sharesColumnWithRowMember &&
      ((dyFromAnchor <= rowTol && verticalOverlap > -1.5) ||
        (verticalOverlap > minRowSpan * 0.42 &&
          dyFromAnchor <= Math.max(rowTol * 1.5, e.h * 0.52)));

    if (sameVisualRow) {
      lastRow.members.push(e);
      if (e.y < lastRow.minY) lastRow.minY = e.y;
      if (e.y + e.h > lastRow.maxY) lastRow.maxY = e.y + e.h;
    } else {
      rows.push({
        anchorCy: e.cy,
        minY: e.y,
        maxY: e.y + e.h,
        members: [e],
      });
    }
  }

  // Within each visual row, sort strictly left-to-right (breaking near-same-X ties top-to-bottom)
  const ordered: T[] = [];
  for (const row of rows) {
    row.members.sort((a, b) => {
      if (Math.abs(a.cx - b.cx) <= 8 && Math.abs(a.cy - b.cy) >= 3) {
        return a.cy - b.cy;
      }
      return a.cx - b.cx || a.cy - b.cy;
    });
    for (const m of row.members) ordered.push(m.item);
  }
  return ordered;
}

/**
 * Renumbers all markers sequentially 1..N strictly by page, then top-to-bottom visual rows,
 * then left-to-right within each row (using dimension bbox when present, otherwise balloon position).
 */
export function renumberMarkersByReadingOrder(items: Marker[], startAt = 1): RenumberResult {
  if (!items.length) {
    return { items: [], nextNumber: startAt };
  }

  const pages = [...new Set(items.map((m) => m.page))].sort((a, b) => a - b);
  const numberById = new Map<string, number>();
  let nextNum = startAt;

  for (const page of pages) {
    const pageMarkers = items.filter((m) => m.page === page);
    const ordered = sortItemsByReadingOrder(pageMarkers, (m) => {
      if (m.dimension?.bbox) return m.dimension.bbox;
      const r = Math.max(6, m.size / 2);
      return { x: m.x - r, y: m.y - r, width: r * 2, height: r * 2 };
    });
    for (const m of ordered) {
      numberById.set(m.id, nextNum++);
    }
  }

  const renumbered = items.map((m) => {
    const target = numberById.get(m.id)!;
    return target === m.number ? m : { ...m, number: target };
  });

  return {
    items: renumbered,
    nextNumber: nextNum,
  };
}
