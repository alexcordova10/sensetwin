import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { PNG } from "pngjs";

// Shared helpers for the floor plan parity tests (synthetic plan only; never a real school).
export const FIX = path.resolve(import.meta.dirname, "../../fixtures/floorplan");

export function loadPng(file: string) {
  const png = PNG.sync.read(readFileSync(file));
  return { data: new Uint8ClampedArray(png.data), width: png.width, height: png.height };
}

export function golden() {
  return JSON.parse(readFileSync(path.join(FIX, "golden.json"), "utf8"));
}

export function goldenArray(name: string, type: "i32" | "u16" | "u8") {
  const b = gunzipSync(readFileSync(path.join(FIX, `${name}.bin.gz`)));
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  return type === "i32" ? new Int32Array(ab) : type === "u16" ? new Uint16Array(ab) : new Uint8Array(ab);
}

// Compare two label images up to renaming of ids: same partition of pixels into spaces?
export function samePartition(a: Int32Array, b: Int32Array) {
  const map = new Map<number, number>();
  let mismatched = 0;
  for (let i = 0; i < a.length; i++) {
    if ((a[i] === 0) !== (b[i] === 0)) { mismatched++; continue; }
    if (a[i] === 0) continue;
    const m = map.get(a[i]);
    if (m === undefined) map.set(a[i], b[i]);
    else if (m !== b[i]) mismatched++;
  }
  return { mismatched, fraction: mismatched / a.length };
}

// Load OpenCV.js the plain-Node way (Vitest's ESM wrapper chokes on the module's own .then()).
import { createRequire } from "node:module";
import { waitForCV } from "../../../web/src/lib/floorplan/cvutil";
const require = createRequire(import.meta.url);
export const loadCV = () => waitForCV(require("../../../web/node_modules/@techstark/opencv-js"));
