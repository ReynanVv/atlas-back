# Qualidade

## Gate canônico

```bash
npm run verify
```

Executa:

1. invariantes locais;
2. checagem de sintaxe;
3. testes de domínio.

## Invariantes

- novos módulos JS: máximo de 350 linhas;
- `server.js` e `atlas-extra.js` estão temporariamente grandfathered;
- "intensidade" não pode reaparecer no código Atlas novo;
- regras de dias/status do treino possuem testes determinísticos;
- referências ao legado financeiro são proibidas no código executável do Atlas.

## Estratégia de legado

O objetivo inicial é impedir dívida nova e extrair regras de negócio testáveis. A remoção do legado financeiro preserva o banco compartilhado; validar CI e smoke test do serviço antes de considerar a alteração entregue. A modularização dos arquivos grandes continua incremental.
