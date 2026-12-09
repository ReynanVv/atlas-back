# Atlas Exercise Library

Catálogo global persistido em `atlas_exercises` (`owner_id IS NULL`). O seed inicial possui 32 registros originais em pt-BR, com UUIDs determinísticos. A API autenticada `GET /atlas-api/exercises` retorna os registros globais e os particulares do treinador. O seed é idempotente e não sobrescreve conteúdo existente.

## Antes da publicação

- Revisar tecnicamente as descrições com profissional de educação física.
- Associar vídeos individuais verificados, com reprodução autorizada no player oficial.
- Associar ilustrações próprias ou licenciadas para uso comercial, com documentação de origem e atribuição quando necessária.
- Expandir a cobertura do catálogo e validar filtros, seleção e execução no frontend.
- Coordenar o deploy com a mudança de frontend que remove a antiga consulta externa.

Nenhuma imagem ou vídeo foi inventado no seed inicial. O catálogo não depende da API wger.
