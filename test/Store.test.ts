import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Component } from '../src/Component.ts';
import { Layer } from '../src/Layer.ts';
import { Reader } from './reader.ts';
import { Store } from '../src/Store.ts';


// render() needs a DOM; these tests only exercise the stack and the store.
class Page extends Layer {
  public renders = 0;

  public render(): void {
    ++this.renders;
  }
}

class Widget extends Component {}


beforeEach(() => {
  for (const layer of Layer.layers) {
    layer.dispose();
  }
  Layer.layers = [];
  Store.store = {};
  Store.last_insert_id_ = 0;
});


test('create hands out negative ids', () => {
  const page = new Page();
  const first = page.create('team', { name: 'A' });
  const second = page.create('team', { name: 'B' });
  assert.deepEqual(first, { team_id: -1, name: 'A' });
  assert.equal(second?.team_id, -2);
  assert.ok(page.ephemeral(-1));
  assert.ok(!page.ephemeral(1));
});

test('read layers the committed store under each layer, newest last', () => {
  const home = new Page();
  home.load({ team: { 1: { team_id: 1, name: 'A', city: 'X' } } });
  home.update('team', { team_id: 1, name: 'B' });
  const next = new Page();
  next.update('team', { team_id: 1, name: 'C' });

  assert.deepEqual(next.get('team', 1), { team_id: 1, name: 'C', city: 'X' });
  assert.deepEqual(home.read('team', [1]), { 1: { team_id: 1, name: 'C', city: 'X' } });
  // The committed row itself is untouched.
  assert.equal(Store.store.team[1].name, 'A');
});

test('read filters by attributes, and the newest value of a column decides', () => {
  const home = new Page();
  home.load({
    team: {
      1: { team_id: 1, city: 'X' },
      2: { team_id: 2, city: 'X' },
      3: { team_id: 3, city: 'Y' },
    },
  });
  assert.deepEqual(Object.keys(home.read('team', { city: 'X' })), ['1', '2']);
  assert.deepEqual(Object.keys(home.read('team', { city: ['X', 'Y'] })), ['1', '2', '3']);

  const next = new Page();
  next.update('team', { team_id: 2, city: 'Y' });
  assert.deepEqual(Object.keys(next.read('team', { city: 'X' })), ['1']);
  assert.deepEqual(Object.keys(next.read('team', { city: 'Y' })), ['2', '3']);
  assert.deepEqual(Object.keys(next.read('team', {})), ['1', '2', '3']);
});

test('read matches loosely, so string and number ids agree', () => {
  const home = new Page();
  home.load({ team: { 1: { team_id: 1, conference_id: 10 } } });
  assert.deepEqual(Object.keys(home.read('team', { conference_id: '10' })), ['1']);
  assert.equal(home.get('team', '1')?.team_id, 1);
});

test('read does not mutate the query it is given', () => {
  const home = new Page();
  const query = { city: 'X' };
  home.read('team', query);
  assert.deepEqual(query, { city: 'X' });
});

test('returned rows are copies', () => {
  const home = new Page();
  home.load({ team: { 1: { team_id: 1, name: 'A' } } });
  const row = home.get('team', 1)!;
  row.name = 'changed';
  assert.equal(home.get('team', 1)?.name, 'A');
});

test('del hides a row unless deleted rows are asked for', () => {
  const home = new Page();
  home.load({ team: { 1: { team_id: 1, name: 'A' } } });
  home.del('team', 1);
  assert.equal(home.get('team', 1), undefined);
  assert.equal(home.get('team', 1, true)?.deleted, '1');
});

test('deleting an ephemeral row forgets it in every layer', () => {
  const home = new Page();
  const team = home.create('team', { name: 'A' })!;
  const next = new Page();
  next.update('team', { team_id: team.team_id, name: 'B' });
  next.del('team', team.team_id);
  assert.deepEqual(home.store, {});
  assert.deepEqual(next.store, {});
});

