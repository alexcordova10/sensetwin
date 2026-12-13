/*
  "This device has changes the account hasn't received yet." Set BEFORE writing a change (synchronously), so even
  a reload in the middle of a save never lets the account's older copy overwrite it. Cleared after a successful sync.
*/
const DIRTY = "st_unsynced_since";

export function markDirty() {
  try {
    localStorage.setItem(DIRTY, String(Date.now()));
  } catch {
    /* storage blocked */
  }
}
export function dirtySince(): number | null {
  try {
    return Number(localStorage.getItem(DIRTY)) || null;
  } catch {
    return null;
  }
}
export function markClean() {
  try {
    localStorage.removeItem(DIRTY);
  } catch {
    /* ignore */
  }
}
