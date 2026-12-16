/*
  Build step: copy the WebAssembly program out of the official opencv.js into its own file, opencv.wasm.

  Why: opencv.js carries its WebAssembly inside itself as ~11 MB of base64 text. A browser then has to decode
  that text and compile it without streaming, which made the floor plan reader ~2 s slower to start than the
  old npm package. As a separate .wasm file the browser compiles it WHILE downloading (streaming) and keeps
  the compiled code in its cache for the next visit.

  The bytes are exactly the ones inside the official file (decoded, not changed), and opencv.js itself is not
  touched. The output is generated on every build and is not committed (see .gitignore).
*/
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(import.meta.dirname, "../vendor/opencv");
const js = readFileSync(path.join(dir, "opencv.js"), "latin1");
const m = js.match(/data:application\/octet-stream;base64,([A-Za-z0-9+/=]+)/);
if (!m) throw new Error("opencv-wasm: no embedded WebAssembly found in opencv.js");
const wasm = Buffer.from(m[1], "base64");
// Every WebAssembly file starts with the bytes "\0asm".
if (wasm.subarray(0, 4).toString("latin1") !== "\0asm") throw new Error("opencv-wasm: embedded data is not WebAssembly");
writeFileSync(path.join(dir, "opencv.wasm"), wasm);
console.log(`opencv-wasm: wrote opencv.wasm (${(wasm.length / 1e6).toFixed(1)} MB, sha256 ${createHash("sha256").update(wasm).digest("hex").slice(0, 16)}…)`);
