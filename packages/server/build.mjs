// Builds the server bundle: packages/server/dist/main.mjs, run by `npm start`.
// Node runs it directly, with no TypeScript to compile at start (`npm run dev:server`
// still runs the sources with tsx). Everything the server imports is bundled in,
// except Node's own modules. A file Node must load on its own, such as a worker
// thread's script, goes in ENTRY_POINTS and lands next to main.mjs.
//
// dist/ sits at the same depth as src/, so paths main.ts works out from its own
// address (the repository root) are the same from the sources and from the bundle.
import { build } from "esbuild";

const ENTRY_POINTS = { main: "src/main.ts" };

await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: ENTRY_POINTS,
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  // Some bundled packages are CommonJS and call require() for Node's own modules.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  logLevel: "warning",
});
