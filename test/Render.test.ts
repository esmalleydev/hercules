import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adopt, batch, stop_tracking, invalidate, track, untracked, watch, type Renderable } from '../src/Render.ts';


// A render unit without a DOM: it only counts how often it was asked to render
// and records what it claims to read.
class Unit implements Renderable {
  constructor(read: () => void) {
    this.read_ = read;
  }

  private read_: () => void;

  public renders = 0;
  public disposed = 0;
  public connected = true;

  public render_and_mount_(): void {
    ++this.renders;
    track(this, () => this.read_());
  }

  public dispose(): void {
    ++this.disposed;
    stop_tracking(this);
  }

  public is_connected(): boolean {
    return this.connected;
  }
}


// Nothing global to reset between tests: units unsubscribe themselves on
// dispose, and each test builds its own.


test('a unit re-renders when a table it read is invalidated', () => {
  const unit = new Unit(() => watch('team'));
  unit.render_and_mount_();
  assert.equal(unit.renders, 1);

  invalidate('team');
  assert.equal(unit.renders, 2);

  invalidate('team');
  assert.equal(unit.renders, 3);

  unit.dispose();
});


test('a unit that read nothing never re-renders', () => {
  const unit = new Unit(() => {});
  unit.render_and_mount_();

  invalidate('team');
  assert.equal(unit.renders, 1);

  unit.dispose();
});


test('invalidating one table leaves readers of another alone', () => {
  const teams = new Unit(() => watch('team'));
  const games = new Unit(() => watch('game'));
  teams.render_and_mount_();
  games.render_and_mount_();

  invalidate('team');
  assert.equal(teams.renders, 2);
  assert.equal(games.renders, 1);

  teams.dispose();
  games.dispose();
});


test('a row reader follows its own row, not its neighbors', () => {
  const one = new Unit(() => watch('team', 1));
  const two = new Unit(() => watch('team', 2));
  one.render_and_mount_();
  two.render_and_mount_();

  invalidate('team', [1]);
  assert.equal(one.renders, 2);
  assert.equal(two.renders, 1);

  invalidate('team', [2]);
  assert.equal(one.renders, 2);
  assert.equal(two.renders, 2);

  one.dispose();
  two.dispose();
});


test('a row is the same row whether its id is a string or a number', () => {
  const unit = new Unit(() => watch('team', '1'));
  unit.render_and_mount_();

  invalidate('team', [1]);
  assert.equal(unit.renders, 2);

  unit.dispose();
});


test('invalidating a whole table reaches its row readers', () => {
  const row = new Unit(() => watch('team', 1));
  const table = new Unit(() => watch('team'));
  row.render_and_mount_();
  table.render_and_mount_();

  // What load() and purge() do: the table changed, rows unknown.
  invalidate('team');
  assert.equal(row.renders, 2);
  assert.equal(table.renders, 2);

  row.dispose();
  table.dispose();
});


test('a write that names its rows leaves other rows alone', () => {
  const one = new Unit(() => watch('team', 1));
  const table = new Unit(() => watch('team'));
  one.render_and_mount_();
  table.render_and_mount_();

  // What a row write does: the table and that one row, never every row.
  invalidate('team', [2]);
  assert.equal(table.renders, 2, 'the collection reader follows every write');
  assert.equal(one.renders, 1, 'team 1 was not written');

  one.dispose();
  table.dispose();
});


test('a write that names no rows reaches only the table readers', () => {
  const row = new Unit(() => watch('team', 1));
  const table = new Unit(() => watch('team'));
  row.render_and_mount_();
  table.render_and_mount_();

  // An empty pending table leaving the stack: nothing in it changed.
  invalidate('team', []);
  assert.equal(table.renders, 2);
  assert.equal(row.renders, 1);

  row.dispose();
  table.dispose();
});


test('a table never matches another whose name it merely starts with', () => {
  const member = new Unit(() => watch('team_member', 1));
  const members = new Unit(() => watch('team_member'));
  member.render_and_mount_();
  members.render_and_mount_();

  invalidate('team');
  assert.equal(member.renders, 1);
  assert.equal(members.renders, 1);

  member.dispose();
  members.dispose();
});


test('each render replaces what the last one read', () => {
  let which = 'team';
  const unit = new Unit(() => watch(which));
  unit.render_and_mount_();

  which = 'game';
  invalidate('team');
  assert.equal(unit.renders, 2);

  // It no longer reads team, so team is no longer its business.
  invalidate('team');
  assert.equal(unit.renders, 2);

  invalidate('game');
  assert.equal(unit.renders, 3);

  unit.dispose();
});


test('reading the same table twice in one render subscribes once', () => {
  const unit = new Unit(() => {
    watch('team');
    watch('team');
    watch('team', 1);
    watch('team', 1);
  });
  unit.render_and_mount_();

  invalidate('team', [1]);
  assert.equal(unit.renders, 2);

  unit.dispose();
});


