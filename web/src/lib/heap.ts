/*
  Binary min-heap keyed by a number (priority). Used by Dijkstra / A* for doorways and routes.
  Ties are broken by insertion order (FIFO), so results are deterministic and never depend on array layout.
*/
export class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  private seq: number[] = [];
  private counter = 0;

  get size() {
    return this.keys.length;
  }

  push(val: number, key: number) {
    this.keys.push(key);
    this.vals.push(val);
    this.seq.push(this.counter++);
    this.up(this.keys.length - 1);
  }

  // Remove and return the value with the smallest key (and that key in .lastKey).
  lastKey = 0;
  pop(): number {
    const top = this.vals[0];
    this.lastKey = this.keys[0];
    const k = this.keys.pop()!, v = this.vals.pop()!, s = this.seq.pop()!;
    if (this.keys.length) {
      this.keys[0] = k;
      this.vals[0] = v;
      this.seq[0] = s;
      this.down(0);
    }
    return top;
  }

  private less(i: number, j: number) {
    return this.keys[i] < this.keys[j] || (this.keys[i] === this.keys[j] && this.seq[i] < this.seq[j]);
  }

  private swap(i: number, j: number) {
    [this.keys[i], this.keys[j]] = [this.keys[j], this.keys[i]];
    [this.vals[i], this.vals[j]] = [this.vals[j], this.vals[i]];
    [this.seq[i], this.seq[j]] = [this.seq[j], this.seq[i]];
  }

  private up(i: number) {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }

  private down(i: number) {
    const n = this.keys.length;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < n && this.less(l, m)) m = l;
      if (r < n && this.less(r, m)) m = r;
      if (m === i) return;
      this.swap(i, m);
      i = m;
    }
  }
}
