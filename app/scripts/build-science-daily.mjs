import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const tsxRequire = createRequire(require.resolve("tsx"));
const { build } = await import(tsxRequire.resolve("esbuild"));
await build({
  entryPoints: [fileURLToPath(new URL("./science-daily.mts", import.meta.url))],
  outfile: fileURLToPath(
    new URL("../build/science-daily.mjs", import.meta.url)
  ),
  bundle: true,
  packages: "external",
  platform: "node",
  target: "node22",
  format: "esm",
  tsconfig: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
  sourcemap: false,
  logLevel: "info",
});
