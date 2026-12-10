// @ts-check
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * @typedef {{ name: string, description: string, root: string, files: string[], dependencies: string[], npm?: string, serverOnly?: boolean }} RegistryItem
 * @typedef {{ items: RegistryItem[] }} Registry
 */

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Acha o registry: `--registry`/KIT_REGISTRY, depois o empacotado (npm), depois o do repositório.
 * @param {string | undefined} explicit
 * @returns {string} caminho do registry.json
 */
export function findRegistry(explicit) {
  const candidates = [
    explicit,
    process.env.KIT_REGISTRY,
    join(here, "..", "registry", "registry.json"),
    join(here, "..", "..", "..", "registry.json"),
  ].filter((p) => typeof p === "string" && p.length > 0);
  for (const c of /** @type {string[]} */ (candidates)) {
    const abs = resolve(c);
    if (existsSync(abs)) return abs;
  }
  throw new Error("registry.json não encontrado (use --registry <caminho>)");
}

/** @param {string} registryPath @returns {Registry} */
export function loadRegistry(registryPath) {
  return JSON.parse(readFileSync(registryPath, "utf8"));
}

/**
 * Resolve o item e seus itens dependentes, sem repetir.
 * @param {Registry} registry
 * @param {string} name
 * @param {Set<string>} [seen]
 * @returns {RegistryItem[]}
 */
export function resolveItem(registry, name, seen = new Set()) {
  if (seen.has(name)) return [];
  seen.add(name);
  const item = registry.items.find((i) => i.name === name);
  if (!item) {
    const known = registry.items.map((i) => i.name).join(", ");
    throw new Error(`item "${name}" não existe no registry (disponíveis: ${known})`);
  }
  return [...item.dependencies.flatMap((d) => resolveItem(registry, d, seen)), item];
}

/**
 * Troca `from "./x.ts"` por `from "./x"` (imports relativos), para projetos com resolução de bundler.
 * @param {string} source
 */
export function stripTsExtensions(source) {
  return source.replace(/(\bfrom\s+["'])(\.{1,2}\/[^"']+?)\.ts(["'])/g, "$1$2$3");
}

/**
 * Troca imports de pacotes do registry (`@patitow/br/money`) por caminhos relativos para a cópia
 * vizinha (`../br/money.ts`). Cada item é copiado para `<dir>/<nome>`, então a dependência fica
 * em `../<nome-da-dependência>/`. Só mexe em pacotes listados em `packages`.
 * @param {string} source
 * @param {Record<string, string>} packages npm -> nome do item no registry
 * @param {number} depth quantas pastas o arquivo está abaixo da pasta do item
 */
export function rewritePackageImports(source, packages, depth = 0) {
  const up = "../".repeat(depth + 1);
  return source.replace(
    /(\bfrom\s+["'])(@[^/"']+\/[^/"']+)(\/[^"']+)?(["'])/g,
    (match, pre, pkg, sub, quote) => {
      const item = packages[pkg];
      if (!item) return match;
      const target = sub ? sub.slice(1) : "index";
      return `${pre}${up}${item}/${target}.ts${quote}`;
    },
  );
}

/**
 * Mapa npm -> nome do item, para os itens do registry que têm pacote npm.
 * @param {Registry} registry
 * @returns {Record<string, string>}
 */
export function packageMap(registry) {
  /** @type {Record<string, string>} */
  const map = {};
  for (const i of registry.items) if (i.npm) map[i.npm] = i.name;
  return map;
}

/**
 * Copia os arquivos de um item para `destDir`.
 * @param {{ registryPath: string, item: RegistryItem, destDir: string, keepExt: boolean, force: boolean, dryRun: boolean, packages?: Record<string, string> }} opts
 * @returns {{ written: string[], conflicts: string[] }}
 */
export function copyItem({ registryPath, item, destDir, keepExt, force, dryRun, packages = {} }) {
  const base = dirname(registryPath);
  const plan = item.files.map((file) => ({
    from: join(base, item.root, file),
    to: join(destDir, file),
  }));
  const conflicts = plan.filter((p) => existsSync(p.to)).map((p) => p.to);
  if (conflicts.length > 0 && !force) return { written: [], conflicts };

  const written = [];
  for (const [index, { from, to }] of plan.entries()) {
    const depth = (item.files[index] ?? "").split("/").length - 1;
    let content = rewritePackageImports(readFileSync(from, "utf8"), packages, depth);
    if (!keepExt) content = stripTsExtensions(content);
    const header = `// Copiado de ${item.npm ?? item.name} (apparatus). Agora o código é seu: edite à vontade.\n`;
    if (!dryRun) {
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, header + content);
    }
    written.push(to);
  }
  return { written, conflicts: [] };
}
