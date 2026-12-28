import { Layer } from 'hercules';
import { inspector } from '../Component/inspector.ts';
import { row_watcher } from '../Component/row_watcher.ts';


interface Action {
  label: string;
  // What you should see happen.
  note: string;
  run: () => unknown;
}

// Makes every write visibly different from the last.
let writes = 0;


/**
 * Every framework feature behind a button, with the result shown beside it.
 * To try something new, add an entry to `groups()`.
 */
export class Playground extends Layer {
  private popup?: row_watcher;

  private rename(...ids: number[]): void {
    for (const id of ids) {
      this.update('team', { team_id: id, name: `Renamed ${++writes}` });
    }
  }

  private groups(): Record<string, Action[]> {
    return {
      'Rows': [
        { label: 'load', note: 'replaces the committed rows with three teams', run: () => this.load({
          team: {
            1: { team_id: 1, name: 'Hawks', city: 'Atlanta' },
            2: { team_id: 2, name: 'Celtics', city: 'Boston' },
            3: { team_id: 3, name: 'Dream', city: 'Atlanta' },
          },
        }) },
        { label: 'create', note: 'pending row with a negative id', run: () => this.create('team', { name: 'New team', city: 'Atlanta' }) },
        { label: 'update row 1', note: 'pending change, the committed row stays as it was', run: () => this.update('team', { team_id: 1, name: 'Updated' }) },
        { label: 'update without id', note: 'throws, and writes nothing', run: () => this.update('team', { name: 'Nobody' }) },
        { label: 'extend row 1', note: 'writes the committed row directly', run: () => this.extend('team', { team_id: 1, name: 'Extended' }) },
        { label: 'delete row 1', note: 'pending delete, reads stop returning the row', run: () => this.del('team', 1) },
        { label: 'purge', note: 'drops everything this page has pending', run: () => this.purge() },
        { label: 'diff', note: 'drops pending values that change nothing, returns the rest', run: () => this.diff() },
      ],
      'Reactivity': [
        { label: 'write row 1', note: 'row 1 and Atlanta render, row 2 does not', run: () => this.rename(1) },
        { label: 'write row 2', note: 'row 2 and Atlanta render: a filter follows the whole table', run: () => this.rename(2) },
        { label: 'write 3 rows', note: 'Atlanta renders 3 times', run: () => this.rename(1, 2, 3) },
        { label: 'write 3 rows in a batch', note: 'Atlanta renders once', run: () => this.batch(() => this.rename(1, 2, 3)) },
      ],
      'Pages': [
        { label: 'open page', note: 'a new page covers this one and copies its state', run: () => new Playground().render() },
        { label: 'previous', note: 'goes back, handing pending rows and state down', run: () => this.render_previous() },
        { label: 'cancel', note: 'goes back, dropping them', run: () => this.render_previous(true) },
        { label: 'replace', note: 'removes the page beneath, keeping its pending rows', run: () => this.render_replace() },
        { label: 'clear', note: 'removes every page beneath, keeping their pending rows', run: () => this.render_clear() },
        { label: 'render current', note: 'draws this page again, so the counts restart', run: () => this.render_current() },
        { label: 'propagate', note: 'hands pending rows down without leaving', run: () => this.propagate() },
      ],
      'State and components': [
        { label: 'change state', note: 'nothing changes until you click render current', run: () => {
          this.state.clicks = (this.state.clicks ?? 0) + 1;
        } },
        { label: 'open pop-up', note: 'follows row 1 until this page is covered', run: () => this.open_popup() },
        { label: 'remove pop-up', note: 'takes it off the page, and it stops rendering', run: () => this.popup?.render_remove() },
      ],
      'Debug': [
        { label: 'toggle debug mode', note: 'outlines what renders: layers blue, components orange', run: () => {
          Layer.debug = !Layer.debug;
          return Layer.debug;
        } },
      ],
    };
  }

  // Made in a click handler and outside this page's container, on purpose.
  private open_popup(): void {
    this.popup?.render_remove();
    this.popup = new row_watcher('pop-up on row 1', (unit) => unit.get('team', 1));
    this.popup.render(document.body);
  }

  // The result goes in the committed store, so the inspector follows it and it
  // is still there after changing page.
  private run(action: Action): void {
    let text: string;
    try {
      text = `${action.label} returned ${JSON.stringify(action.run()) ?? 'nothing'}`;
    } catch (error) {
      text = `${action.label} threw "${(error as Error).message}"`;
    }
    this.extend('log', { log_id: 1, text });
  }

  public decorate(container: HTMLElement): void {
    const h1 = document.createElement('h1');
    h1.innerText = `Playground (page ${Layer.layers.length})`;
    container.appendChild(h1);

    const columns = document.createElement('div');
    columns.className = 'columns';
    container.appendChild(columns);

    const buttons = document.createElement('div');
    columns.appendChild(buttons);
    const groups = this.groups();
    for (const name in groups) {
      const h2 = document.createElement('h2');
      h2.innerText = name;
      buttons.appendChild(h2);

      for (const action of groups[name]) {
        const row = document.createElement('div');
        const button = document.createElement('button');
        button.innerText = action.label;
        button.addEventListener('click', () => this.run(action));
        row.append(button, ` ${action.note}`);
        buttons.appendChild(row);
      }
    }

    const live = document.createElement('div');
    columns.appendChild(live);

    new row_watcher('row 1', (unit) => unit.get('team', 1)).render(live);
    new row_watcher('row 2', (unit) => unit.get('team', 2)).render(live);
    new row_watcher('Atlanta', (unit) => unit.read('team', { city: 'Atlanta' })).render(live);

    // Drawn with the page. State is not reactive, so this can be out of date.
    const state = document.createElement('p');
    state.id = 'state';
    state.innerText = `state when drawn: ${JSON.stringify(this.state)}`;
    live.appendChild(state);

    // Filled in by the envoy listener in main.ts.
    const events = document.createElement('p');
    events.id = 'events';
    live.appendChild(events);

    new inspector().render(live);
  }
}
