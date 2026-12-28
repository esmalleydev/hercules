import { Layer } from 'hercules';
import { counter } from '../Component/counter.ts';
import { team_list } from '../Component/team_list.ts';
import { Playground } from './Playground.ts';


/**
 * Home — the root view.
 *
 * It reads no table itself, so it renders once. The pieces that read the store
 * re-render on their own: `team_list` follows the team table, `counter` follows
 * its own row. That is what keeps the input below from losing what is typed in
 * it every time a team is added.
 */
export class Home extends Layer {
  public decorate(container: HTMLElement): void {
    const div = document.createElement('div');

    const h1 = document.createElement('h1');
    h1.innerText = `Home Layer (${Layer.layers.length})`;
    div.appendChild(h1);

    new counter().render(div);

    const input = document.createElement('input');
    input.placeholder = 'team name';
    div.appendChild(input);

    const add = document.createElement('button');
    add.innerText = 'add team';
    add.disabled = true;
    div.appendChild(add);

    const typing = document.createElement('p');
    typing.innerText = 'typing: ';
    div.appendChild(typing);

    // Plain DOM for plain DOM state: no table is involved, so nothing re-renders.
    input.addEventListener('input', () => {
      add.disabled = !input.value;
      typing.innerText = `typing: ${input.value}`;
    });

    add.addEventListener('click', () => {
      if (input.value) {
        // Only team_list reads this table, so only team_list re-renders.
        this.create('team', { name: input.value });
        input.value = '';
        add.disabled = true;
        typing.innerText = 'typing: ';
      }
    });

    new team_list().render(div);

    const newLayerBtn = document.createElement('button');
    newLayerBtn.innerText = 'new layer';
    newLayerBtn.addEventListener('click', () => {
      new Home().render();
    });
    div.appendChild(newLayerBtn);

    const playground = document.createElement('button');
    playground.innerText = 'all features';
    playground.addEventListener('click', () => {
      new Playground().render();
    });
    div.appendChild(playground);

    if (this.get_previous_layer()) {
      const prevBtn = document.createElement('button');
      prevBtn.innerText = 'previous';
      prevBtn.addEventListener('click', () => {
        this.render_previous();
      });
      div.appendChild(prevBtn);

      const cancelBtn = document.createElement('button');
      cancelBtn.innerText = 'cancel';
      cancelBtn.addEventListener('click', () => {
        this.render_previous(true);
      });
      div.appendChild(cancelBtn);
    }

    container.appendChild(div);
  }
}
