import { Objector } from '@esmalley/ts-utils';
import { State } from './State.ts';
import { batch, invalidate, untracked, watch } from './Render.ts';


export type StoreId = string | number;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type StoreRow = Record<string, any>;
export type StoreTable = Record<string, StoreRow>;
export type StoreData = Record<string, StoreTable>;
export type StoreQuery = StoreId[] | Record<string, unknown>;


function is_empty(obj: object): boolean {
  return Object.keys(obj).length === 0;
}

function as_list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

// Zero, blank and null are three different values, which `==` alone blurs.
function is_blank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

// Loose, because ids and flags arrive as both strings and numbers.
function is_same_value(a: unknown, b: unknown): boolean {
  // eslint-disable-next-line eqeqeq
  return a === b || (!is_blank(a) && !is_blank(b) && a == b);
}

function tables_in(stores: StoreData[], table: string): StoreTable[] {
  const tables: StoreTable[] = [];
  for (const store of stores) {
    if (table in store) {
      tables.push(store[table]);
    }
  }
  return tables;
}

// One row as the given tables show it together, the last one winning. This may
// be the stored row itself, so copy it before handing it out.
function merge_row(tables: StoreTable[], id: string): StoreRow | undefined {
  let row: StoreRow | undefined;
  let merged = false;
  for (const table of tables) {
    if (id in table) {
      if (!row) {
        row = table[id];
      } else {
        row = Object.assign(merged ? row : { ...row }, table[id]);
        merged = true;
      }
    }
  }
  return row;
}

function remove_row(store: StoreData, table: string, id: StoreId): void {
  if (table in store) {
    delete store[table][id];
    if (is_empty(store[table])) {
      delete store[table];
    }
  }
}


/**
 * Renamed from cache to respect builtin Cache
 * 
 * Table/row data layered over the stack. `Store.store` holds committed rows;
 * each layer's `store` holds its pending changes on top of the layers below.
 *
 * Reads are tracked per table and per row: a render unit that reads a table or
 * a row inside `decorate()` re-renders when that table or row is written. See
 * `Render.ts`.
 */
export class Store extends State {
  constructor() {
    super();

    this.store = {};
  }

  public static store: StoreData = {};

  // Ids handed to rows that only exist client side (see `ephemeral()`).
  public static last_insert_id_ = 0;

  public store: StoreData;

  /**
   * Groups writes so the units that read them render once, after `fn`
   * returns, instead of once per write.
   */
  public static batch<T>(fn: () => T): T {
    return batch(fn);
  }

  public batch<T>(fn: () => T): T {
    return batch(fn);
  }

  // Overwritten by Layer, which stacks stores.
  public get_layers(): Store[] {
    return [this];
  }

  // Overwritten by Layer, which stacks stores.
  public get_previous_layer(): Store | undefined {
    return undefined;
  }

  public ephemeral(id: StoreId): boolean {
    return (+id < 0);
  }

  public load(data: StoreData): void {
    const tables = new Set([...Object.keys(Store.store), ...Object.keys(data)]);
    Store.store = data;
    batch(() => {
      for (const table of tables) {
        invalidate(table);
      }
    });
  }

  public create(table: string, attributes: StoreRow): StoreRow | undefined {
    return this.update(table, {
      [table + '_id']: --Store.last_insert_id_,
      ...attributes,
    });
  }

  /**
   * Rows of `table` matching a list of ids, or a filter of column values where
   * a list means "any of these". `{}` is every row.
   */
  public read(table: string, ids_or_attributes: StoreQuery, opt_include_deleted?: boolean): StoreTable {
    const table_id = table + '_id';
    const query: Record<string, unknown> = Array.isArray(ids_or_attributes) ?
      { [table_id]: ids_or_attributes } :
      ids_or_attributes;
    const tables = tables_in(this.stores_(), table);

    let ids: Set<string>;
    if (table_id in query) {
      ids = new Set(as_list(query[table_id]).map(String));
      for (const id of ids) {
        watch(table, id);
      }
    } else {
      ids = new Set();
      for (let i = tables.length - 1; i >= 0; --i) {
        for (const id in tables[i]) {
          ids.add(id);
        }
      }
      watch(table);
    }

    const columns = Object.keys(query).filter((column) => column !== table_id);
    const values = columns.map((column) => as_list(query[column]));

    const results: StoreTable = {};
    for (const id of ids) {
      const row = merge_row(tables, id);
      if (!row || (!opt_include_deleted && +row.deleted)) {
        continue;
      }
      // eslint-disable-next-line eqeqeq
      if (columns.every((column, i) => column in row && values[i].some((value) => value == row[column]))) {
        results[id] = Objector.deepClone(row);
      }
    }
    return results;
  }

  // Every store a read goes through, oldest first.
  private stores_(): StoreData[] {
    const stores = [Store.store];
    for (const layer of this.get_layers()) {
      stores.push(layer.store);
    }
    return stores;
  }

  public update(table: string, attributes: StoreRow): StoreRow | undefined {
    return this.store_update_(this.store, table, attributes);
  }

