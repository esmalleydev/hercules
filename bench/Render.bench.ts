import { adopt } from '../src/Render.ts';
import { Store, type StoreTable } from '../src/Store.ts';
import { Reader } from '../test/reader.ts';
import { check, check_no_leak, fresh, ids, reader, team_rows } from './fixtures.ts';
import { bench, suite } from './harness.js';


function total_runs(units: Reader[]): number {
  let runs = 0;
  for (const unit of units) {
    runs += unit.runs;
  }
  return runs;
}


{
  let store: Store;
  let readers: Reader[] = [];
  let k = 0;

  suite('Render: 1,000 row readers (10,000 rows)', () => {
    bench('write a read row (1 re-render)', () => {
      ++k;
      store.update('team', { team_id: String((k % 1_000) + 1), name: `Renamed ${k}` });
    });
    bench('write an unread row (0 re-renders)', () => store.update('team', { team_id: '5000', name: `Renamed ${++k}` }));
    bench('batch 100 writes (100 re-renders)', () => {
      ++k;
      store.batch(() => {
        for (let i = 1; i <= 100; ++i) {
          store.update('team', { team_id: String(i), name: `Renamed ${k}` });
        }
      });
    }, { per: 100 });
  }, {
    before() {
      fresh();
      store = new Store();
      store.load({ team: team_rows(10_000) });
      readers = ids(1_000).map((id) => reader(() => store.get('team', id)));

      const was = total_runs(readers);
      const seventh = readers[6].runs;
      store.update('team', { team_id: '7', name: 'Guard' });
      check(total_runs(readers) === was + 1 && readers[6].runs === seventh + 1, 'a row write re-renders only its reader');
    },
  });
}


{
  let store: Store;
  let readers: Reader[] = [];
  let k = 0;

  suite('Render: 1,000 table readers (100 rows)', () => {
    // Each re-render is a whole-table read, so this is fan-out plus 1,000 reads.
    bench('1 write, 1,000 re-renders', () => store.update('team', { team_id: '1', name: `Renamed ${++k}` }), { per: 1_000 });
  }, {
    before() {
      fresh();
      store = new Store();
      store.load({ team: team_rows(100) });
      readers = Array.from({ length: 1_000 }, () => reader(() => store.read('team', {})));

      const was = total_runs(readers);
      store.update('team', { team_id: '1', name: 'Guard' });
      check(total_runs(readers) === was + 1_000, 'a write re-renders every table reader once');
    },
  });
}


{
  let store: Store;
  let k = 0;
  const all = ids(10_000);

  suite('Render: 1 reader of 10,000 rows', () => {
    // 10,000 row subscriptions dropped and re-made on every re-render.
    bench('read by id, write 1 of its rows', () => store.update('team', { team_id: '5', name: `Renamed ${++k}` }), { per: 10_000 });
    // The same rows behind a single table subscription.
    bench('read by scan, write 1 of its rows', () => store.update('club', { club_id: '5', name: `Renamed ${++k}` }), { per: 10_000 });
  }, {
    before() {
      fresh();
      store = new Store();
      store.load({ team: team_rows(10_000), club: team_rows(10_000) });
      const by_id = reader(() => store.read('team', all));
      const by_scan = reader(() => store.read('club', {}));

      store.update('team', { team_id: '5', name: 'Guard' });
      store.update('club', { club_id: '5', name: 'Guard' });
      check(by_id.runs === 2 && by_scan.runs === 2, 'each write re-renders only its own reader');
    },
  });
}


{
  const READERS = 20;
  const WRITES = 100;
  let store: Store;
  let readers: Reader[] = [];

  const unbatched = () => {
    for (let i = 0; i < WRITES; ++i) {
      store.create('pick', { name: `Pick ${i}` });
    }
  };
  const batched = () => store.batch(unbatched);

  // Untimed: drops the last iteration's picks, so every pass writes into the same table.
  const setup = () => store.purge('pick');

  suite(`Render: ${WRITES} creates, ${READERS} table readers`, () => {
    bench(`unbatched (${(WRITES * READERS).toLocaleString('en-US')} re-renders)`, unbatched, { setup, per: WRITES });
    bench(`batched (${READERS} re-renders)`, batched, { setup, per: WRITES });
  }, {
    before() {
      fresh();
      store = new Store();
      const picks: StoreTable = {};
      for (let i = 1; i <= 10; ++i) {
        picks[String(i)] = { pick_id: String(i), name: `Pick ${i}` };
      }
      store.load({ pick: picks });
      readers = Array.from({ length: READERS }, () => reader(() => store.read('pick', {})));

      let was = total_runs(readers);
      unbatched();
      check(total_runs(readers) === was + WRITES * READERS, 'unbatched creates re-render every reader per write');
      setup();
      was = total_runs(readers);
      batched();
      check(total_runs(readers) === was + READERS, 'batched creates re-render every reader once');
    },
  });
}


// A tree in heap order: node i adopts 3i+1..3i+3, and each node reads its own row.
const DEPTH = 7;
const FAN_OUT = 3;
const TREE_SIZE = (FAN_OUT ** (DEPTH + 1) - 1) / (FAN_OUT - 1);
const LAST_LEAF = TREE_SIZE - 1;

let tree_runs = 0;

function tree_node(store: Store, i: number, depth: number): () => void {
  return () => {
    ++tree_runs;
    store.get('tree', String(i));
    if (depth < DEPTH) {
      for (let c = 1; c <= FAN_OUT; ++c) {
        adopt(new Reader(tree_node(store, FAN_OUT * i + c, depth + 1)));
      }
    }
  };
}

{
  let store: Store;
  let k = 0;
  const label = TREE_SIZE.toLocaleString('en-US');

  suite(`Render: adopt tree (depth ${DEPTH}, fan-out ${FAN_OUT}, ${label} units)`, () => {
    bench(`write the root row (${label} re-renders)`, () => store.update('tree', { tree_id: '0', v: ++k }), { per: TREE_SIZE });
    bench('write a leaf row (1 re-render)', () => store.update('tree', { tree_id: String(LAST_LEAF), v: ++k }));
    bench('batch 100 leaf writes (100 re-renders)', () => {
      ++k;
      store.batch(() => {
        for (let i = 0; i < 100; ++i) {
          store.update('tree', { tree_id: String(LAST_LEAF - i), v: k });
        }
      });
    }, { per: 100 });
  }, {
    before() {
      fresh();
      store = new Store();
      reader(tree_node(store, 0, 0));

      let was = tree_runs;
      store.update('tree', { tree_id: '0', v: 'guard' });
      check(tree_runs === was + TREE_SIZE, `a root write rebuilds all ${label} units`);
      was = tree_runs;
      store.update('tree', { tree_id: String(LAST_LEAF), v: 'guard' });
      check(tree_runs === was + 1, 'a leaf write re-renders only the leaf');
    },
  });
}


{
  let store: Store;
  const thousand = ids(1_000);

  const rows = () => {
    const units = thousand.map((id) => new Reader(() => store.get('team', id)));
    for (const unit of units) {
      unit.dispose();
    }
  };
  const tree = () => new Reader(tree_node(store, 0, 0)).dispose();

  suite('Render: build and dispose', () => {
    bench('1,000 row readers', rows, { per: 1_000 });
    bench(`${TREE_SIZE.toLocaleString('en-US')}-unit tree`, tree, { per: TREE_SIZE });
  }, {
    before() {
      fresh();
      check_no_leak('after every earlier suite is disposed');
      store = new Store();
      store.load({ team: team_rows(1_000) });
      rows();
      tree();
      check_no_leak('after building and disposing readers and a tree');
    },
  });
}
