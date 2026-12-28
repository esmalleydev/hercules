import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Component } from '../src/Component.ts';
import { Layer } from '../src/Layer.ts';
import { Store } from '../src/Store.ts';
import { body, MockElement, reset } from './dom.ts';


function container_of(unit: Layer): MockElement {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (unit as any).layer_previous_container_;
}


beforeEach(reset);


test('a layer mounts a container into the body, classed after its chain', () => {
  class Home extends Layer {
    public decorate(container: HTMLElement): void {
      const h1 = new MockElement('h1');
      h1.textContent = 'Home';
      (container as unknown as MockElement).appendChild(h1);
    }
  }

  const home = new Home();
  home.render();

  const container = container_of(home);
  assert.ok(container);
  assert.equal(container.isConnected, true);
  assert.equal(body.children[0], container);
  const classes = [...container.classList.classes];
  assert.deepEqual(classes.slice(-3), ['Store', 'Layer', 'Home'], 'classed after its prototype chain');
  assert.equal(container.children[0].textContent, 'Home');
});


test('a layer re-renders when a table it read is written', () => {
  class TeamPage extends Layer {
    public renders = 0;

    public decorate(container: HTMLElement): void {
      ++this.renders;
      for (const team of Object.values(this.read('team', {}))) {
        const item = new MockElement('li');
        item.textContent = team.name;
        (container as unknown as MockElement).appendChild(item);
      }
    }
  }

  const page = new TeamPage();
  page.render();
  assert.equal(page.renders, 1);

  page.create('team', { name: 'Hawks' });
  assert.equal(page.renders, 2);

  const container = container_of(page);
  assert.equal(container.children.length, 1);
  assert.equal(container.children[0].textContent, 'Hawks');
  assert.equal(container.isConnected, true, 'the replacement container is mounted');
  assert.equal(body.children.length, 1, 'in place of the old one, not beside it');
});


test('a layer that read nothing does not re-render when the store is written', () => {
  class Static extends Layer {
    public renders = 0;

    public decorate(): void {
      ++this.renders;
    }
  }

  const page = new Static();
  page.render();
  page.create('team', { name: 'Hawks' });
  assert.equal(page.renders, 1);
});


test('an empty component still mounts, so later rows render into place', () => {
  class TeamList extends Component {
    public decorate(container: HTMLElement): void {
      for (const team of Object.values(this.read('team', {}))) {
        const item = new MockElement('div');
        item.textContent = team.name;
        (container as unknown as MockElement).appendChild(item);
      }
    }
  }

  const page = new Layer();
  page.render();

  const list = new TeamList();
  list.render(body.children[0] as unknown as HTMLElement);

  const container = container_of(list);
  assert.ok(container, 'an empty list still has a container');
  assert.equal(container.isConnected, true, 'and it is in the document');
  assert.equal(container.children.length, 0);

  page.create('team', { name: 'Lakers' });

  const updated = container_of(list);
  assert.equal(updated.isConnected, true);
  assert.equal(updated.children.length, 1);
  assert.equal(updated.children[0].textContent, 'Lakers');
});


test('writing a table re-renders the component that read it, not its parent', () => {
  let parent_renders = 0;
  let child_renders = 0;

  class ChildList extends Component {
    public decorate(container: HTMLElement): void {
      ++child_renders;
      for (const team of Object.values(this.read('team', {}))) {
        const el = new MockElement('p');
        el.textContent = team.name;
        (container as unknown as MockElement).appendChild(el);
      }
    }
  }

  class ParentHome extends Layer {
    public decorate(container: HTMLElement): void {
      ++parent_renders;
      const child = new ChildList();
      child.render(container);
    }
  }

  const home = new ParentHome();
  home.render();
  assert.equal(parent_renders, 1);
  assert.equal(child_renders, 1);

  home.create('team', { name: 'Bulls' });

  assert.equal(parent_renders, 1, 'the parent read no table, so it stands');
  assert.equal(child_renders, 2, 'the child read team, so it re-renders');
});


test('sibling components follow their own rows', () => {
  let one_renders = 0;
  let two_renders = 0;

  class Card extends Component {
    constructor(id: number) {
      super();
      this.id_ = id;
    }

    private id_: number;

    public decorate(container: HTMLElement): void {
      if (this.id_ === 1) {
        ++one_renders;
      } else {
        ++two_renders;
      }
      const el = new MockElement('span');
      el.textContent = this.get('team', this.id_)?.name ?? '';
      (container as unknown as MockElement).appendChild(el);
    }
  }

  class Board extends Layer {
    public decorate(container: HTMLElement): void {
      new Card(1).render(container);
      new Card(2).render(container);
    }
  }

  const board = new Board();
  board.load({ team: { 1: { team_id: 1, name: 'A' }, 2: { team_id: 2, name: 'B' } } });
  board.render();
  assert.equal(one_renders, 1);
  assert.equal(two_renders, 1);

  board.update('team', { team_id: 1, name: 'A2' });
  assert.equal(one_renders, 2);
  assert.equal(two_renders, 1, 'team 2 did not change');

  board.update('team', { team_id: 2, name: 'B2' });
  assert.equal(one_renders, 2);
  assert.equal(two_renders, 2);
});


