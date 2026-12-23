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
