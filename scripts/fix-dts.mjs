// O tsc reescreve ".ts" -> ".js" no JS emitido, mas deixa ".ts" nos .d.ts.
// Ajusta os .d.ts para que quem consome com moduleResolution node16/bundler resolva os tipos.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = resolve(process.argv[2] ?? "dist");
for (const name of readdirSync(dir)) {
  if (!name.endsWith(".d.ts")) continue;
  const file = join(dir, name);
  const text = readFileSync(file, "utf8");
  const fixed = text.replace(/(\bfrom\s+["']\.{1,2}\/[^"']+?)\.ts(["'])/g, "$1.js$2");
  if (fixed !== text) writeFileSync(file, fixed);
}
