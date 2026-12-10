# @patitow/apparatus

CLI mínima (sem dependências) que copia o código-fonte dos pacotes para o seu projeto.

```sh
npx @patitow/apparatus list
npx @patitow/apparatus add br [--dir src/lib] [--keep-ext] [--force] [--dry-run]
```

Dentro do repositório: `node packages/apparatus/bin/apparatus.mjs`.
O `registry.json` da raiz lista os itens; `pnpm run build` empacota o registry dentro da CLI.
