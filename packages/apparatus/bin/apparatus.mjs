#!/usr/bin/env node
// @ts-check
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { copyItem, findRegistry, loadRegistry, packageMap, resolveItem } from "../src/lib.js";

const HELP = `apparatus - copia código do Apparatus para o seu projeto (modelo shadcn)

Uso:
  apparatus list                         lista os itens do registry
  apparatus add <item...> [opções]       copia os arquivos-fonte para o projeto

Opções do add:
  --dir <pasta>     destino base (padrão: src/lib). Cada item vai para <pasta>/<item>
  --keep-ext        mantém ".ts" nos imports relativos (padrão: remove)
  --force           sobrescreve arquivos existentes
  --dry-run         só mostra o que faria
  --registry <arq>  usa outro registry.json
`;

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dir: { type: "string", default: "src/lib" },
      "keep-ext": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      registry: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...names] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return command ? 0 : 1;
  }

  const registryPath = findRegistry(values.registry);
  const registry = loadRegistry(registryPath);

  if (command === "list") {
    for (const i of registry.items) console.log(`${i.name.padEnd(16)} ${i.description}`);
    return 0;
  }

  if (command === "add") {
    if (names.length === 0) {
      console.error("informe ao menos um item: apparatus add br");
      return 1;
    }
    const seen = new Set();
    const items = names.flatMap((n) => resolveItem(registry, n, seen));
    const packages = packageMap(registry);
    let failed = false;
    for (const item of items) {
      const destDir = join(process.cwd(), values.dir ?? "src/lib", item.name);
      const { written, conflicts } = copyItem({
        registryPath,
        item,
        destDir,
        keepExt: values["keep-ext"] ?? false,
        force: values.force ?? false,
        dryRun: values["dry-run"] ?? false,
        packages,
      });
      if (conflicts.length > 0) {
        failed = true;
        console.error(`"${item.name}": já existem arquivos (use --force para sobrescrever):`);
        for (const c of conflicts) console.error(`  ${relative(process.cwd(), c)}`);
        continue;
      }
      const verb = values["dry-run"] ? "copiaria" : "copiado";
      console.log(
        `${item.name}: ${verb} ${written.length} arquivos para ${relative(process.cwd(), destDir)}`,
      );
      if (item.serverOnly) {
        console.log(
          `  aviso: "${item.name}" é SOMENTE servidor. Nunca importe no cliente; em Next.js use import "server-only".`,
        );
      }
    }
    return failed ? 1 : 0;
  }

  console.error(`comando desconhecido: ${command}\n\n${HELP}`);
  return 1;
}

try {
  process.exitCode = main();
} catch (err) {
  console.error(`erro: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