test('a parent re-render rebuilds its children instead of re-rendering them twice', () => {
  const built: Child[] = [];

  class Child extends Component {
    public renders = 0;

    public decorate(container: HTMLElement): void {
      ++this.renders;
      const el = new MockElement('span');
      el.textContent = String(Object.keys(this.read('team', {})).length);
      (container as unknown as MockElement).appendChild(el);
    }
  }

  class Parent extends Layer {
    public renders = 0;

    public decorate(container: HTMLElement): void {
      ++this.renders;
      // The parent reads the same table its child does.
      this.read('team', {});
      const child = new Child();
      built.push(child);
      child.render(container);
    }
  }

  const parent = new Parent();
  parent.render();
  assert.equal(parent.renders, 1);
  assert.equal(built.length, 1);

  parent.create('team', { name: 'Hawks' });

  assert.equal(parent.renders, 2);
  assert.equal(built.length, 2, 'the parent built a fresh child');
  assert.equal(built[0].renders, 1, 'the stale child did not render again');
  assert.equal(built[1].renders, 1);
});


test('a covered layer stops reacting, and render_previous wakes it up', () => {
  class Page extends Layer {
    public renders = 0;

    public decorate(container: HTMLElement): void {
      ++this.renders;
      const el = new MockElement('span');
      el.textContent = this.get('team', 1)?.name ?? '-';
      (container as unknown as MockElement).appendChild(el);
    }
  }

  const home = new Page();
  home.render();
  assert.equal(home.renders, 1);

  const next = new Page();
  next.render();
  assert.equal(next.renders, 1);
  assert.equal(container_of(home).isConnected, false, 'home was covered');

  next.update('team', { team_id: 1, name: 'A' });
  assert.equal(next.renders, 2);
  assert.equal(home.renders, 1, 'a covered layer must not render over the top one');

  next.render_previous();
  assert.equal(home.renders, 2, 'back on top, and showing the flushed change');
  assert.equal(container_of(home).children[0].textContent, 'A');

  home.update('team', { team_id: 1, name: 'B' });
  assert.equal(home.renders, 3, 'and reacting again');
});


test('render_remove detaches the container and stops the layer reacting', () => {
  class Page extends Layer {
    public renders = 0;

    public decorate(): void {
      ++this.renders;
      this.read('team', {});
    }
  }

  const page = new Page();
  page.render();
  const container = container_of(page);

  page.render_remove();
  assert.equal(container.parentNode, null);
  assert.equal(container.isConnected, false);

  page.create('team', { name: 'Hawks' });
  assert.equal(page.renders, 1);
});


test('a render dispatches render on the layer and on the envoy', () => {
  const seen: string[] = [];

  const page = new Layer();
  page.addEventListener('render', () => seen.push('layer'));
  page.envoy.addEventListener('render', () => seen.push('envoy'));

  page.render();
  assert.deepEqual(seen, ['layer', 'envoy']);
});


test('batch re-renders a layer once for a run of writes', () => {
  class TeamPage extends Layer {
    public renders = 0;

    public decorate(): void {
      ++this.renders;
      this.read('team', {});
    }
  }

  const page = new TeamPage();
  page.render();

  page.batch(() => {
    page.create('team', { name: 'A' });
    page.create('team', { name: 'B' });
    page.create('team', { name: 'C' });
  });

  assert.equal(page.renders, 2);
  assert.equal(Object.keys(page.read('team', {})).length, 3);
});


test('a component outside any layer renders off the committed store', () => {
  class Solo extends Component {
    public renders = 0;

    public decorate(container: HTMLElement): void {
      ++this.renders;
      const el = new MockElement('span');
      el.textContent = this.get('team', 1)?.name ?? '-';
      (container as unknown as MockElement).appendChild(el);
    }
  }

  const solo = new Solo();
  solo.render(body as unknown as HTMLElement);
  assert.equal(solo.renders, 1);
  assert.equal(container_of(solo).children[0].textContent, '-');

  // A component off the stack has no layer beneath it, so reads see only the
  // committed store. `update()` would write a pending store nothing reads.
  solo.extend('team', { team_id: 1, name: 'A' });
  assert.equal(solo.renders, 2);
  assert.equal(container_of(solo).children[0].textContent, 'A');
});


test('extend re-renders readers of the committed store', () => {
  class Page extends Layer {
    public renders = 0;

    public decorate(): void {
      ++this.renders;
      this.get('team', 1);
    }
  }

  const page = new Page();
  page.render();

  Store.store = {};
  page.extend('team', { team_id: 1, name: 'A' });
  assert.equal(page.renders, 2);
  assert.equal(page.get('team', 1)?.name, 'A');
});


// A page holding two components that both follow the counter row.
class CounterText extends Component {
  public renders = 0;

  public decorate(): void {
    ++this.renders;
    this.get('counter', 1);
  }
}

class CounterPage extends Layer {
  public renders = 0;
  public counters: CounterText[] = [];

