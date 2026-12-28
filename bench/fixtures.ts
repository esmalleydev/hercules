import { render_stats } from '../src/Render.ts';
import type { StoreRow, StoreTable } from '../src/Store.ts';
import { reset } from '../test/dom.ts';
import { Reader } from '../test/reader.ts';


export const CONFERENCES = 32;

// Columns past the ones the suites filter on, so a row costs what a real one
// does to clone.
const EXTRA_COLUMNS = 12;


/** `n` team rows keyed by `team_id`, 1..n. */
export function team_rows(n: number): StoreTable {
  const rows: StoreTable = {};
  for (let i = 1; i <= n; ++i) {
    const row: StoreRow = {
      team_id: String(i),
      name: `Team ${i}`,
      conference_id: i % CONFERENCES,
      rare: i <= 5 ? 'yes' : 'no',
      deleted: 0,
    };
    for (let c = 0; c < EXTRA_COLUMNS; ++c) {
      row[`col${c}`] = `v${i}_${c}`;
    }
    rows[String(i)] = row;
  }
  return rows;
}


export function ids(n: number): string[] {
  return Array.from({ length: n }, (_, i) => String(i + 1));
}


// Readers stay subscribed until disposed, so one suite's readers would
// re-render during the next suite's writes. Every suite starts from `fresh()`.
const live = new Set<Reader>();

export function reader(fn: () => void): Reader {
  const unit = new Reader(fn);
  live.add(unit);
  return unit;
}

/** Disposes every reader and layer, and empties the store. */
export function fresh(): void {
  for (const unit of live) {
    unit.dispose();
  }
  live.clear();
  reset();
}


/** Fails the run before any timing when a benchmark would measure the wrong thing. */
export function check(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`bench guard failed: ${message}`);
  }
}


export function check_no_leak(when: string): void {
  const stats = render_stats();
  check(
    stats.tables === 0 && stats.units === 0 && stats.dirty === 0,
    `${when}, the render indexes should be empty: ${JSON.stringify(stats)}`,
  );
}
