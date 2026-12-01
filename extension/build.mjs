import { build, context } from "esbuild";
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync, rmSync } from "node:fs";
function copy(src, dst) { if (statSync(src).isDirectory()) { mkdirSync(dst, { recursive: true }); for (const f of readdirSync(src)) copy(`${src}/${f}`, `${dst}/${f}`); } else writeFileSync(dst, readFileSync(src)); }
const watch = process.argv.includes("--watch");
const opts = {
  entryPoints: { background: "src/background.ts", content: "src/content.ts", sidepanel: "src/sidepanel.ts" },
  outdir: "dist", bundle: true, format: "esm", target: "chrome120", sourcemap: true,
  define: { "process.env.API_URL": JSON.stringify(process.env.API_URL ?? "http://localhost:3001") },
};
if (!watch) rmSync("dist", { recursive: true, force: true }); // never ship files left over from older builds
mkdirSync("dist", { recursive: true });
copy("manifest.json", "dist/manifest.json");
copy("src/sidepanel.html", "dist/sidepanel.html");
copy("fixtures", "dist/fixtures");
if (watch) { const c = await context(opts); await c.watch(); console.log("watching"); }
else { await build(opts); console.log("built -> dist/ (Load unpacked)"); }
