import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Envoy } from '../src/Envoy.ts';
import { Component } from '../src/Component.ts';
import { Layer } from '../src/Layer.ts';
import { State } from '../src/State.ts';
import { Store } from '../src/Store.ts';


class TestPage extends Layer {
  public render(): void {}
}

class TestWidget extends Component {}


beforeEach(() => {
  for (const layer of [...Layer.layers]) {
    layer.dispose();
  }
  Layer.layers = [];
  Store.store = {};
  Store.last_insert_id_ = 0;
});


test('state is a plain object, and writing it is not reactive', () => {
  const page = new TestPage();
  page.state.count = 1;

  assert.deepEqual(page.state, { count: 1 });
  assert.equal(Object.getPrototypeOf(page.state), Object.prototype);
  assert.deepEqual(Object.keys(page.state), ['count']);
});


test('a new layer deep clones the state of the one beneath it', () => {
  const first = new TestPage();
  first.state.score = 100;
  first.state.meta = { level: 1 };

  const second = new TestPage();
  assert.equal(second.state.score, 100);
  assert.equal(second.state.meta.level, 1);

  // The clone is deep, so neither layer can reach into the other.
  second.state.score = 250;
  second.state.meta.level = 2;
  assert.equal(first.state.score, 100);
  assert.equal(first.state.meta.level, 1);
});


test('the bottom layer starts with empty state', () => {
  const page = new TestPage();
  assert.deepEqual(page.state, {});
});


test('a component shares its layer state by reference', () => {
  const page = new TestPage();
  page.state.count = 42;

  const widget = new TestWidget();
  assert.equal(widget.state, page.state);

  widget.state.count = 99;
  assert.equal(page.state.count, 99);
});


test('render_previous hands this layer state back to the one beneath', () => {
  const first = new TestPage();
  first.state.name = 'A';

  const second = new TestPage();
  second.state.name = 'B';
  second.state.extra = true;

  second.render_previous();

  assert.deepEqual(Layer.layers, [first]);
  assert.equal(first.state.name, 'B');
  assert.equal(first.state.extra, true);
});


test('render_previous with cancel leaves the layer beneath as it was', () => {
  const first = new TestPage();
  first.state.name = 'A';

  const second = new TestPage();
  second.state.name = 'B';

  second.render_previous(true);

  assert.deepEqual(Layer.layers, [first]);
  assert.equal(first.state.name, 'A');
});


test('render_current with cancel restores state from the layer beneath', () => {
  const first = new TestPage();
  first.state.name = 'A';

  const second = new TestPage();
  second.state.name = 'B';
  second.update('team', { team_id: 1, name: 'draft' });

  second.render_current(true);

  assert.equal(second.state.name, 'A');
  assert.deepEqual(second.store, {}, 'cancel also purges the pending changes');
});


test('State.envoy is a singleton shared across all State instances', () => {
  const first = new State();
  const second = new State();

  assert.ok(State.envoy instanceof Envoy);
  assert.equal(first.envoy, State.envoy);
  assert.equal(second.envoy, State.envoy);
});
