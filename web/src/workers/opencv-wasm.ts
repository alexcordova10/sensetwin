/*
  Load OpenCV's WebAssembly from its own file (opencv.wasm, made by scripts/opencv-wasm.mjs at build time)
  instead of the base64 copy inside opencv.js. The browser compiles it while it downloads and caches the
  compiled code, so the floor plan reader starts faster. Same bytes, so the same results.

  This must be imported BEFORE opencv.js: OpenCV reads the global `Module` object when it starts, and calls
  Module.instantiateWasm(imports, receiveInstance) if it is there (a standard Emscripten hook).
*/
import wasmUrl from "../../vendor/opencv/opencv.wasm?url";

type Receive = (instance: WebAssembly.Instance, module: WebAssembly.Module) => void;
const g = globalThis as unknown as { Module?: Record<string, unknown> };
g.Module ??= {};
g.Module.instantiateWasm = (imports: WebAssembly.Imports, receive: Receive) => {
  WebAssembly.instantiateStreaming(fetch(wasmUrl), imports)
    // Some servers send .wasm with the wrong content type, which streaming refuses: compile it the slow way.
    .catch(async () => WebAssembly.instantiate(await (await fetch(wasmUrl)).arrayBuffer(), imports))
    .then((r) => receive(r.instance, r.module));
  return {}; // tells OpenCV the module will arrive later through receive()
};
