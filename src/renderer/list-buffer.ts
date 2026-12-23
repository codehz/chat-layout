import { isObjectIdentityCandidate } from "./list-state-normalize";

// Absolute positions keep both the pages and the identity index stable on prepend.
export class ListBuffer<T extends {}> {
  readonly #pages = new Map<number, T[]>();
  readonly #positions = new Map<object, number>();
  #head = 0;
  #length = 0;

  constructor(items: readonly T[]) {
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

  indexOf(item: T): number {
    if (isObjectIdentityCandidate(item)) {
      const pos = this.#positions.get(item);
      return pos === undefined ? -1 : pos - this.#head;
    }
    for (let i = 0; i < this.#length; i++) {
      if (this.#read(this.#head + i) === item) return i;
    }
    return -1;
  }

  *[Symbol.iterator](): IterableIterator<T> {
    for (let i = 0; i < this.#length; i++) yield this.#read(this.#head + i);
  }

  insert(side: "push" | "unshift", items: readonly T[]): void {
    const count = items.length;
    const start =
      side === "push" ? this.#head + this.#length : this.#head - count;
    // Reserve identities before touching live pages. Roll back only this batch.
    for (let i = 0; i < count; i++) {
      const item = items[i]!;
      if (!isObjectIdentityCandidate(item)) continue;
      if (this.#positions.has(item)) {
        for (let j = 0; j < i; j++) {
          const previous = items[j]!;
          if (isObjectIdentityCandidate(previous))
            this.#positions.delete(previous);
        }
        throw new Error("ListState items must use unique object references.");
      }
      this.#positions.set(item, start + i);
    }
    for (let i = 0; i < count; i++) {
      const pos = start + i;
      const key = Math.floor(pos / 256);
      let page = this.#pages.get(key);
      if (!page) this.#pages.set(key, (page = []));
      page[pos & 255] = items[i]!;
    }
    if (side === "unshift") this.#head = start;
    this.#length += count;
  }

  set(index: number, item: T): void {
    const pos = this.#head + index;
    this.#forget(pos);
    this.#write(pos, item);
  }

  remove(index: number): void {
    const pos = this.#head + index;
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
    if (isObjectIdentityCandidate(item)) this.#positions.delete(item);
  }

  #write(pos: number, item: T): void {
    this.#pages.get(Math.floor(pos / 256))![pos & 255] = item;
    if (isObjectIdentityCandidate(item)) this.#positions.set(item, pos);
  }
}
