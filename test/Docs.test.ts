import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Component } from '../src/Component.ts';
import { Layer } from '../src/Layer.ts';
import { body, MockElement, reset } from './dom.ts';


// These mirror docs/src, so the docs pages and the framework are checked
// against the same expectations.


// docs/src/Component/counter.ts
class Counter extends Component {
  public renders = 0;
  public text!: MockElement;
  public increment!: MockElement;
  public decrement!: MockElement;

  public decorate(parent: HTMLElement): void {
    ++this.renders;
    const count = +(this.get('counter', 1)?.value ?? 0);

    this.text = new MockElement('p');
    this.text.innerText = `Counter: ${count}`;
    (parent as unknown as MockElement).appendChild(this.text);

    this.increment = new MockElement('button');
    this.increment.addEventListener('click', () => {
      this.update('counter', { counter_id: 1, value: count + 1 });
    });
    (parent as unknown as MockElement).appendChild(this.increment);

    this.decrement = new MockElement('button');
    this.decrement.addEventListener('click', () => {
      this.update('counter', { counter_id: 1, value: count - 1 });
    });
    (parent as unknown as MockElement).appendChild(this.decrement);
  }
}


// docs/src/Component/team_list.ts
class TeamList extends Component {
  public renders = 0;
  public list!: MockElement;

  public decorate(parent: HTMLElement): void {
    ++this.renders;
    this.list = new MockElement('ul');

    for (const team of Object.values(this.read('team', {}))) {
      const li = new MockElement('li');
      li.innerText = `${team.name} (${team.team_id})`;
      this.list.appendChild(li);
    }

    (parent as unknown as MockElement).appendChild(this.list);
  }
}


// docs/src/Layer/Home.ts
class Home extends Layer {
  public renders = 0;
  public counter!: Counter;
  public teams!: TeamList;
  public input!: MockElement;
  public add!: MockElement;
  public typing!: MockElement;

  public decorate(container: HTMLElement): void {
    ++this.renders;
    const div = new MockElement('div');

    this.counter = new Counter();
    this.counter.render(div as unknown as HTMLElement);

    this.input = new MockElement('input');
    div.appendChild(this.input);

    this.add = new MockElement('button');
    this.add.disabled = true;
    div.appendChild(this.add);

    this.typing = new MockElement('p');
    this.typing.innerText = 'typing: ';
    div.appendChild(this.typing);

    this.input.addEventListener('input', () => {
      this.add.disabled = !this.input.value;
      this.typing.innerText = `typing: ${this.input.value}`;
    });

    this.add.addEventListener('click', () => {
      if (this.input.value) {
        this.create('team', { name: this.input.value });
        this.input.value = '';
        this.add.disabled = true;
        this.typing.innerText = 'typing: ';
      }
    });

    this.teams = new TeamList();
    this.teams.render(div as unknown as HTMLElement);

    (container as unknown as MockElement).appendChild(div);
  }
}


function click(el: MockElement): void {
  el.dispatchEvent({ type: 'click' });
}

function type(el: MockElement, value: string): void {
  el.value = value;
  el.dispatchEvent({ type: 'input' });
}


beforeEach(reset);


test('the counter re-renders itself, and nothing else on the page', () => {
  const home = new Home();
  home.render();

  assert.equal(home.renders, 1);
  assert.equal(home.counter.renders, 1);
  assert.equal(home.teams.renders, 1);
  assert.equal(home.counter.text.innerText, 'Counter: 0');

  click(home.counter.increment);
  assert.equal(home.counter.renders, 2);
  assert.equal(home.counter.text.innerText, 'Counter: 1');
  assert.equal(home.renders, 1, 'the layer read no table');
  assert.equal(home.teams.renders, 1, 'the team list reads another table');

  click(home.counter.increment);
  assert.equal(home.counter.text.innerText, 'Counter: 2');

  click(home.counter.decrement);
  assert.equal(home.counter.text.innerText, 'Counter: 1');
  assert.equal(home.counter.renders, 4);
});


test('adding a team re-renders the list and leaves the counter alone', () => {
  const home = new Home();
  home.render();

  type(home.input, 'Hawks');
  assert.equal(home.add.disabled, false);
  assert.equal(home.typing.innerText, 'typing: Hawks');

  click(home.add);

  assert.equal(home.teams.renders, 2);
  assert.equal(home.teams.list.children.length, 1);
  assert.equal(home.teams.list.children[0].innerText, 'Hawks (-1)');
  assert.equal(home.counter.renders, 1, 'the counter reads another table');
  assert.equal(home.renders, 1, 'the layer read no table');
});


test('the input survives a write to the list beside it', () => {
  const home = new Home();
  home.render();

  const input = home.input;

  type(home.input, 'Hawks');
  click(home.add);
  type(home.input, 'half-typed name');

  // A write from somewhere else entirely.
  home.create('team', { name: 'Owls' });

  assert.equal(home.teams.renders, 3);
  assert.equal(home.input, input, 'the layer did not rebuild the input');
  assert.equal(home.input.value, 'half-typed name', 'and what was typed is still there');
});


test('a layer that reads the table rebuilds the whole page, input and all', () => {
  class Eager extends Home {
    public decorate(container: HTMLElement): void {
      // The thing not to do when a page holds an input: read the volatile
      // table at layer level, and every write rebuilds everything under it.
      this.read('team', {});
      super.decorate(container);
    }
  }

  const home = new Eager();
  home.render();

  const input = home.input;
  type(home.input, 'half-typed name');

  home.create('team', { name: 'Owls' });

  assert.equal(home.renders, 2);
  assert.notEqual(home.input, input, 'the input was rebuilt');
  assert.equal(home.input.value, '', 'so what was typed is gone');
});


test('a second layer starts from a clone of the first layer state', () => {
  const home = new Home();
  home.render();
  home.state.name = 'A';

  const next = new Home();
  next.render();

  assert.equal(next.state.name, 'A');
  assert.deepEqual(Layer.layers, [home, next]);
  assert.equal(body.children.length, 1, 'the new layer covers the old one');
});


test('render_previous flushes the counter back to the layer beneath', () => {
  const home = new Home();
  home.render();
  click(home.counter.increment);
  assert.equal(home.counter.text.innerText, 'Counter: 1');

  const next = new Home();
  next.render();
  assert.equal(next.counter.text.innerText, 'Counter: 1', 'the row shows through the stack');

  click(next.counter.increment);
  click(next.counter.increment);
  assert.equal(next.counter.text.innerText, 'Counter: 3');
  assert.equal(home.counter.renders, 2, 'the covered layer did not re-render');

  next.render_previous();

  assert.deepEqual(Layer.layers, [home]);
  assert.equal(home.renders, 2);
  assert.equal(home.counter.text.innerText, 'Counter: 3', 'the change was flushed down');
});


test('render_previous with cancel drops what the top layer changed', () => {
  const home = new Home();
  home.render();
  click(home.counter.increment);

  const next = new Home();
  next.render();
  click(next.counter.increment);
  assert.equal(next.counter.text.innerText, 'Counter: 2');

  next.render_previous(true);

  assert.deepEqual(Layer.layers, [home]);
  assert.equal(home.counter.text.innerText, 'Counter: 1', 'back to what home had');
});


test('a covered layer stops reacting to the store', () => {
  const home = new Home();
  home.render();

  const next = new Home();
  next.render();
  const before = home.counter.renders;

  next.create('team', { name: 'Owls' });
  click(next.counter.increment);

  assert.equal(home.counter.renders, before, 'nothing under the top layer renders');
  assert.equal(body.children.length, 1);
});
