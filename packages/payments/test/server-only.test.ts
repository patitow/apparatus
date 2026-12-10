// Garante a regra client/servidor do monorepo: pacotes de pagamento são SOMENTE servidor.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const packagesDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

type Pkg = {
  dir: string;
  json: {
    name: string;
    apparatus?: { runtime?: string };
    exports?: Record<string, unknown>;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
  };
};

function packages(): Pkg[] {
  return readdirSync(packagesDir)
    .map((d) => join(packagesDir, d))
    .filter((d) => existsSync(join(d, "package.json")))
    .map((dir) => ({ dir, json: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) }));
}

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|js|mjs)$/.test(name) ? [full] : [];
  });
}

function importsOf(file: string): string[] {
  // Ignora comentários (exemplos de uso em JSDoc não são imports de verdade).
  const text = readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  return [...text.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(
    (m) => m[1] as string,
  );
}

function conditionKeys(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([k, v]) => [k, ...conditionKeys(v)]);
}

const all = packages();
const server = all.filter((p) => p.json.apparatus?.runtime === "server");
const serverNames = new Set(server.map((p) => p.json.name));
const CLIENT_CONDITIONS = ["browser", "react-native", "default", "worker", "edge-light", "deno"];

describe("regra client/servidor", () => {
  it("os pacotes de pagamento estão marcados como servidor", () => {
    assert.ok(serverNames.has("@patitow/payments"));
    assert.ok(serverNames.has("@patitow/payments-asaas"));
  });

  it("pacotes de servidor só exportam a condição node (sem browser/react-native/default)", () => {
    for (const p of server) {
      for (const [subpath, target] of Object.entries(p.json.exports ?? {})) {
        if (subpath === "./package.json") continue;
        const keys = conditionKeys(target);
        assert.ok(keys.includes("node"), `${p.json.name} ${subpath} sem condição node`);
        for (const c of CLIENT_CONDITIONS) {
          assert.ok(!keys.includes(c), `${p.json.name} ${subpath} expõe a condição "${c}"`);
        }
      }
    }
  });

  it("README de pacote de servidor começa com o aviso", () => {
    for (const p of server) {
      const head = readFileSync(join(p.dir, "README.md"), "utf8")
        .split("\n")
        .slice(0, 6)
        .join("\n");
      assert.match(head, /SOMENTE servidor/, `${p.json.name}: README sem aviso no topo`);
    }
  });

  it("nenhum pacote de cliente ou universal depende de pacote de servidor", () => {
    for (const p of all.filter((x) => x.json.apparatus?.runtime !== "server")) {
      const deps = {
        ...p.json.dependencies,
        ...p.json.peerDependencies,
        ...p.json.optionalDependencies,
      };
      for (const name of Object.keys(deps)) {
        assert.ok(!serverNames.has(name), `${p.json.name} depende de ${name} (servidor)`);
      }
      for (const file of sourceFiles(join(p.dir, "src"))) {
        for (const spec of importsOf(file)) {
          const pkgName = spec.split("/").slice(0, 2).join("/");
          assert.ok(!serverNames.has(pkgName), `${file} importa ${spec} (servidor)`);
        }
      }
    }
  });

  it("o núcleo não tem dependência nenhuma (nem node:*)", () => {
    const core = server.find((p) => p.json.name === "@patitow/payments") as Pkg;
    assert.deepEqual(Object.keys(core.json.dependencies ?? {}), []);
    for (const file of sourceFiles(join(core.dir, "src"))) {
      for (const spec of importsOf(file)) {
        assert.ok(spec.startsWith("./"), `${file} importa ${spec}`);
      }
    }
  });

  it("o adaptador Asaas só importa o núcleo e @patitow/br", () => {
    const asaas = server.find((p) => p.json.name === "@patitow/payments-asaas") as Pkg;
    for (const file of sourceFiles(join(asaas.dir, "src"))) {
      for (const spec of importsOf(file)) {
        assert.ok(
          spec.startsWith("./") || spec === "@patitow/payments" || spec.startsWith("@patitow/br"),
          `${file} importa ${spec}`,
        );
      }
    }
  });
});
