# Atlas Backend

## Produto e stack

- Produto e regras: `PRODUCT.md`.
- Arquitetura: `docs/architecture.md`.
- Node.js 20+ + Express + PostgreSQL.
- Serviço oficial: `atlas-api` no Render.

## Comandos

- Instalar: `npm install`
- Dev: `npm run dev`
- Testes: `npm test`
- Sintaxe: `npm run check`
- Quality: `npm run quality`
- Verificação: `npm run verify`

## Acordos

- Preserve ownership e vínculo treinador-aluno em todas as rotas.
- SQL deve continuar parametrizado.
- "Intensidade" foi removida do produto.
- Não execute reset destrutivo em produção.
- Novos módulos JS devem ficar abaixo de 350 linhas; `server.js` e `atlas-extra.js` são legado temporário.
- Regras puras de domínio devem preferir `src/domain/` e testes determinísticos.
- Refatore por responsabilidade e mantenha contratos HTTP existentes.
- Não reintroduza rotas ou SQL financeiro; preserve tabelas e dados do ControlFinance no banco compartilhado.
- Rode `npm run verify` em mudanças relevantes.

## Segurança de produção

- Rotas de demonstração devem permanecer desativadas no Render e nunca podem expor credenciais, emitir sessões sem autenticação ou executar resets destrutivos em produção.
- Toda API pública deve ter rate limiting proporcional; autenticação precisa de proteção contra força bruta.
- Segredos de sessão não podem ter fallback conhecido em produção e nunca devem ser registrados em logs ou versionados.
- Ao remover/alterar controles de segurança, preserve CORS restrito, headers de segurança, ownership/role checks e SQL parametrizado.


## Codex e agentes

- Use a skill `atlas-implementation` para mudanças de backend.
- Use `atlas-security-review` para qualquer mudança em autenticação, autorização, rotas, uploads, banco, dependências ou configuração de produção.
- Use `atlas-post-deploy` para validar o commit exato publicado no Render.
- Codex pode preparar código, testes, revisão e PR, mas não deve fazer merge, alterar secrets, executar reset, rollback ou mutação destrutiva em produção sem aprovação humana explícita.
- Revisões de segurança devem tratar rota pública nova, remoção de auth/role/ownership e operação destrutiva como risco alto até prova em contrário.
