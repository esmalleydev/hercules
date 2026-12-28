import { Layer } from '../src/Layer.ts';
import { Store } from '../src/Store.ts';

/**
 * A minimal DOM for the tests: enough of Element and document for Layer to
 * create, mount, replace and remove containers, and to track isConnected.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export class MockElement {
  public tagName: string;
  public textContent: string = '';
  public innerText: string = '';
  public attributes = new Map<string, string>();
  public children: MockElement[] = [];
  public parentNode: MockElement | null = null;
  public isConnected: boolean = false;
  public hidden: boolean = false;
  public disabled: boolean = false;
  public value: string = '';
  public listeners = new Map<string, ((...args: any[]) => void)[]>();

  public classList = {
    classes: new Set<string>(),
    add: (...names: string[]) => {
      for (const n of names) this.classList.classes.add(n);
    },
    remove: (...names: string[]) => {
      for (const n of names) this.classList.classes.delete(n);
    },
    toggle: (name: string, force?: boolean) => {
      if (force !== undefined) {
        if (force) this.classList.classes.add(name);
        else this.classList.classes.delete(name);
        return force;
      }
      if (this.classList.classes.has(name)) {
        this.classList.classes.delete(name);
        return false;
      }
      this.classList.classes.add(name);
      return true;
    },
    contains: (name: string) => this.classList.classes.has(name),
  };

  constructor(tagName: string = 'div') {
    this.tagName = tagName;
  }

  public get innerHTML(): string {
    if (this.children.length === 0) {
      return this.textContent;
    }
    return this.children.map(c => `<${c.tagName}>${c.innerHTML}</${c.tagName}>`).join('');
  }

  public updateConnected_(val: boolean): void {
    this.isConnected = val;
    for (const child of this.children) {
      child.updateConnected_(val);
    }
  }

  public set innerHTML(val: string) {
    if (val === '') {
      for (const child of this.children) {
        child.parentNode = null;
        child.updateConnected_(false);
      }
      this.children = [];
      this.textContent = '';
    } else {
      this.textContent = val;
    }
  }

  // Position in parentNode.children, so replacing one of 10k siblings does not
  // scan the list: the benchmarks would otherwise time this mock, not Layer.
  public index_: number = -1;

  private index_of_(child: MockElement): number {
    if (child.parentNode === this && this.children[child.index_] === child) {
      return child.index_;
    }
    return this.children.indexOf(child);
  }

  private reindex_(from: number): void {
    for (let i = from; i < this.children.length; ++i) {
      this.children[i].index_ = i;
    }
  }

  public appendChild(child: MockElement): MockElement {
    child.parentNode = this;
    child.updateConnected_(this.isConnected);
    child.index_ = this.children.push(child) - 1;
    return child;
  }

  public replaceChild(newChild: MockElement, oldChild: MockElement): MockElement {
    const idx = this.index_of_(oldChild);
    if (idx !== -1) {
      oldChild.parentNode = null;
      oldChild.updateConnected_(false);
      newChild.parentNode = this;
      newChild.updateConnected_(this.isConnected);
      this.children[idx] = newChild;
      newChild.index_ = idx;
    }
    return oldChild;
  }

  public removeChild(child: MockElement): MockElement {
    const idx = this.index_of_(child);
    if (idx !== -1) {
      child.parentNode = null;
      child.updateConnected_(false);
      this.children.splice(idx, 1);
      this.reindex_(idx);
    }
    return child;
  }

  public insertBefore(newChild: MockElement, refChild: MockElement | null): MockElement {
    newChild.parentNode = this;
    newChild.updateConnected_(this.isConnected);
    const idx = refChild ? this.index_of_(refChild) : -1;
    if (idx === -1) {
      newChild.index_ = this.children.push(newChild) - 1;
    } else {
      this.children.splice(idx, 0, newChild);
      this.reindex_(idx);
    }
    return newChild;
  }

  public setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  public getAttribute(name: string): string | undefined {
    return this.attributes.get(name);
  }

  public removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  public addEventListener(type: string, listener: (...args: any[]) => void): void {
    let list = this.listeners.get(type);
    if (!list) {
      list = [];
      this.listeners.set(type, list);
    }
    list.push(listener);
  }

  public removeEventListener(type: string, listener: (...args: any[]) => void): void {
    const list = this.listeners.get(type);
    if (list) {
      this.listeners.set(type, list.filter(l => l !== listener));
    }
  }

  public dispatchEvent(event: { type: string }): boolean {
    const list = this.listeners.get(event.type);
    if (list) {
      for (const l of list) l(event);
    }
    return true;
  }
}


export const body = new MockElement('body');
body.isConnected = true;

(globalThis as any).document = {
  body,
  createElement(tag: string) {
    return new MockElement(tag);
  },
};

/** Drops every layer and every row, so each test starts from nothing. */
export function reset(): void {
  for (const layer of [...Layer.layers]) {
    layer.dispose();
  }
  Layer.layers = [];
  Store.store = {};
  Store.last_insert_id_ = 0;
  body.innerHTML = '';
}
