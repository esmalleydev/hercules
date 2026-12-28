import { Component, Layer, Store } from 'hercules';


/** Shows the last result, the committed rows, and what each page has pending. */
export class inspector extends Component {
  public decorate(container: HTMLElement): void {
    // Reading the whole table is what makes this follow every team write.
    this.read('team', {});

    const lines = [
      `last result: ${this.get('log', 1)?.text ?? 'nothing yet'}`,
      `committed: ${JSON.stringify(Store.store.team ?? {})}`,
      ...Layer.layers.map((layer, i) => `page ${i + 1} pending: ${JSON.stringify(layer.store.team ?? {})}`),
    ];

    for (const line of lines) {
      const p = document.createElement('p');
      p.innerText = line;
      container.appendChild(p);
    }
  }
}
