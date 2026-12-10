// Copia registry.json e os arquivos-fonte dos itens para packages/apparatus/registry,
// para a CLI funcionar via `npx @patitow/apparatus add br` fora deste repositório.
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "packages", "apparatus", "registry");
const registry = JSON.parse(readFileSync(join(root, "registry.json"), "utf8"));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, "registry.json"), join(out, "registry.json"));
for (const item of registry.items) {
  for (const file of item.files) {
    const dest = join(out, item.root, file);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(join(root, item.root, file), dest);
  }
}
console.log(`registry empacotado em ${out}`);
