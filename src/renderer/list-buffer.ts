import type { ListKey } from "./list-state";

// Absolute positions keep both the pages and the key index stable on prepend.
export class ListBuffer<T extends {}, K extends ListKey> {
  readonly #pages = new Map<number, T[]>();
  readonly #positions = new Map<K, number>();
  #head = 0;
  #length = 0;

  constructor(
    private readonly key: (item: T) => K,
    items: readonly T[] = [],
  ) {
    this.insert("push", items);
  }

  get length(): number {
    return this.#length;
  }

  at(index: number): T | undefined {
    if (!Number.isInteger(index) || index < 0 || index >= this.#length)
      return undefined;
    return this.#read(this.#head + index);
  }

  keyOf(item: T): K {
    if (item == null)
      throw new TypeError("List item cannot be null or undefined.");
    const key = this.key(item);
    if (typeof key !== "string" && !Number.isFinite(key))
      throw new TypeError("List key must be a string or finite number.");
    return key;
  }

  indexOfKey(key: K): number {
    const pos = this.#positions.get(key);
    return pos === undefined ? -1 : pos - this.#head;
  }

  *[Symbol.iterator](): IterableIterator<T> {
    for (let i = 0; i < this.#length; i++) yield this.#read(this.#head + i);
  }

  insert(side: "push" | "unshift", items: readonly T[]): void {
    const count = items.length;
    const start =
      side === "push" ? this.#head + this.#length : this.#head - count;
    // Unpublished slots double as the rollback log.
    let written = 0;
    try {
      for (; written < count; written++) {
        const item = items[written]!;
        const key = this.keyOf(item);
        if (this.#positions.has(key)) throw new Error("Duplicate list key.");
        const pos = start + written;
        const pageId = Math.floor(pos / 256);
        let page = this.#pages.get(pageId);
        if (!page) this.#pages.set(pageId, (page = []));
        page[pos & 255] = item;
        this.#positions.set(key, pos);
      }
    } catch (error) {
      while (written) {
        const pos = start + --written;
        this.#forget(pos);
        const id = Math.floor(pos / 256);
        delete this.#pages.get(id)![pos & 255];
        if (
          !this.#length ||
          id < Math.floor(this.#head / 256) ||
          id > Math.floor((this.#head + this.#length - 1) / 256)
        ) {
          if (!written || !(pos & 255)) this.#pages.delete(id);
        }
      }
      throw error;
    }
    if (side === "unshift") this.#head = start;
    this.#length += count;
  }

  set(index: number, item: T): void {
    const pos = this.#head + index;
    const prev = this.at(index);
    if (prev === undefined) throw new Error("List item is not present.");
    if (this.keyOf(item) !== this.key(prev))
      throw new Error("Cannot change list key.");
    this.#pages.get(Math.floor(pos / 256))![pos & 255] = item;
  }

  remove(index: number): void {
    const pos = this.#head + index;
    if (this.at(index) === undefined)
      throw new Error("List item is not present.");
    const last = this.#head + this.#length - 1;
    this.#forget(pos);
    const prefix = index < last - pos;
    const end = prefix ? this.#head : last;
    const step = prefix ? -1 : 1;
    for (let p = pos; p !== end; p += step)
      this.#write(p, this.#read(p + step));
    if (prefix) this.#head++;
    this.#length--;
    const key = Math.floor(end / 256);
    if (!this.#length || (end & 255) === (prefix ? 255 : 0)) {
      this.#pages.delete(key);
    } else {
      delete this.#pages.get(key)![end & 255];
    }
    if (!this.#length) this.#head = 0;
  }

  #read(pos: number): T {
    return this.#pages.get(Math.floor(pos / 256))![pos & 255]!;
  }

  #forget(pos: number): void {
    const item = this.#read(pos);
    this.#positions.delete(this.key(item));
  }

  #write(pos: number, item: T): void {
    this.#pages.get(Math.floor(pos / 256))![pos & 255] = item;
    this.#positions.set(this.key(item), pos);
  }
}
