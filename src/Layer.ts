import { Objector } from '@esmalley/ts-utils';
import { Store, type StoreData } from './Store.ts';
import { batch, invalidate, stop_tracking, track, type Renderable } from './Render.ts';


declare global {
  interface Window {
    // The Layer class, for poking at the stack from the browser console.
    layer?: typeof Layer;
  }
}


// Containers a newer render has replaced. Nothing inside one is on the page.
const replaced_containers = new WeakSet<Node>();


export class Layer extends Store implements Renderable {
  public static layers: Layer[] = [];

  /**
   * Debug mode: outlines each layer (blue) and component (orange) as it
   * renders. From the browser console: `layer.debug = true`.
   */
  public static debug = false;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public vesta: Record<string, any> = {};

  private layer_previous_container_?: HTMLElement;
  protected layer_parent_element_?: HTMLElement;
  private layer_before_?: Node;

  // Goes up each time this layer leaves the page, so components can tell that
  // the showing they were made for is over.
  public layer_visit_ = 0;

  protected layer_parent_?: Layer;

  constructor() {
    super();

    if (typeof window !== 'undefined' && !window.layer) {
      window.layer = Layer;
    }

    this.attach_layer_();
  }

  /**
   * Adds the layer to the stack, component overwrites me
   * You should never call this.
   */
  protected attach_layer_(): void {
    Layer.layers.push(this);
    const prev = this.get_previous_layer();
    if (prev) {
      this.state = Objector.deepClone(prev.state);
    }
    // this.vesta = {};
  }

  /**
   * The element to mount into when `render()` was not given one: where this
   * layer was before, else where the layer beneath it is, else the body.
   * Emptied, because a layer covers what was there.
   * You should never call me
   */
  protected get_default_parent_(): HTMLElement {
    const known = [this.layer_parent_element_, this.get_previous_layer()?.layer_parent_element_];
    const parent = known.find((element) => element?.isConnected) ?? document.body;
    parent.innerHTML = '';
    return parent;
  }

  /** The layer beneath this one. */
  public get_previous_layer(): Layer | undefined {
    return Layer.layers[Layer.layers.indexOf(this) - 1];
  }

  public get_top_layer(): Layer {
    return Layer.layers[Layer.layers.length - 1];
  }

  public get_layers(): Layer[] {
    return Layer.layers;
  }

  public decorate(container: HTMLElement): void {
    // Overwritten by subclasses
  }

  /**
   * Renders this unit into `opt_parent`, and re-renders it in place whenever a
   * store table or row it read is written. Without `opt_parent` it stays where
   * it is, or goes back to where it was.
   */
  public render(opt_parent?: HTMLElement, opt_before?: Node): void {
    if (opt_parent) {
      this.layer_before_ = opt_before;
    }
    this.render_and_mount_(opt_parent);
  }

  /**
   * Re-runs `decorate()` and mounts the result.
   * Called by the renderer.
   * You should never call me, use render() instead
   */
  public render_and_mount_(opt_parent?: HTMLElement): void {
    const container = document.createElement('div');
    container.classList.add(...this.get_class_names_());

    track(this, () => this.decorate(container));

    this.mount(container, opt_parent);
  }

  /**
   * False once this layer's container has left the document, which happens when
   * another layer covers it.
   */
  public is_connected(): boolean {
    return !this.layer_previous_container_ || this.layer_previous_container_.isConnected;
  }

  private mount(container: HTMLElement, opt_parent?: HTMLElement): void {
    const old = this.layer_previous_container_;
    const old_parent = old?.parentNode;

    if (old && old_parent && (!opt_parent || opt_parent === old_parent)) {
      old_parent.replaceChild(container, old);
    } else {
      if (old && old_parent) {
        old_parent.removeChild(old);
      }
      const parent = opt_parent || this.get_default_parent_();
      const before = this.layer_before_?.parentNode === parent ? this.layer_before_ : null;
      parent.insertBefore(container, before);
      this.layer_parent_element_ = parent;
    }

    if (old) {
      replaced_containers.add(old);
    }
    this.layer_previous_container_ = container;

    this.dispose_covered_layers_();

    if (Layer.debug) {
      this.highlight_render_(container);
    }

    this.dispatchEvent(new Event('render'));
    this.envoy.dispatchEvent(new Event('render'));
  }

