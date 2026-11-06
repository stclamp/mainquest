import { defineConfig } from "tsdown";

// Workspace packages export TypeScript sources, which Node cannot load, so they
// stay devDependencies and get inlined. Runtime dependencies remain external.
export default defineConfig({
  entry: ["src/index.ts", "src/cli.ts"],
  format: "esm",
  platform: "node",
  dts: false,
  copy: [{ from: "../../packages/db/src/migrations", to: "dist" }],
});
