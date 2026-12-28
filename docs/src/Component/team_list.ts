import { Component } from 'hercules';


/**
 * Reads the team table, so this component — and only this component —
 * re-renders whenever a team is created, updated or deleted. The input beside
 * it in `Home` reads no table, so whatever is typed there survives.
 */
export class team_list extends Component {
  public decorate(parent: HTMLElement) {
    const list = document.createElement('ul');

    for (const team of Object.values(this.read('team', {}))) {
      const li = document.createElement('li');
      li.innerText = `${team.name} (${team.team_id})`;

      const remove = document.createElement('button');
      remove.innerText = 'x';
      remove.addEventListener('click', () => {
        this.del('team', team.team_id);
      });
      li.appendChild(remove);

      list.appendChild(li);
    }

    parent.appendChild(list);
  }
}
