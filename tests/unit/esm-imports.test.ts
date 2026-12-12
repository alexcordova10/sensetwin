import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Vercel runs api/ as native ES modules, which need explicit ".js" extensions on relative imports.
// (Vitest and Vite add them automatically, so without this test the bug only shows up in production.)
describe("api/ relative imports", () => {
  const dir = path.resolve(import.meta.dirname, "../../api");
  const files = [...readdirSync(dir).map((f) => path.join(dir, f)), ...readdirSync(path.join(dir, "_lib")).map((f) => path.join(dir, "_lib", f))].filter((f) => f.endsWith(".ts"));
  it.each(files.map((f) => [path.relative(dir, f), f]))("%s uses .js extensions", (_name, file) => {
    const bad = [...readFileSync(file, "utf8").matchAll(/from "(\.[^"]+)"/g)].map((m) => m[1]).filter((s) => !s.endsWith(".js"));
    expect(bad).toEqual([]);
  });
});