  public decorate(container: HTMLElement): void {
    ++this.renders;
    this.read('team', {});
    this.counters = [new CounterText(), new CounterText()];
    for (const counter of this.counters) {
      counter.render(container);
    }
  }
}

function app_root(): MockElement {
  return body.appendChild(new MockElement('main'));
}


test('everything on a page still reacts after going back to it', () => {
  const home = new CounterPage();
  home.render();
  new CounterPage().render();
  home.get_top_layer().render_previous();

  home.update('counter', { counter_id: 1, value: 1 });
  assert.deepEqual(home.counters.map((counter) => counter.renders), [2, 2]);

  const renders = home.renders;
  home.create('team', { name: 'Hawks' });
  assert.equal(home.renders, renders + 1, 'and so does the layer itself');
});


test('pages stay in the element the first one was rendered into', () => {
  const header = body.appendChild(new MockElement('header'));
  const app = app_root();
  const home = new CounterPage();
  home.render(app as unknown as HTMLElement);

  const next = new CounterPage();
  next.render();
  assert.deepEqual(app.children, [container_of(next)]);

  next.render_previous();
  assert.deepEqual(app.children, [container_of(home)]);
  assert.deepEqual(body.children, [header, app], 'the rest of the document is left alone');
});


test('going back removes a page rendered beside the one beneath', () => {
  const app = app_root();
  const home = new CounterPage();
  home.render(app as unknown as HTMLElement);
  const next = new CounterPage();
  next.render(app as unknown as HTMLElement);

  next.render_previous();
  assert.deepEqual(app.children, [container_of(home)]);
});


test('a page being closed does not render again', () => {
  const home = new CounterPage();
  home.render();
  const next = new CounterPage();
  next.render();
  next.create('team', { name: 'Hawks' });
  const renders = next.renders;

  next.render_previous();
  assert.equal(next.renders, renders);
  assert.equal(home.renders, 2);
});


test('going back or replacing on the only page keeps it', () => {
  const home = new CounterPage();
  home.render();

  home.render_previous();
  assert.deepEqual(Layer.layers, [home]);
  home.render_replace();
  assert.deepEqual(Layer.layers, [home]);
  assert.equal(container_of(home).isConnected, true);
});


test('render_replace never removes more pages than are beneath', () => {
  const pages = [new CounterPage(), new CounterPage(), new CounterPage()];
  pages[2].render();
  pages[2].render_replace(false, 5);
  assert.deepEqual(Layer.layers, [pages[2]]);
});


test('a component made outside a render stops with its page', () => {
  const home = new CounterPage();
  home.render();
  const inside = new CounterText();
  inside.render(container_of(home) as unknown as HTMLElement);
  const modal = new CounterText();
  modal.render(body as unknown as HTMLElement);

  home.update('counter', { counter_id: 1, value: 1 });
  assert.deepEqual([inside.renders, modal.renders], [2, 2], 'both react while the page is up');

  const next = new CounterPage();
  next.render();
  next.update('counter', { counter_id: 1, value: 2 });
  assert.deepEqual([inside.renders, modal.renders], [2, 2]);
  assert.equal(body.children.length, 1, 'and the modal does not reappear over the new page');
});


test('a component made outside a render stops when its page is rebuilt', () => {
  const home = new CounterPage();
  home.render();
  const inside = new CounterText();
  inside.render(container_of(home) as unknown as HTMLElement);
  const modal = new CounterText();
  modal.render(body as unknown as HTMLElement);

  home.render_current();
  home.update('counter', { counter_id: 1, value: 1 });
  assert.equal(inside.renders, 1, 'its container went with the old render');
  assert.equal(modal.renders, 2, 'one outside the page container is still on screen');
});


test('a component kept across renders moves into the new container', () => {
  class Keeper extends Layer {
    public kept = new CounterText();

    public decorate(container: HTMLElement): void {
      this.kept.render(container);
    }
  }

  const page = new Keeper();
  page.render();
  page.render_current();
  assert.equal(container_of(page).children[0], container_of(page.kept));
});


test('debug mode outlines each unit as it renders, and is off by default', () => {
  const outlined: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (MockElement.prototype as any).animate = function animate(this: MockElement, frames: { outline: string }[]) {
    outlined.push(`${[...this.classList.classes].pop()} ${frames[0].outline.split(' ').pop()}`);
  };

  // Its own table, so pop-ups left over from the tests above do not join in.
  class Score extends Component {
    public decorate(): void {
      this.get('score', 1);
    }
  }

  class ScorePage extends Layer {
    public decorate(container: HTMLElement): void {
      new Score().render(container);
    }
  }

  try {
    const page = new ScorePage();
    page.render();
    assert.deepEqual(outlined, []);

    Layer.debug = true;
    page.update('score', { score_id: 1, value: 1 });
    assert.deepEqual(outlined, ['Score darkorange']);

    outlined.length = 0;
    page.render_current();
    assert.deepEqual(outlined, ['Score darkorange', 'ScorePage dodgerblue']);
  } finally {
    Layer.debug = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (MockElement.prototype as any).animate;
  }
});
