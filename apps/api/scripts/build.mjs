// Bundles the API and every dependency into dist/, so the production image needs no
// node_modules at all (small image, nothing unused shipped). Only optional native add-ons that
// are never used are left out.
import { build } from "esbuild";

await build({
  entryPoints: ["src/server.ts", "src/seed.ts", "src/worker.ts", "src/realtime.ts"],
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  minifySyntax: true,
  // pg-native: optional libpq binding, unused (pure-JS driver). pino-pretty: development only.
  external: ["pg-native", "pino-pretty"],
  banner: {
    // CommonJS dependencies bundled into ESM still call require(), __dirname and __filename.
    js: [
      "import { createRequire as __createRequire } from 'node:module';",
      "import { fileURLToPath as __fileURLToPath } from 'node:url';",
      "import { dirname as __pathDirname } from 'node:path';",
      "const require = __createRequire(import.meta.url);",
      "const __filename = __fileURLToPath(import.meta.url);",
      "const __dirname = __pathDirname(__filename);",
    ].join("\n"),
  },
  logLevel: "warning",
});