  // Writes straight into the committed store.
  public extend(table: string, attributes: StoreRow): StoreRow | undefined {
    return this.store_update_(Store.store, table, attributes);
  }

  private store_update_(target: StoreData, table: string, attributes: StoreRow): StoreRow | undefined {
    const id = attributes[table + '_id'];
    if (is_blank(id)) {
      throw new Error(`cannot write to ${table} without a ${table}_id`);
    }
    if (!(table in target)) {
      target[table] = {};
    }
    if (!(id in target[table])) {
      target[table][id] = {};
    }
    Object.assign(target[table][id], attributes);

    const deleted = ('deleted' in attributes) && Boolean(+attributes.deleted);
    // Untracked, so a write inside decorate() does not subscribe the unit to
    // the row it just wrote.
    const row = untracked(() => this.get(table, id, deleted));

    // A deleted row that never reached the server can simply be forgotten.
    if (deleted && this.ephemeral(id)) {
      for (const layer of this.get_layers()) {
        remove_row(layer.store, table, id);
      }
    }

    invalidate(table, [id]);
    return row;
  }

  public del(table: string, id: StoreId): StoreRow | undefined {
    return this.update(table, {
      [table + '_id']: id,
      deleted: '1',
    });
  }

  public get(table: string, id_or_attributes: StoreId | StoreQuery, opt_include_deleted?: boolean): StoreRow | undefined {
    // One id is by far the most common read, so it skips the filtering.
    if (typeof id_or_attributes === 'number' || typeof id_or_attributes === 'string') {
      watch(table, id_or_attributes);
      const row = merge_row(tables_in(this.stores_(), table), String(id_or_attributes));
      return row && (opt_include_deleted || !+row.deleted) ? Objector.deepClone(row) : undefined;
    }

    const results = this.read(table, id_or_attributes, opt_include_deleted);
    for (const id in results) {
      return results[id];
    }
    return undefined;
  }

  /** Drops this layer's pending changes: one row, one table, or all of them. */
  public purge(opt_table?: string, opt_id?: StoreId): void {
    if (opt_table === undefined) {
      // In place: components hold a reference to this store.
      const tables = Object.keys(this.store);
      for (const table of tables) {
        delete this.store[table];
      }
      batch(() => {
        for (const table of tables) {
          invalidate(table);
        }
      });
    } else if (opt_id === undefined) {
      delete this.store[opt_table];
      invalidate(opt_table);
    } else {
      remove_row(this.store, opt_table, opt_id);
      invalidate(opt_table, [opt_id]);
    }
  }

  /** The pending changes that differ from what the layers beneath show. */
  public diff(): StoreData | null {
    this.store_remove_unnecessary_updates_();
    return is_empty(this.store) ? null : this.store;
  }

  /**
   * Hands this layer's pending changes to the layer beneath it.
   *
   * todo: server sync, which should send the changes to a backend and swap
   * negative (ephemeral) ids for the real ones it returns.
   */
  public flush(): void {
    if (this.get_previous_layer()) {
      this.propagate();
    }
  }

  // Drops pending values the stores beneath already show. A row that ends up
  // empty is dropped too, and its readers re-render once.
  private store_remove_unnecessary_updates_(): void {
    const stores = this.stores_();
    const own = stores.indexOf(this.store);
    const beneath = own === -1 ? stores : stores.slice(0, own);

    batch(() => {
      for (const table of Object.keys(this.store)) {
        const table_id = table + '_id';
        const tables = tables_in(beneath, table);
        for (const id of Object.keys(this.store[table])) {
          const shown = merge_row(tables, id);
          if (!shown || this.ephemeral(id)) {
            continue;
          }

          const row = this.store[table][id];
          for (const column of Object.keys(row)) {
            if (column !== table_id && is_same_value(shown[column], row[column])) {
              delete row[column];
            }
          }
          if (Object.keys(row).every((column) => column === table_id)) {
            delete this.store[table][id];
            invalidate(table, [id]);
          }
        }
        // Once per table: checking after every row is slow on a big one.
        if (is_empty(this.store[table])) {
          delete this.store[table];
        }
      }
    });
  }

  /**
   * Hands this layer's pending changes to the layer beneath it. With
   * `opt_keep_ephemeral`, only rows with real ids are copied and this layer's
   * store is left as it was.
   */
  public propagate(opt_keep_ephemeral?: boolean): void {
    const previous = this.get_previous_layer();
    if (previous) {
      this.store_propagate(this.store, previous.store, opt_keep_ephemeral);
    }
  }

  protected store_propagate(from: StoreData, to: StoreData, opt_keep_ephemeral?: boolean): void {
    batch(() => {
      for (const table of Object.keys(from)) {
        if (!(table in to)) {
          to[table] = {};
        }
        const moved: StoreId[] = [];
        for (const id in from[table]) {
          if (opt_keep_ephemeral && this.ephemeral(id)) {
            continue;
          }
          if (!(id in to[table])) {
            to[table][id] = {};
          }
          Object.assign(to[table][id], from[table][id]);
          moved.push(id);
        }
        if (!opt_keep_ephemeral) {
          delete from[table];
        }
        invalidate(table, moved);
      }
    });
  }
}