test('purge clears a row, a table, or everything', () => {
  const home = new Page();
  home.update('team', { team_id: 1, name: 'A' });
  home.update('team', { team_id: 2, name: 'B' });
  home.update('game', { game_id: 1 });

  home.purge('team', 1);
  assert.deepEqual(Object.keys(home.store.team), ['2']);
  home.purge('team');
  assert.deepEqual(Object.keys(home.store), ['game']);
  home.purge();
  assert.deepEqual(home.store, {});
});

test('diff drops pending values that already match the committed store', () => {
  const home = new Page();
  home.load({ team: { 1: { team_id: 1, name: 'A', city: 'X' } } });
  home.update('team', { team_id: 1, name: 'A', city: 'Y' });
  assert.deepEqual(home.diff(), { team: { 1: { team_id: 1, city: 'Y' } } });
  home.update('team', { team_id: 1, city: 'X' });
  assert.equal(home.diff(), null);
});

test('flush hands pending changes to the layer beneath', () => {
  const home = new Page();
  const next = new Page();
  next.create('team', { name: 'A' });
  next.flush();
  assert.deepEqual(next.store, {});
  assert.deepEqual(home.store, { team: { '-1': { team_id: -1, name: 'A' } } });
});

test('flush on the bottom layer keeps its changes pending', () => {
  const home = new Page();
  home.create('team', { name: 'A' });
  home.flush();
  assert.deepEqual(Object.keys(home.store.team), ['-1']);
});

test('render_previous flushes, pops and renders the layer beneath', () => {
  const home = new Page();
  const next = new Page();
  next.create('team', { name: 'A' });
  next.render_previous();
  assert.deepEqual(Layer.layers, [home]);
  assert.equal(home.renders, 1);
  assert.equal(home.get('team', -1)?.name, 'A');
});

test('render_previous with cancel drops the pending changes', () => {
  const home = new Page();
  const next = new Page();
  next.create('team', { name: 'A' });
  next.render_previous(true);
  assert.deepEqual(Layer.layers, [home]);
  assert.equal(home.get('team', -1), undefined);
});

test('render_clear folds older layers under the top one', () => {
  const home = new Page();
  home.update('team', { team_id: 1, name: 'old', city: 'X' });
  new Page().update('team', { team_id: 2, name: 'middle' });
  const top = new Page();
  top.update('team', { team_id: 1, name: 'new' });

  top.render_clear();
  assert.deepEqual(Layer.layers, [top]);
  assert.deepEqual(top.store.team, {
    1: { team_id: 1, name: 'new', city: 'X' },
    2: { team_id: 2, name: 'middle' },
  });
});

test('render_replace folds the replaced layer under the new one', () => {
  const home = new Page();
  const form = new Page();
  form.update('team', { team_id: 1, name: 'draft', city: 'X' });
  const review = new Page();
  review.update('team', { team_id: 1, name: 'final' });

  review.render_replace();
  assert.deepEqual(Layer.layers, [home, review]);
  assert.deepEqual(review.store.team, { 1: { team_id: 1, name: 'final', city: 'X' } });
});

test('a component shares the top layer and stays off the stack', () => {
  const home = new Page();
  const widget = new Widget();
  assert.deepEqual(Layer.layers, [home]);
  assert.equal(widget.store, home.store);
  assert.equal(widget.state, home.state);
  widget.update('team', { team_id: 1, name: 'A' });
  assert.equal(home.get('team', 1)?.name, 'A');
});

test('a component made during a render is disposed by the next render', () => {
  class Tracked extends Component {
    public disposed = false;

    public dispose(): void {
      super.dispose();
      this.disposed = true;
    }
  }

  new Page();
  const made: Tracked[] = [];
  const reader = new Reader(() => {
    made.push(new Tracked());
  });
  assert.equal(made.length, 1);
  assert.equal(made[0].disposed, false);

  reader.render_and_mount_();
  assert.equal(made.length, 2);
  assert.equal(made[0].disposed, true, 'the first render\'s component went with it');
  assert.equal(made[1].disposed, false);

  reader.dispose();
  assert.equal(made[1].disposed, true);
});