  // An outline takes no space, and an animation leaves no styles behind, so
  // debug mode does not change the page it is showing.
  private highlight_render_(container: HTMLElement): void {
    const color = Layer.layers.includes(this) ? 'dodgerblue' : 'darkorange';
    container.animate([
      { outline: `2px solid ${color}`, outlineOffset: '-2px' },
      { outline: '2px solid transparent', outlineOffset: '-2px' },
    ], { duration: 1000, easing: 'ease-in' });
  }

  // Layers this render covered must not react to the store any more. They stay
  // on the stack, and `render_previous()` wakes them up again.
  protected dispose_covered_layers_(): void {
    for (const layer of Layer.layers) {
      if (layer !== this && !layer.is_connected()) {
        ++layer.layer_visit_;
        layer.dispose();
      }
    }
  }

  protected is_in_replaced_container_(): boolean {
    let node: Node | null | undefined = this.layer_previous_container_;
    while (node && !replaced_containers.has(node)) {
      node = node.parentNode;
    }
    return Boolean(node);
  }

  /**
   * Drops this unit's store subscriptions and the components it created, so it
   * stops re-rendering. Rendering it again brings it back.
   */
  public dispose(): void {
    stop_tracking(this);
  }

  public render_remove(): void {
    this.dispose();
    if (this.layer_previous_container_?.parentNode) {
      this.layer_previous_container_.parentNode.removeChild(this.layer_previous_container_);
    }
  }

  /** Closes the top layer and shows the one beneath. Does nothing on the last. */
  public render_previous(opt_cancel?: boolean): void {
    const top = this.get_top_layer();
    const previous = top?.get_previous_layer();
    if (!previous) {
      return;
    }

    batch(() => {
      // Disposed first, or handing its changes down would re-render it.
      top.dispose();
      if (!opt_cancel) {
        previous.state = top.state;
        top.flush();
      }
      Layer.layers.pop();
      this.layer_remove_([top]);
    });
    previous.render();
  }

  public render_current(opt_cancel?: boolean): void {
    const top = this.get_top_layer();
    if (opt_cancel) {
      top.purge();
      const previous = top.get_previous_layer();
      top.state = previous ? Objector.deepClone(previous.state) : {};
    }
    top.render();
  }

  /** Removes the layers right beneath the top one, one by default. */
  public render_replace(opt_cancel?: boolean, opt_replacements?: number) {
    const beneath = Layer.layers.length - 1;
    const count = Math.min(opt_replacements || 1, beneath);
    this.layer_fold_(Layer.layers.slice(beneath - count, beneath), opt_cancel);
  }

  /** Removes every layer beneath the top one. */
  public render_clear(opt_cancel?: boolean) {
    this.layer_fold_(Layer.layers.slice(0, -1), opt_cancel);
  }

  // Removes layers from beneath the top one, which takes over their pending
  // changes, or on cancel drops everything including its own.
  private layer_fold_(layers: Layer[], opt_cancel?: boolean): void {
    const top = this.get_top_layer();
    Layer.layers = Layer.layers.filter((layer) => !layers.includes(layer));
    if (opt_cancel) {
      top.state = {};
      top.purge();
    } else {
      top.layer_propagate_store_(layers);
    }
    this.layer_remove_(layers);
    top.render();
  }

  // Folds the stores of layers leaving the stack into this one, oldest first
  // and underneath this layer's own pending changes. Written back in place, so
  // components holding a reference to this store stay in sync.
  private layer_propagate_store_(layers: Layer[]) {
    batch(() => {
      const merged: StoreData = {};
      for (const layer of [...layers, this]) {
        this.store_propagate(layer.store, merged);
      }
      this.store_propagate(merged, this.store);
    });
  }

  // Takes layers that left the stack off the page. Their pending changes no
  // longer show through reads, so the rows they held count as changed.
  private layer_remove_(layers: Layer[]) {
    batch(() => {
      for (const layer of layers) {
        for (const table in layer.store) {
          invalidate(table, Object.keys(layer.store[table]));
        }
        ++layer.layer_visit_;
        layer.render_remove();
      }
    });
  }


  private get_class_names_(): string[] {
    const names: string[] = [];
    let proto = Object.getPrototypeOf(this);
    while (proto && proto.constructor.name !== 'Object') {
      names.unshift(proto.constructor.name);
      proto = Object.getPrototypeOf(proto);
    }
    return names;
  }
}
