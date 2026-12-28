import { Component } from 'hercules';


/**
 * A counter kept in the store, so the component re-renders itself when the
 * count changes and nothing else on the page does.
 */
export class counter extends Component {
  public decorate(parent: HTMLElement) {
    const count = +(this.get('counter', 1)?.value ?? 0);

    const counterText = document.createElement('p');
    counterText.innerText = `Counter: ${count}`;
    parent.appendChild(counterText);

    const increment = document.createElement('button');
    increment.innerText = '+1';
    increment.addEventListener('click', () => {
      this.update('counter', { counter_id: 1, value: count + 1 });
    });
    parent.appendChild(increment);

    const decrement = document.createElement('button');
    decrement.innerText = '-1';
    decrement.addEventListener('click', () => {
      this.update('counter', { counter_id: 1, value: count - 1 });
    });
    parent.appendChild(decrement);
  }
}
