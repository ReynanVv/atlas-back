# Arquitetura do backend

## Estado atual

O serviço dedicado do Atlas foi separado do repositório ControlFinance. As rotas, inicialização de tabelas e interface financeira duplicadas foram removidas. O banco pode continuar compartilhado; `server.js` e `atlas-extra.js` ainda precisam de modularização por domínio.

## Fronteiras atuais

- `server.js`: bootstrap Express, conexão PostgreSQL e rotas Atlas.
- `atlas-extra.js`: schemas e rotas adicionais do Atlas.
- `src/domain/workouts.js`: regras puras de agenda/status de treino.
- PostgreSQL: tabelas `atlas_*` no banco compartilhado, sem acesso intencional às tabelas financeiras.

## Direção de refatoração

Extrair por domínio, preservando contratos HTTP:

- auth/profiles;
- invitations;
- availability;
- students;
- exercises;
- templates;
- workouts;
- sessions;
- progress;
- messages;
- notifications;
- db.

Queries devem continuar parametrizadas. Regras puras não devem depender de Express ou PostgreSQL.

## Migração

A limpeza do código não executa migração de dados: não remove tabelas `cf_*` nem `atlas_*` e não troca `DATABASE_URL`. O ControlFinance original continua responsável pelo próprio schema. Separar credenciais e permissões do banco é uma melhoria de segurança futura; prefixos não garantem isolamento. A raiz do serviço retorna identificação JSON; rotas desconhecidas retornam 404. O health check oficial permanece `/atlas-api/health`.
