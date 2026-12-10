// @ts-check
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { rewritePackageImports, stripTsExtensions } from "../src/lib.js";

const bin = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "apparatus.mjs");

/** @param {string[]} args @param {string} cwd */
function kit(args, cwd) {
  return spawnSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8" });
}

describe("apparatus CLI", () => {
  it("stripTsExtensions só mexe em imports relativos", () => {
    assert.equal(stripTsExtensions('import { a } from "./x.ts";'), 'import { a } from "./x";');
    assert.equal(stripTsExtensions("export * from '../y.ts'"), "export * from '../y'");
    assert.equal(stripTsExtensions('import z from "pkg.ts";'), 'import z from "pkg.ts";');
  });

  it("list mostra o item br", () => {
    const dir = mkdtempSync(join(tmpdir(), "apparatus-"));
    try {
      const r = kit(["list"], dir);
      assert.equal(r.status, 0);
      assert.match(r.stdout, /^br\s/m);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("add br copia os arquivos, remove .ts dos imports e não sobrescreve sem --force", () => {
    const dir = mkdtempSync(join(tmpdir(), "apparatus-"));
    try {
      const r = kit(["add", "br"], dir);
      assert.equal(r.status, 0, r.stderr);
      const cpf = join(dir, "src", "lib", "br", "cpf.ts");
      assert.ok(existsSync(cpf));
      const text = readFileSync(cpf, "utf8");
      assert.match(text, /from "\.\/digits"/);
      assert.doesNotMatch(text, /\.ts"/);
      assert.match(text, /^\/\/ Copiado de @patitow\/br/);

      writeFileSync(cpf, "// editado por mim\n");
      const again = kit(["add", "br"], dir);
      assert.equal(again.status, 1);
      assert.equal(readFileSync(cpf, "utf8"), "// editado por mim\n");

      const forced = kit(["add", "br", "--force", "--keep-ext", "--dir", "app/kit"], dir);
      assert.equal(forced.status, 0, forced.stderr);
      assert.match(readFileSync(join(dir, "app", "kit", "br", "cpf.ts"), "utf8"), /digits\.ts"/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rewritePackageImports troca pacotes do registry por caminho relativo", () => {
    const map = { "@patitow/br": "br", "@patitow/payments": "payments" };
    assert.equal(
      rewritePackageImports('import { Money } from "@patitow/br/money";', map),
      'import { Money } from "../br/money.ts";',
    );
    assert.equal(
      rewritePackageImports("export * from '@patitow/payments';", map, 1),
      "export * from '../../payments/index.ts';",
    );
    assert.equal(
      rewritePackageImports('import x from "@outro/pkg";', map),
      'import x from "@outro/pkg";',
    );
  });

  it("add payments-asaas copia as dependências e o código copiado roda sozinho", () => {
    const dir = mkdtempSync(join(tmpdir(), "apparatus-"));
    try {
      const r = kit(["add", "payments-asaas", "--keep-ext"], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /SOMENTE servidor/);
      for (const sub of [
        "br/money.ts",
        "payments/index.ts",
        "payments/testing.ts",
        "payments-asaas/index.ts",
      ]) {
        assert.ok(existsSync(join(dir, "src", "lib", sub)), sub);
      }
      const mapping = readFileSync(join(dir, "src", "lib", "payments-asaas", "mapping.ts"), "utf8");
      assert.match(mapping, /from "\.\.\/br\/money\.ts"/);
      assert.doesNotMatch(mapping, /from "@patitow\//);
      writeFileSync(join(dir, "package.json"), '{"type":"module"}');
      const code =
        'import { createAsaasWebhookParser } from "./src/lib/payments-asaas/index.ts";' +
        'import { nextPaymentState } from "./src/lib/payments/index.ts";' +
        'const p = createAsaasWebhookParser({ webhookToken: "x".repeat(32) });' +
        'const e = p.parse({ id: "evt_1", event: "PAYMENT_RECEIVED", payment: { id: "pay_1", value: 24.9 } });' +
        "console.log(e.event.amountCents, nextPaymentState(null, e.event.kind).state);";
      writeFileSync(join(dir, "check.ts"), code);
      const run = spawnSync(process.execPath, ["check.ts"], { cwd: dir, encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout.trim(), "2490 PAID");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("dry-run não escreve; item inexistente falha", () => {
    const dir = mkdtempSync(join(tmpdir(), "apparatus-"));
    try {
      assert.equal(kit(["add", "br", "--dry-run"], dir).status, 0);
      assert.equal(existsSync(join(dir, "src")), false);
      const bad = kit(["add", "nada"], dir);
      assert.equal(bad.status, 1);
      assert.match(bad.stderr, /não existe/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