test('a unit reading a row re-renders when any layer writes it', () => {
  const home = new Page();
  const seen: unknown[] = [];
  const reader = new Reader(() => {
    seen.push(home.get('team', 1)?.name);
  });

  home.extend('team', { team_id: 1, name: 'A' });
  home.update('team', { team_id: 1, name: 'B' });
  const next = new Page();
  next.update('team', { team_id: 1, name: 'C' });
  next.render_previous(true);
  home.purge('team');
  assert.deepEqual(seen, [undefined, 'A', 'B', 'C', 'B', 'A']);

  // Other tables are not its business.
  home.update('game', { game_id: 1 });
  assert.equal(seen.length, 6);
  reader.dispose();
});

test('batch renders once for a run of writes', () => {
  const home = new Page();
  const seen: unknown[] = [];
  const reader = new Reader(() => {
    seen.push(Object.keys(home.read('team', {})).length);
  });

  home.batch(() => {
    home.create('team', { name: 'A' });
    home.create('team', { name: 'B' });
    home.create('team', { name: 'C' });
  });

  assert.deepEqual(seen, [0, 3]);
  reader.dispose();
});

test('writing during a render does not subscribe the unit to that table', () => {
  const home = new Page();
  const reader = new Reader(() => {
    home.update('log', { log_id: 1 });
  });
  home.update('log', { log_id: 99 });
  assert.equal(reader.runs, 1);
  reader.dispose();
});

test('create re-renders collection queries but not unrelated row queries', () => {
  const home = new Page();
  home.update('team', { team_id: 1, name: 'Team One' });

  const collection = new Reader(() => {
    home.read('team', {});
  });
  const row = new Reader(() => {
    home.get('team', 1);
  });

  assert.equal(collection.runs, 1);
  assert.equal(row.runs, 1);

  // Creating a team touches the table and the new row (-1), not team 1.
  home.create('team', { name: 'Team Two' });

  assert.equal(collection.runs, 2, 'the collection query should re-render on create');
  assert.equal(row.runs, 1, 'the query for team 1 should not re-render when team 2 is created');

  collection.dispose();
  row.dispose();
});

test('updating a row re-renders that row and the collection, but not other rows', () => {
  const home = new Page();
  home.update('team', { team_id: 1, name: 'Alpha' });
  home.update('team', { team_id: 2, name: 'Beta' });

  const one = new Reader(() => {
    home.get('team', 1);
  });
  const two = new Reader(() => {
    home.get('team', 2);
  });
  const collection = new Reader(() => {
    home.read('team', {});
  });

  assert.equal(one.runs, 1);
  assert.equal(two.runs, 1);
  assert.equal(collection.runs, 1);

  home.update('team', { team_id: 1, name: 'Alpha Updated' });

  assert.equal(one.runs, 2, 'team 1 should re-render on a team 1 update');
  assert.equal(two.runs, 1, 'team 2 should not re-render on a team 1 update');
  assert.equal(collection.runs, 2, 'the collection should re-render on a row update');

  home.del('team', 1);

  assert.equal(one.runs, 3, 'team 1 should re-render on a team 1 del');
  assert.equal(two.runs, 1, 'team 2 should not re-render on a team 1 del');
  assert.equal(collection.runs, 3, 'the collection should re-render on a row del');

  one.dispose();
  two.dispose();
  collection.dispose();
});

test('a single id query written as { table_id: id } tracks that row', () => {
  const home = new Page();
  home.update('team', { team_id: 1, name: 'One' });
  home.update('team', { team_id: 2, name: 'Two' });

  const reader = new Reader(() => {
    home.read('team', { team_id: 1 });
  });

  assert.equal(reader.runs, 1);

  home.create('team', { name: 'Three' });
  assert.equal(reader.runs, 1, 'a new row is not this row');

  home.update('team', { team_id: 2, name: 'Two B' });
  assert.equal(reader.runs, 1, 'another row is not this row');

  home.update('team', { team_id: 1, name: 'One B' });
  assert.equal(reader.runs, 2);

  reader.dispose();
});

test('diff does not re-render when the pending changes are real', () => {
  const home = new Page();
  home.load({ team: { 1: { team_id: 1, name: 'A' } } });
  home.update('team', { team_id: 1, name: 'B' });

  const reader = new Reader(() => {
    home.get('team', 1);
  });

  assert.equal(reader.runs, 1);

  const d = home.diff();
  assert.ok(d);
  assert.equal(reader.runs, 1, 'diff with real changes must not re-render');

  reader.dispose();
});

