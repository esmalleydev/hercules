import { Layer } from './Layer.ts';
import { adopt } from './Render.ts';


/**
 * A reusable piece of a page. It stays off the stack, shares the data of the
 * layer it was made on, and re-renders on its own.
 */
export class Component extends Layer {
  // Which showing of its layer this was rendered for (see `Layer.layer_visit_`).
  private component_visit_ = 0;

  protected attach_layer_(): void {
    const top = this.get_top_layer();
    if (top) {
      this.layer_parent_ = top;
      this.state = top.state;
      this.store = top.store;
      this.vesta = top.vesta;
    }

    // A component made while its parent renders goes away with that render.
    adopt(this);
  }

  public get_previous_layer(): Layer | undefined {
    return this.layer_parent_?.get_previous_layer();
  }

  public render(opt_parent?: HTMLElement, opt_before?: Node): void {
    this.component_visit_ = this.layer_parent_?.layer_visit_ ?? 0;
    super.render(opt_parent, opt_before);
  }

  protected get_default_parent_(): HTMLElement {
    return this.layer_parent_element_ ?? document.body;
  }

  // A component covers nothing.
  protected dispose_covered_layers_(): void {}

  /**
   * False once its layer was covered or closed, or the container it sits in was
   * rebuilt. Only matters for components made outside a render, such as in a
   * click handler. The rest are disposed by the unit that made them.
   */
  public is_connected(): boolean {
    const visit = this.layer_parent_?.layer_visit_ ?? 0;
    return visit === this.component_visit_ && !this.is_in_replaced_container_();
  }

  public addEventListener(type: string, listener: (...args: unknown[]) => void): Component {
    super.addEventListener(type, listener);
    return this;
  }
}
