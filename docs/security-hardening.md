# Segurança — revisão de dezembro de 2026

## Controles implementados
- IDs de exercícios e templates são validados por catálogo/proprietário, inclusive em templates, treinos e cópias.
- Cópia verifica vínculo ativo antes de consultar disponibilidade. O vínculo é bloqueado em transação.
- Edição e início usam bloqueio na mesma linha de treino. Séries e conclusão usam bloqueio na sessão; a conclusão conta somente séries válidas por exercício.
- Convites são consumidos em transação com bloqueio e atualização condicional, inclusive login Google. Aceite não pode alterar o perfil antes de confirmar o convite.
- Vídeos novos aceitam MP4/MOV/WebM/Ogg com assinatura compatível e limite de 8 MiB por arquivo, com cota de 100 MiB por professor (sem apagar arquivos existentes). Assinatura é uma verificação inicial, não uma validação completa do contêiner nem antivírus.
- Rate limiting ocorre antes do parser de corpo; mapas têm limites de memória e limpeza periódica. A proteção ainda é por instância.
- TLS externo Render verifica certificado e hostname; URL interna Render permanece compatível. Para outras conexões use DATABASE_SSL_MODE=verify-full e, se necessário, DATABASE_SSL_CA. Nunca registre a URL.
- Testes de regressão e teste de concorrência em PostgreSQL descartável no CI.

## Operações pendentes (exigem aprovação e validação do ambiente)
- Implantar Redis/Render Key Value para rate limiting compartilhado entre instâncias; preservar bloqueios, janelas, TTL e política de falha fechada. Não mudar configurações de produção automaticamente.
- Manter URL interna quando o banco e a API estiverem na mesma região. Validar TLS e a allowlist externa antes da publicação.
- Criar papel de migração separado do papel de execução; revisar grants mínimos em staging (DDL hoje roda na inicialização). Não revogar permissões do usuário atual sem antes separar migrações e verificar startup.
- Projetar RLS por sessão/usuário, com contexto transacional e testes de pool. RLS não deve ser habilitado indiscriminadamente sem migrar todas as consultas e validar funções de background.
- Isolar legado ControlFinance em mudança própria com cobertura e migração explícita, sem apagar tabelas.
- Ativar proteção de main e CI obrigatório no GitHub, revisando o fluxo de deploy.
- Definir política de visualização do histórico do aluno por ex-professores. Histórico permanece preservado; novas operações de vínculo e métricas de professor continuam restritas a vínculos ativos. Não houve alteração dessa política.
- Avaliar armazenamento externo para mídias, análise de arquivos e quotas ajustáveis. Nenhuma mídia antiga foi apagada.
