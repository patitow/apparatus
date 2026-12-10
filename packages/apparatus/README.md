# @patitow/apparatus

CLI mínima (sem dependências) que copia o código-fonte dos pacotes para o seu projeto.

```sh
npx @patitow/apparatus list
npx @patitow/apparatus add br [--dir src/lib] [--keep-ext] [--force] [--dry-run]
```

Dentro do repositório: `node packages/apparatus/bin/apparatus.mjs`.
O `registry.json` da raiz lista os itens; `pnpm run build` empacota o registry dentro da CLI.

`add` resolve as dependências entre itens: `add payments-asaas` copia também `br` e `payments` e troca
os imports `@patitow/<item>` por caminhos relativos (`../br/money`), então o código copiado não
depende de nenhum pacote. Itens marcados como somente servidor (`payments`, `payments-asaas`)
imprimem um aviso: nunca os importe em código de cliente.
