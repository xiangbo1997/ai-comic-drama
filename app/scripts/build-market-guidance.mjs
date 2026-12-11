import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const tsxRequire = createRequire(require.resolve("tsx"));
const { build } = await import(tsxRequire.resolve("esbuild"));
await build({
  entryPoints: [
    fileURLToPath(new URL("./refresh-market-guidance.ts", import.meta.url)),
  ],
  outfile: fileURLToPath(
    new URL("../build/market-guidance.cjs", import.meta.url)
  ),
  bundle: true,
  packages: "external",
  platform: "node",
  target: "node22",
  format: "cjs",
  tsconfig: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
  sourcemap: false,
  logLevel: "info",
});
