import { stop_tracking, track, type Renderable } from '../src/Render.ts';


/**
 * A render unit with no DOM: it runs `fn` under dependency tracking and counts
 * how often it has run. Stands in for a `Layer` or `Component` in tests that
 * care about what re-renders, not about what it renders.
 */
export class Reader implements Renderable {
  constructor(fn: () => void) {
    this.fn_ = fn;
    this.render_and_mount_();
  }

  private fn_: () => void;

  public runs = 0;

  public render_and_mount_(): void {
    ++this.runs;
    track(this, this.fn_);
  }

  public dispose(): void {
    stop_tracking(this);
  }

  public is_connected(): boolean {
    return true;
  }
}
