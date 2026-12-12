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

/*
  Same behaviour as MinHeap (smallest key first, ties in insertion order) but stored in preallocated typed arrays
  that grow by doubling: no per-push garbage, and swaps touch numbers in flat memory. Used by the router.
*/
export class TypedMinHeap {
  private keys = new Float64Array(1024);
  private vals = new Int32Array(1024);
  private seqs = new Float64Array(1024);
  private n = 0;
  private counter = 0;

  get size() {
    return this.n;
  }

  clear() {
    this.n = 0;
    this.counter = 0;
  }

  private grow() {
    const k = new Float64Array(this.keys.length * 2), v = new Int32Array(this.vals.length * 2), s = new Float64Array(this.seqs.length * 2);
    k.set(this.keys);
    v.set(this.vals);
    s.set(this.seqs);
    this.keys = k;
    this.vals = v;
    this.seqs = s;
  }

  push(val: number, key: number) {
    if (this.n === this.keys.length) this.grow();
    const K = this.keys, V = this.vals, S = this.seqs;
    const seq = this.counter++;
    let i = this.n++;
    // sift up: move parents down until the slot fits
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] < key || (K[p] === key && S[p] < seq)) break;
      K[i] = K[p];
      V[i] = V[p];
      S[i] = S[p];
      i = p;
    }
    K[i] = key;
    V[i] = val;
    S[i] = seq;
  }

  pop(): number {
    const K = this.keys, V = this.vals, S = this.seqs;
    const top = V[0];
    const n = --this.n;
    if (n > 0) {
      const key = K[n], val = V[n], seq = S[n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        let m = l;
        if (r < n && (K[r] < K[l] || (K[r] === K[l] && S[r] < S[l]))) m = r;
        if (key < K[m] || (key === K[m] && seq < S[m])) break;
        K[i] = K[m];
        V[i] = V[m];
        S[i] = S[m];
        i = m;
      }
      K[i] = key;
      V[i] = val;
      S[i] = seq;
    }
    return top;
  }
}
