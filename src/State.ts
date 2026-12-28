import { Kontororu } from "@esmalley/ts-utils";
import { Envoy } from "./Envoy.ts";


/**
 * Base class: holds `state` and the shared `envoy`.
 *
 * `state` is a plain object. It is deep cloned onto each new layer and handed
 * back on `render_previous()`, but it is not reactive — writing it re-renders
 * nothing. Reactivity belongs to the store (see `Store` and `Render`); anything
 * the UI should update in response to goes in a table, and anything else is
 * followed by an explicit `render_current()`.
 */
export class State extends Kontororu {
  public static envoy: Envoy;

  public envoy: Envoy;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public state: any = {};

  constructor() {
    super();

    this.envoy = State.envoy = State.envoy || new Envoy();
  }
}
