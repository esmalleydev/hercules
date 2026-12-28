import { Component } from 'hercules';


/**
 * Shows whatever `read` returns, and how often it has rendered. It re-renders
 * only when something `read` looked at is written.
 */
export class row_watcher extends Component {
  constructor(label: string, read: (unit: Component) => unknown) {
    super();
    this.label = label;
    this.read_rows = read;
  }

  private label: string;
  private read_rows: (unit: Component) => unknown;

  public renders = 0;

  public decorate(container: HTMLElement): void {
    ++this.renders;
    container.innerText = `${this.label}: rendered ${this.renders}x\n${JSON.stringify(this.read_rows(this) ?? null)}`;
  }
}
