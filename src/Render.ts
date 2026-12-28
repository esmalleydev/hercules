/**
 * Store-driven rendering: a page re-renders when the rows it shows change.
 *
 *   1. A unit (a `Layer` or `Component`) renders: track(list, decorate)
 *   2. decorate() calls this.read('team', {}):    watch('team')
 *   3. Later, someone calls update('team', ...):  invalidate('team', [1])
 *   4. The units that read it become dirty:       mark_dirty(...)
 *   5. They render again, back to step 1:         render_dirty()
 *
 * This is the only reactivity in the framework.
 */

/** A `Layer` or `Component`, from the renderer's point of view. */
export interface Renderable {
  /** Re-runs `decorate()` and mounts the result. */
  render_and_mount_(): void;
  /** Stops this unit, and the components it created, from re-rendering. */
  dispose(): void;
  /** False once the unit has left the page and should stop re-rendering. */
  is_connected(): boolean;
}

type Id = string | number;

// Who read a table as a whole, and who read each row of it.
interface Readers {
  table: Set<Renderable>;
  // Keyed by String(id), so 1 and '1' are the same row.
  rows: Map<string, Set<Renderable>>;
}

// What is known about one unit.
interface Tracking {
  // What it read, so it can be taken off those lists again.
  reads: { table: string; id?: string }[];
  // Components created while it rendered. Its next render replaces them.
  children: Renderable[];
  // One more than the unit that created it. Shallower units render first.
  depth: number;
}

// Rendering this many times without settling is assumed to be a loop.
const MAX_PASSES = 100;

const readers_by_table = new Map<string, Readers>();
const tracking_by_unit = new Map<Renderable, Tracking>();
const dirty = new Set<Renderable>();

// The unit whose decorate() is running now.
let rendering: Renderable | undefined;

let rendering_dirty = false;
let open_batches = 0;


function tracking_of(unit: Renderable): Tracking {
  let tracking = tracking_by_unit.get(unit);
  if (!tracking) {
    tracking = { reads: [], children: [], depth: 0 };
    tracking_by_unit.set(unit, tracking);
  }
  return tracking;
}


function depth_of(unit: Renderable): number {
  return tracking_by_unit.get(unit)?.depth ?? 0;
}


function run_as<T>(unit: Renderable | undefined, fn: () => T): T {
  const previous = rendering;
  rendering = unit;
  try {
    return fn();
  } finally {
    rendering = previous;
  }
}


// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/**
 * Runs `fn` — a unit's `decorate()` — recording what it reads and the
 * components it creates. Replaces whatever its previous render recorded.
 */
export function track<T>(unit: Renderable, fn: () => T): T {
  clear_last_render(unit);
  return run_as(unit, fn);
}


/** Runs `fn` without recording anything it reads. */
export function untracked<T>(fn: () => T): T {
  return run_as(undefined, fn);
}


/** Records that the rendering unit read a table, or one row of it. */
export function watch(table: string, opt_id?: Id): void {
  if (!rendering) {
    return;
  }

  let readers = readers_by_table.get(table);
  if (!readers) {
    readers = { table: new Set(), rows: new Map() };
    readers_by_table.set(table, readers);
  }

  let units = readers.table;
  let id: string | undefined;
  if (opt_id !== undefined) {
    id = String(opt_id);
    units = readers.rows.get(id) ?? new Set();
    readers.rows.set(id, units);
  }

  if (!units.has(rendering)) {
    units.add(rendering);
    tracking_of(rendering).reads.push({ table, id });
  }
}


/**
 * Hands a component to the unit that is rendering, which disposes it on its
 * next render. Does nothing outside a render.
 */
export function adopt(child: Renderable): void {
  if (rendering) {
    const parent = tracking_of(rendering);
    parent.children.push(child);
    tracking_of(child).depth = parent.depth + 1;
  }
}


// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/**
 * Re-renders the units that read `table`: all who read the whole table, plus
 * those who read a row named in `opt_ids`. Leave `opt_ids` out when the changed
 * rows are unknown, and every reader of any row is included.
 */
export function invalidate(table: string, opt_ids?: Iterable<Id>): void {
  const readers = readers_by_table.get(table);
  if (readers) {
    mark_dirty(readers.table);
    if (opt_ids) {
      for (const id of opt_ids) {
        mark_dirty(readers.rows.get(String(id)));
      }
    } else {
      for (const units of readers.rows.values()) {
        mark_dirty(units);
      }
    }
  }

  render_dirty();
}


/** Groups writes, so their readers render once after `fn` instead of per write. */
export function batch<T>(fn: () => T): T {
  ++open_batches;
  try {
    return fn();
  } finally {
    --open_batches;
    render_dirty();
  }
}


function mark_dirty(units?: Set<Renderable>): void {
  if (units) {
    for (const unit of units) {
      dirty.add(unit);
    }
  }
}


// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/**
 * Renders the dirty units, parents first, so a parent replaces its stale
 * children before they would have rendered. Writes made along the way dirty
 * more units, which the next pass picks up.
 */
function render_dirty(): void {
  if (rendering_dirty || open_batches > 0) {
    return;
  }

  const errors: unknown[] = [];
  rendering_dirty = true;
  try {
    for (let pass = 1; dirty.size; ++pass) {
      if (pass > MAX_PASSES) {
        dirty.clear();
        throw new Error(
          `rendering looped ${MAX_PASSES} times in one flush; ` +
          'decorate() probably writes a table it reads',
        );
      }

      const parents_first = [...dirty].sort((a, b) => depth_of(a) - depth_of(b));
      for (const unit of parents_first) {
        // A parent rendered earlier in this pass may have disposed it.
        if (!dirty.delete(unit)) {
          continue;
        }

        // One broken unit must not leave the rest showing old data.
        try {
          if (unit.is_connected()) {
            unit.render_and_mount_();
          } else {
            unit.dispose();
          }
        } catch (error) {
          errors.push(error);
        }
      }
    }
  } finally {
    rendering_dirty = false;
  }

  if (errors.length) {
    throw errors[0];
  }
}


// ---------------------------------------------------------------------------
// Cleaning up
// ---------------------------------------------------------------------------

/** Forgets a unit entirely. Called from `dispose()`. */
export function stop_tracking(unit: Renderable): void {
  clear_last_render(unit);
  tracking_by_unit.delete(unit);
  dirty.delete(unit);
}


// Drops what a unit read and the components it created.
function clear_last_render(unit: Renderable): void {
  const tracking = tracking_by_unit.get(unit);
  if (!tracking) {
    return;
  }

  const { reads, children } = tracking;
  tracking.reads = [];
  tracking.children = [];

  for (const { table, id } of reads) {
    remove_reader(unit, table, id);
  }
  for (const child of children) {
    child.dispose();
  }
}


// Empty entries are removed too, or the index would grow with every id seen.
function remove_reader(unit: Renderable, table: string, id?: string): void {
  const readers = readers_by_table.get(table);
  if (!readers) {
    return;
  }

  if (id === undefined) {
    readers.table.delete(unit);
  } else {
    const units = readers.rows.get(id);
    units?.delete(unit);
    if (units?.size === 0) {
      readers.rows.delete(id);
    }
  }

  if (readers.table.size === 0 && readers.rows.size === 0) {
    readers_by_table.delete(table);
  }
}


/** Sizes of the internal indexes, so tests and benchmarks can catch a leak. */
export function render_stats(): { tables: number; units: number; dirty: number } {
  return {
    tables: readers_by_table.size,
    units: tracking_by_unit.size,
    dirty: dirty.size,
  };
}