test('a disposed unit stops re-rendering', () => {
  const unit = new Unit(() => watch('team'));
  unit.render_and_mount_();
  unit.dispose();

  invalidate('team');
  assert.equal(unit.renders, 1);
});


test('batch renders once however many writes it holds', () => {
  const unit = new Unit(() => watch('team'));
  unit.render_and_mount_();

  batch(() => {
    invalidate('team');
    invalidate('team');
    invalidate('team');
    assert.equal(unit.renders, 1, 'nothing renders until the batch closes');
  });
  assert.equal(unit.renders, 2);

  unit.dispose();
});


test('nested batches flush once, at the outermost close', () => {
  const unit = new Unit(() => watch('team'));
  unit.render_and_mount_();

  batch(() => {
    batch(() => {
      invalidate('team');
    });
    assert.equal(unit.renders, 1);
    invalidate('team');
  });
  assert.equal(unit.renders, 2);

  unit.dispose();
});


test('a batch that throws still flushes what it queued', () => {
  const unit = new Unit(() => watch('team'));
  unit.render_and_mount_();

  assert.throws(() => {
    batch(() => {
      invalidate('team');
      throw new Error('nope');
    });
  }, /nope/);
  assert.equal(unit.renders, 2);

  unit.dispose();
});


test('a parent renders first and disposes an adopted child instead of re-rendering it', () => {
  const order: string[] = [];
  let child!: Unit;
  const parent = new Unit(() => {
    order.push('parent');
    watch('team');
    child = new Unit(() => {
      order.push('child');
      watch('team');
    });
    adopt(child);
    child.render_and_mount_();
  });

  parent.render_and_mount_();
  const first = child;
  assert.equal(first.renders, 1);
  order.length = 0;

  // Both read team, but the parent renders first and takes the child with it.
  invalidate('team');
  assert.deepEqual(order, ['parent', 'child']);
  assert.equal(parent.renders, 2);
  assert.equal(first.disposed, 1, 'the old child was disposed');
  assert.equal(first.renders, 1, 'the old child did not render again');
  assert.notEqual(child, first, 'the parent built a fresh child');
  assert.equal(child.renders, 1);

  parent.dispose();
});


test('a unit that is no longer connected is disposed instead of rendered', () => {
  const unit = new Unit(() => watch('team'));
  unit.render_and_mount_();
  unit.connected = false;

  invalidate('team');
  assert.equal(unit.renders, 1);
  assert.equal(unit.disposed, 1);

  // And it stays gone once it is forgotten.
  unit.connected = true;
  invalidate('team');
  assert.equal(unit.renders, 1);
});


test('untracked reads subscribe to nothing', () => {
  const unit = new Unit(() => {
    untracked(() => watch('team'));
    watch('game');
  });
  unit.render_and_mount_();

  invalidate('team');
  assert.equal(unit.renders, 1);

  invalidate('game');
  assert.equal(unit.renders, 2);

  unit.dispose();
});


test('a write made during a render joins the same flush', () => {
  const log: string[] = [];
  const other = new Unit(() => {
    log.push('other');
    watch('game');
  });
  other.render_and_mount_();

  const unit = new Unit(() => {
    log.push('unit');
    watch('team');
    if (unit.renders === 2) {
      invalidate('game');
    }
  });
  unit.render_and_mount_();
  log.length = 0;

  invalidate('team');
  assert.deepEqual(log, ['unit', 'other']);
  assert.equal(other.renders, 2);

  unit.dispose();
  other.dispose();
});


test('a unit that writes what it reads trips the loop guard', () => {
  const unit = new Unit(() => {
    watch('team');
    invalidate('team');
  });

  try {
    assert.throws(() => unit.render_and_mount_(), /looped 100 times/);
  } finally {
    // It is still subscribed to the table it writes; leave it watching and
    // every later invalidation of that table trips the guard again.
    unit.dispose();
  }
});


test('watching or invalidating outside a render does nothing', () => {
  assert.doesNotThrow(() => watch('team'));
  assert.doesNotThrow(() => watch('team', 1));
  assert.doesNotThrow(() => invalidate('team'));
  assert.doesNotThrow(() => invalidate('team', [1]));
});


test('adopting outside a render does nothing', () => {
  const orphan = new Unit(() => {});
  assert.doesNotThrow(() => adopt(orphan));
});


test('one unit throwing does not leave the others stale', () => {
  const broken = new Unit(() => {
    watch('team');
    if (broken.renders === 2) {
      throw new Error('broken decorate');
    }
  });
  const fine = new Unit(() => watch('team'));
  broken.render_and_mount_();
  fine.render_and_mount_();

  assert.throws(() => invalidate('team'), /broken decorate/);
  assert.equal(fine.renders, 2);

  broken.dispose();
  fine.dispose();
});
