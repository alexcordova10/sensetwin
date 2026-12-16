import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { localApi } from "./vite-api-plugin.ts";

/*
  The official opencv.js carries its WebAssembly twice over: as ~16 MB of base64 text inside the script.
  The app loads the WebAssembly from its own file instead (src/workers/opencv-wasm.ts), so in the BROWSER
  bundle we leave that text out: the worker script shrinks from ~16 MB to ~0.2 MB and starts ~2 s sooner.
  The file in web/vendor/opencv is not changed (tests in Node use it as is), and the WebAssembly bytes are
  the same, so results are identical.
*/
function opencvWithoutEmbeddedWasm(): Plugin {
  return {
    name: "opencv-without-embedded-wasm",
    enforce: "pre",
    transform(code, id) {
      if (!id.replace(/\\/g, "/").endsWith("/vendor/opencv/opencv.js")) return null;
      const out = code.replace(/data:application\/octet-stream;base64,[A-Za-z0-9+/=]+/, "data:application/octet-stream;base64,");
      if (out === code) this.error("opencv.js: embedded WebAssembly not found (did the OpenCV build format change?)");
      return { code: out, map: null };
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), opencvWithoutEmbeddedWasm(), ...(process.env.LOCAL_API === "1" ? [localApi()] : [])],
  worker: { plugins: () => [opencvWithoutEmbeddedWasm()] },
});
