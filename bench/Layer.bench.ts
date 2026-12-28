import { Component } from '../src/Component.ts';
import { Layer } from '../src/Layer.ts';
import { render_stats } from '../src/Render.ts';
import { Store, type StoreTable } from '../src/Store.ts';
import { check, fresh, ids, team_rows } from './fixtures.ts';
import { bench, suite } from './harness.js';


class TeamRow extends Component {
  public static renders = 0;

  public team_id = '';

  public decorate(container: HTMLElement): void {
    ++TeamRow.renders;
    const span = document.createElement('span');
    span.textContent = this.get('team', this.team_id)?.name ?? '';
    container.appendChild(span);
  }
}

// The list takes its ids as given rather than reading the table, so a row
// write re-renders that row and not the list.
class TeamList extends Layer {
  public static renders = 0;

  public team_ids: string[] = [];

  public decorate(container: HTMLElement): void {
    ++TeamList.renders;
    for (const team_id of this.team_ids) {
      const row = new TeamRow();
      row.team_id = team_id;
      row.render(container);
    }
  }
}

function new_list(n: number, rows: StoreTable): TeamList {
  fresh();
  Store.store = { team: rows };
  const list = new TeamList();
  list.team_ids = ids(n);
  return list;
}


for (const n of [100, 1_000, 10_000]) {
  const label = n.toLocaleString('en-US');
  let rows: StoreTable = {};

  suite(`Layer: first render of a ${label}-row list`, () => {
    bench('render', (list: TeamList) => list.render(), { setup: () => new_list(n, rows), per: n });
  }, {
    before() {
      rows = team_rows(n);
    },
  });

  let list: TeamList;
  let k = 0;

  suite(`Layer: a rendered ${label}-row list`, () => {
    bench('write 1 row (1 row re-renders)', () => {
      ++k;
      list.update('team', { team_id: String((k % n) + 1), name: `Renamed ${k}` });
    });
    bench(`batch-write every row (${label} rows re-render)`, () => {
      ++k;
      list.batch(() => {
        for (let i = 1; i <= n; ++i) {
          list.update('team', { team_id: String(i), name: `Renamed ${k}` });
        }
      });
    }, { per: n });
    bench('render_current (list and every row rebuilt)', () => list.render_current(), { per: n });
  }, {
    before() {
      list = new_list(n, rows);
      list.render();

      let lists = TeamList.renders;
      let row_renders = TeamRow.renders;
      list.update('team', { team_id: '1', name: 'Guard' });
      check(TeamRow.renders === row_renders + 1 && TeamList.renders === lists, 'a row write re-renders that row only');

      lists = TeamList.renders;
      row_renders = TeamRow.renders;
      list.render_current();
      check(TeamList.renders === lists + 1 && TeamRow.renders === row_renders + n, 'render_current rebuilds the list and every row');
      check(render_stats().units === n + 1, `the old rows were disposed, leaving the list and ${n} rows, not ${render_stats().units}`);
    },
  });
}


class Page extends Layer {
  public decorate(container: HTMLElement): void {
    const span = document.createElement('span');
    span.textContent = this.get('team', '1')?.name ?? '';
    container.appendChild(span);
  }
}

// Every new layer deep-clones the state below it, so give it some weight.
function page_state(): Record<string, unknown> {
  const filters: Record<string, string> = {};
  for (let i = 0; i < 50; ++i) {
    filters[`filter${i}`] = `value${i}`;
  }
  return { filters, selected: ids(200), page: 1 };
}

const PENDING = 100;
let stack_rows: StoreTable = {};

/** `depth` rendered pages, each holding 100 pending rows; returns the top one. */
function stack(depth: number): Page {
  fresh();
  Store.store = { team: stack_rows };
  let top!: Page;
  for (let d = 0; d < depth; ++d) {
    top = new Page();
    if (d === 0) {
      top.state = page_state();
    }
    const pending: StoreTable = {};
    for (let i = 1; i <= PENDING; ++i) {
      const id = String(d * PENDING + i);
      pending[id] = { team_id: id, name: `Layer ${d}` };
    }
    top.store = { team: pending };
    top.render();
  }
  return top;
}

for (const depth of [1, 10, 50]) {
  suite(`Layer: stack ${depth} deep (${PENDING} pending rows per layer)`, () => {
    bench('push and render a layer', () => new Page().render(), { setup: () => stack(depth) });
    // A single layer has nothing beneath it to go back to or replace into.
    if (depth > 1) {
      bench('render_previous', (top: Page) => top.render_previous(), { setup: () => stack(depth) });
      bench('render_previous, cancel', (top: Page) => top.render_previous(true), { setup: () => stack(depth) });
      bench('render_replace', (top: Page) => top.render_replace(), { setup: () => stack(depth) });
    }
    bench('render_clear', (top: Page) => top.render_clear(), { setup: () => stack(depth) });
  }, {
    before() {
      stack_rows = team_rows(1_000);
      stack(depth);
      check(Layer.layers.length === depth, `the stack is ${depth} deep`);
      // Covered layers stop reacting, so only the top page's one read is live.
      check(render_stats().units === 1, `only the top layer is tracked, not ${render_stats().units}`);
    },
  });
}