test('writes to team do not reach team_member, whose name merely starts with it', () => {
  const home = new Page();
  home.load({
    team: { 1: { team_id: 1, name: 'T1' } },
    team_member: { 1: { team_member_id: 1, name: 'TM1' } },
  });

  const reader = new Reader(() => {
    home.get('team_member', 1);
  });

  assert.equal(reader.runs, 1);

  home.update('team', { team_id: 1, name: 'T1 Updated' });
  assert.equal(reader.runs, 1, 'updating team must not re-render a team_member query');

  home.purge('team');
  assert.equal(reader.runs, 1, 'purging team must not re-render a team_member query');

  reader.dispose();
});

test('row tracking agrees across string and number ids', () => {
  const home = new Page();
  home.update('team', { team_id: 1, name: 'Numeric ID' });

  const reader = new Reader(() => {
    home.get('team', '1'); // queried as a string
  });

  assert.equal(reader.runs, 1);

  home.update('team', { team_id: 1, name: 'Updated with numeric ID' }); // written as a number
  assert.equal(reader.runs, 2, 'a string query and a numeric write are the same row');

  reader.dispose();
});

test('load re-renders both collection and row queries', () => {
  const home = new Page();
  const collection = new Reader(() => {
    home.read('team', {});
  });
  const row = new Reader(() => {
    home.get('team', 1);
  });

  home.load({ team: { 1: { team_id: 1, name: 'A' } } });

  assert.equal(collection.runs, 2);
  assert.equal(row.runs, 2, 'load changes rows it cannot name, so row queries re-render');

  collection.dispose();
  row.dispose();
});


test('diff keeps a change between zero, blank and null', () => {
  const home = new Page();
  home.load({ team: { 1: { team_id: 1, wins: 0, note: null, rank: 5 } } });
  home.update('team', { team_id: 1, wins: '', note: '', rank: '5' });
  assert.deepEqual(home.diff(), { team: { 1: { team_id: 1, wins: '', note: '' } } });
});


test('diff keeps an edit that reverts the layer beneath', () => {
  const home = new Page();
  home.load({ team: { 1: { team_id: 1, name: 'A' } } });
  home.update('team', { team_id: 1, name: 'B' });
  const next = new Page();
  next.update('team', { team_id: 1, name: 'A' });

  assert.deepEqual(next.diff(), { team: { 1: { team_id: 1, name: 'A' } } });
  assert.equal(next.get('team', 1)?.name, 'A');
});


test('purging the last row of a table leaves nothing pending', () => {
  const home = new Page();
  home.update('team', { team_id: 1, name: 'A' });
  home.purge('team', 1);
  assert.equal(home.diff(), null);
});


test('update without an id throws and writes nothing', () => {
  const home = new Page();
  assert.throws(() => home.update('team', { name: 'A' }), /team_id/);
  assert.deepEqual(home.store, {});
});


test('a layer hands its changes to the layer beneath it, wherever it sits', () => {
  const home = new Page();
  const form = new Page();
  const review = new Page();
  form.update('team', { team_id: 1, name: 'A' });
  form.propagate();
  assert.deepEqual(form.store, {});
  assert.deepEqual(home.store, { team: { 1: { team_id: 1, name: 'A' } } });
  assert.deepEqual(review.store, {});

  home.propagate();
  assert.deepEqual(home.store, { team: { 1: { team_id: 1, name: 'A' } } }, 'the bottom layer keeps its own');
});


test('a query by id and column tracks only the rows it names', () => {
  const home = new Page();
  const reader = new Reader(() => home.read('team', { team_id: [1], name: 'A' }));
  home.update('team', { team_id: 2, name: 'A' });
  assert.equal(reader.runs, 1);
  home.update('team', { team_id: 1, name: 'A' });
  assert.equal(reader.runs, 2);
  reader.dispose();
});


test('a query for an undefined id matches nothing, not everything', () => {
  const home = new Page();
  home.load({ team: { 1: { team_id: 1, name: 'A' } } });
  assert.deepEqual(home.read('team', { team_id: undefined }), {});
});
