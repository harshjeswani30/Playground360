import { rectsIntersect, type CanvasObject, type Rect } from '@playground/shared';

/**
 * Spatial index over canvas objects.
 *
 * The canvas must stay responsive with thousands of objects (§8), which rules
 * out scanning every object on every frame and every pointer move. A uniform
 * grid hash gives O(objects in view) culling and O(objects in cell)
 * hit-testing, and — unlike a quadtree or R-tree — supports cheap incremental
 * updates, which matters because objects move continuously while dragging.
 *
 * Cell size is a deliberate trade-off: too small and a large frame spans
 * hundreds of cells, too large and every query degenerates to a full scan.
 * 512 world units suits typical object sizes here (shapes ~100–400 units,
 * frames ~800).
 */

export const DEFAULT_CELL_SIZE = 512;

interface IndexEntry {
  id: string;
  bounds: Rect;
  /** Cell keys this entry currently occupies, for cheap removal. */
  cells: string[];
}

export class SpatialIndex {
  private readonly cellSize: number;
  private readonly cells = new Map<string, Set<string>>();
  private readonly entries = new Map<string, IndexEntry>();

  /**
   * Objects whose bounding box spans more cells than this are kept in a
   * separate list and always considered. A full-canvas frame would otherwise
   * be inserted into tens of thousands of cells.
   */
  private readonly oversized = new Set<string>();
  private static readonly MAX_CELLS_PER_OBJECT = 64;

  constructor(cellSize: number = DEFAULT_CELL_SIZE) {
    this.cellSize = cellSize;
  }

  get size(): number {
    return this.entries.size;
  }

  private cellKey(cellX: number, cellY: number): string {
    return `${cellX},${cellY}`;
  }

  private cellRange(bounds: Rect): { minX: number; minY: number; maxX: number; maxY: number } {
    return {
      minX: Math.floor(bounds.x / this.cellSize),
      minY: Math.floor(bounds.y / this.cellSize),
      maxX: Math.floor((bounds.x + bounds.width) / this.cellSize),
      maxY: Math.floor((bounds.y + bounds.height) / this.cellSize),
    };
  }

  insert(id: string, bounds: Rect): void {
    this.remove(id);

    const range = this.cellRange(bounds);
    const cellCount = (range.maxX - range.minX + 1) * (range.maxY - range.minY + 1);

    if (cellCount > SpatialIndex.MAX_CELLS_PER_OBJECT) {
      this.oversized.add(id);
      this.entries.set(id, { id, bounds, cells: [] });
      return;
    }

    const cells: string[] = [];
    for (let cellX = range.minX; cellX <= range.maxX; cellX += 1) {
      for (let cellY = range.minY; cellY <= range.maxY; cellY += 1) {
        const key = this.cellKey(cellX, cellY);
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = new Set();
          this.cells.set(key, bucket);
        }
        bucket.add(id);
        cells.push(key);
      }
    }

    this.entries.set(id, { id, bounds, cells });
  }

  remove(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;

    for (const key of entry.cells) {
      const bucket = this.cells.get(key);
      if (!bucket) continue;
      bucket.delete(id);
      if (bucket.size === 0) this.cells.delete(key);
    }

    this.oversized.delete(id);
    this.entries.delete(id);
  }

  /** Re-inserts only when the object crossed a cell boundary. */
  update(id: string, bounds: Rect): void {
    const entry = this.entries.get(id);
    if (!entry) {
      this.insert(id, bounds);
      return;
    }

    const previous = this.cellRange(entry.bounds);
    const next = this.cellRange(bounds);

    if (
      previous.minX === next.minX &&
      previous.minY === next.minY &&
      previous.maxX === next.maxX &&
      previous.maxY === next.maxY
    ) {
      // Same cells: only the stored bounds need refreshing, which is the common
      // case during a drag and keeps per-frame cost near zero.
      entry.bounds = bounds;
      return;
    }

    this.insert(id, bounds);
  }

  clear(): void {
    this.cells.clear();
    this.entries.clear();
    this.oversized.clear();
  }

  bounds(id: string): Rect | null {
    return this.entries.get(id)?.bounds ?? null;
  }

  /** Ids whose bounding box intersects `area`. Order is unspecified. */
  query(area: Rect): string[] {
    const found = new Set<string>();
    const range = this.cellRange(area);

    for (let cellX = range.minX; cellX <= range.maxX; cellX += 1) {
      for (let cellY = range.minY; cellY <= range.maxY; cellY += 1) {
        const bucket = this.cells.get(this.cellKey(cellX, cellY));
        if (!bucket) continue;
        for (const id of bucket) {
          // The grid is conservative, so confirm the real bounds.
          const entry = this.entries.get(id);
          if (entry && rectsIntersect(entry.bounds, area)) found.add(id);
        }
      }
    }

    for (const id of this.oversized) {
      const entry = this.entries.get(id);
      if (entry && rectsIntersect(entry.bounds, area)) found.add(id);
    }

    return [...found];
  }

  /** Ids whose bounding box contains a point. */
  queryPoint(x: number, y: number, tolerance = 0): string[] {
    return this.query({
      x: x - tolerance,
      y: y - tolerance,
      width: tolerance * 2,
      height: tolerance * 2,
    });
  }

  /** Ids fully enclosed by `area` — used by marquee selection. */
  queryContained(area: Rect): string[] {
    return this.query(area).filter((id) => {
      const bounds = this.entries.get(id)!.bounds;
      return (
        bounds.x >= area.x &&
        bounds.y >= area.y &&
        bounds.x + bounds.width <= area.x + area.width &&
        bounds.y + bounds.height <= area.y + area.height
      );
    });
  }

  /** Diagnostics for performance work. */
  stats(): { objects: number; cells: number; oversized: number; averageBucket: number } {
    let total = 0;
    for (const bucket of this.cells.values()) total += bucket.size;
    return {
      objects: this.entries.size,
      cells: this.cells.size,
      oversized: this.oversized.size,
      averageBucket: this.cells.size === 0 ? 0 : total / this.cells.size,
    };
  }
}

/** Rebuilds an index from a full object list. */
export function buildIndex(
  objects: readonly CanvasObject[],
  cellSize = DEFAULT_CELL_SIZE,
): SpatialIndex {
  const index = new SpatialIndex(cellSize);
  for (const object of objects) {
    if (object.deleted) continue;
    index.insert(object.id, {
      x: object.x,
      y: object.y,
      width: object.width,
      height: object.height,
    });
  }
  return index;
}
