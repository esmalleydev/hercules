import { Layer } from '../src/Layer.ts';
import { Store, type StoreTable } from '../src/Store.ts';
import { check, fresh, ids, team_rows } from './fixtures.ts';
import { bench, suite } from './harness.js';


// Reads outside a render subscribe nothing, so these time the store alone.
for (const n of [1_000, 10_000, 100_000]) {
  let store: Store;
  const hundred = ids(100);

  suite(`Store.read (${n.toLocaleString('en-US')} rows)`, () => {
    bench('by id', () => store.get('team', '50'));
    bench('100 ids', () => store.read('team', hundred), { per: 100 });

    // Every scanned row deep-clones the query (Store.ts store_read_helper_),
    // so the scan cost tracks the row count even when nothing matches.
    bench('scan, 1/32 match', () => store.read('team', { conference_id: 3 }), { per: n });
    bench('scan, 2 columns, 5 matches', () => store.read('team', { rare: 'yes', deleted: 0 }), { per: n });
    bench('scan, no match', () => store.read('team', { name: 'nobody' }), { per: n });
    bench('whole table', () => store.read('team', {}), { per: n });
  }, {
    before() {
      fresh();
      store = new Store();
      store.load({ team: team_rows(n) });
      check(Object.keys(store.read('team', { rare: 'yes', deleted: 0 })).length === 5, 'the 2-column scan matches 5 rows');
    },
  });
}


// Each read merges the committed store with every layer's pending rows.
for (const depth of [1, 5, 20]) {
  let top: Layer;

  suite(`Store.read through ${depth} layer${depth === 1 ? '' : 's'} (10,000 rows, 100 pending per layer)`, () => {
    bench('by id', () => top.get('team', '50'));
    bench('scan, 1/32 match', () => top.read('team', { conference_id: 3 }), { per: 10_000 });
  }, {
    before() {
      fresh();
      Store.store = { team: team_rows(10_000) };
      for (let d = 0; d < depth; ++d) {
        top = new Layer();
        for (let i = 1; i <= 100; ++i) {
          top.store.team ??= {};
          top.store.team[String(i * (d + 1))] = { team_id: String(i * (d + 1)), name: `Layer ${d}` };
        }
      }
      check(Layer.layers.length === depth, `the stack is ${depth} deep`);
    },
  });
}


{
  let store: Store;
  let k = 0;

  suite('Store writes (10,000 rows, no readers)', () => {
    bench('update 1 row', () => store.update('team', { team_id: '50', name: `Renamed ${++k}` }));
    bench('create 1,000, unbatched', (fresh_store: Store) => {
      for (let i = 0; i < 1_000; ++i) {
        fresh_store.create('pick', { team_id: String(i) });
      }
    }, { setup: () => new Store(), per: 1_000 });
    bench('create 1,000, batched', (fresh_store: Store) => {
      fresh_store.batch(() => {
        for (let i = 0; i < 1_000; ++i) {
          fresh_store.create('pick', { team_id: String(i) });
        }
      });
    }, { setup: () => new Store(), per: 1_000 });
  }, {
    before() {
      fresh();
      store = new Store();
      store.load({ team: team_rows(10_000) });
    },
  });
}


// Pending rows a fresh layer is handed, built per iteration because the
// benchmarks below consume them.
function pending(n: number, opt_unchanged_every?: number): StoreTable {
  const rows: StoreTable = {};
  for (let i = 1; i <= n; ++i) {
    const unchanged = opt_unchanged_every !== undefined && i % opt_unchanged_every === 0;
    rows[String(i)] = { team_id: String(i), name: unchanged ? `Team ${i}` : `Edited ${i}` };
  }
  return rows;
}

{
  const committed = { team: team_rows(100_000) };

  suite('Store bulk (10,000 pending rows)', () => {
    // load() swaps the committed store in; it copies nothing.
    bench('load 100,000 rows', () => new Store().load(committed));

    bench('propagate to the layer below', (top: Layer) => top.propagate(), {
      setup() {
        Layer.layers = [];
        new Layer();
        const top = new Layer();
        top.store = { team: pending(10_000) };
        return top;
      },
      per: 10_000,
    });

    // Half the pending rows match the committed store and get dropped.
    bench('diff, half unchanged', (store: Store) => store.diff(), { setup: diff_fixture, per: 10_000 });
  }, {
    before() {
      fresh();
      check(Object.keys(diff_fixture().diff()?.team ?? {}).length === 5_000, 'diff drops the 5,000 unchanged rows');
    },
  });

  function diff_fixture(): Store {
    Store.store = committed;
    const store = new Store();
    store.store = { team: pending(10_000, 2) };
    return store;
  }
}
