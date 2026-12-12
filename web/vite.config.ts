import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { localApi } from "./vite-api-plugin.ts";

export default defineConfig({
  plugins: [react(), tailwindcss(), ...(process.env.LOCAL_API === "1" ? [localApi()] : [])],
});
