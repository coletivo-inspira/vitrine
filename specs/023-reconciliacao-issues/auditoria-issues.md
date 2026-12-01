# Auditoria das issues abertas (2026-12-01)

Especificação: [spec.md](spec.md). Rascunhos de issues novas: [novas-issues.md](novas-issues.md).

## Ambiente e comandos

| Comando | Resultado |
| --- | --- |
| `npm ci` (Node 24.23.0) | ok. Com o Node 22 padrão do ambiente de agentes, `npm ci` recusa o projeto (`engines.node` exige `>=24.12.0 <25`) e `npm test` falha por falta de `@electric-sql/pglite`; não é regressão |
| `npm test` | 742 testes, 742 passaram, 0 falhas (inclui o teste novo da #39) |
| `npm run build` | ok; `/loja1` e `/forno-de-minas` publicadas em `dist/` |
| `npx --yes wrangler@4.158.0 deploy --dry-run` | ok; 218 arquivos de `dist/`; Worker com 855,23 KiB (201,02 KiB em gzip). Sem deploy remoto |

## Resumo

| Issue | Spec e fase | Decisão |
| --- | --- | --- |
| [#34](https://github.com/coletivo-inspira/vitrine/issues/34) | 008, PR (a) backend, T006 a T010 | Fechar |
| [#35](https://github.com/coletivo-inspira/vitrine/issues/35) | 008, PR (b) shell e assistente, T011 a T015 | Fechar |
| [#36](https://github.com/coletivo-inspira/vitrine/issues/36) | 008, PR (c) editor, CSV e fluxo em etapas, T016 a T021 | Fechar |
| [#37](https://github.com/coletivo-inspira/vitrine/issues/37) | 008, PR (e) métricas e Insights, T022 a T026 | Fechar |
| [#38](https://github.com/coletivo-inspira/vitrine/issues/38) | 008, PR (d) QA, T027 e T028 | Fechar (T028 concluída neste PR) |
| [#39](https://github.com/coletivo-inspira/vitrine/issues/39) | 009, US1 multi-inquilino e RBAC, T005 a T009 | Fechar (teste de papéis acrescentado neste PR) |
| [#40](https://github.com/coletivo-inspira/vitrine/issues/40) | 009, US2 prévia HMAC e rollback, T010 a T014 | Fechar |
| [#41](https://github.com/coletivo-inspira/vitrine/issues/41) | 009, US3 administração e CMS institucional, T015 a T018 | Fechar |
| [#42](https://github.com/coletivo-inspira/vitrine/issues/42) | 009, US4 modelos e herança, T019 a T023 | Fechar |
| [#43](https://github.com/coletivo-inspira/vitrine/issues/43) | 009, US5 ativos WebP e sandbox, T024 a T028 | Fechar |
| [#44](https://github.com/coletivo-inspira/vitrine/issues/44) | 009, US6 domínios e cache, T029 a T034 | Fechar (orçamento antigo do Worker vira issue nova) |
| [#124](https://github.com/coletivo-inspira/vitrine/issues/124) | Estudo de mercado, piloto Guavira Fotos | Manter aberta: `BLK-GUAVIRA-01` |

Os números de migração citados nas issues (`202611120004` a `202611120006`) mudaram na entrega: a ordem final é `202611120004_fix_upsert_column_grants`, `202611120005_multi_tenant_rbac_audit`, `202611120006_cms_pages_sections_releases` e `202611120007_assets_sandbox_domains`, como registram as `tasks.md`.

## Detalhe por issue

### #34 — Backend: perfis, interesses, pedidos de customização e catálogo por componentes

| Critério | Evidência | Teste |
| --- | --- | --- |
| Isolamento RLS entre contas no PGlite | `supabase/migrations/202611120002_portal_profiles.sql` (`profiles`, `profile_interests`, `customization_requests`, bucket `catalog-images`) | `test/portal-redesign-backend.test.mjs`, subtestes 1 a 3 (18/18) |
| Retrocompatibilidade de `pizzeria-v1` sem perda | `migrateLegacyDraftContent` em `src/portal-validation.mjs` | mesma suíte, subtestes 3 e 5; `test/storefront-staged-flow.test.mjs` |
| Rotas `GET/PUT /api/profile`, `GET/POST /api/customization-requests`, `POST /api/sites` estendido | `workers/api.mjs` | mesma suíte, subteste 4 |
| `npm test` verde | — | 742/742 |

### #35 — App shell, painel inicial, perfil, assistente e 404

| Critério | Evidência | Teste |
| --- | --- | --- |
| Sem logo duplicada no claro e no escuro (AUD-001) | `web/portal/portal.css`, seletores `.brand .brand-logo-light` e `.brand .brand-logo-dark` | `test/portal-redesign-qa.test.mjs` |
| Liquid Glass só no `/portal/`; `/` e `404.html` sólidos | `backdrop-filter` em `web/styles.css` só no `.site-header` | `test/portal-redesign-qa.test.mjs`, subteste 2 |
| 404 com `theme.js` e marca oficial (AUD-008) | `web/404.html` | `test/portal-redesign-qa.test.mjs`, `test/marketing-build.test.mjs` |
| `test/portal-shell-wizard.test.mjs` aprovado | — | 8/8. A área de atuação saiu do assistente e foi para Configurações > Atendimento (spec 020); o teste cobre o comportamento atual |

### #36 — Editor por componentes, planilha CSV, fotos WebP e fluxo em etapas

| Critério | Evidência | Teste |
| --- | --- | --- |
| Modelos CSV em UTF-8 com BOM | `web/portal/modelo-produtos.csv` e `modelo-servicos.csv` começam com `EF BB BF` | `test/portal-redesign-qa.test.mjs`, subteste 3 |
| Importação e exportação CSV no navegador, com adicionar ou substituir | `web/portal/csv-catalog.js` | `test/csv-catalog.test.mjs` (7/7) |
| Limites de itens e tamanho | O limite de itens ativos virou limite por plano (`plans.max_active_items`, até 100, em `20261115000100_plans_subscriptions.sql`) e por vitrine (spec 022); o teto de 256 KiB continua nos `check` de `drafts` e `publications` | `test/database/plans-subscriptions.test.mjs`, `test/database/platform-hierarchy.test.mjs` |
| Prévia e vitrine pública com o mesmo renderizador em etapas | `web/assets/storefront-renderer.mjs` (reexportado por `src/storefront-renderer.mjs`) | `test/storefront-staged-flow.test.mjs` (4/4) |

### #37 — Métricas agregadas sem dados pessoais e Insights

| Critério | Evidência | Teste |
| --- | --- | --- |
| Nenhum dado pessoal, IP ou cookie em `site_metrics_daily` | `supabase/migrations/202611120003_site_metrics_daily.sql`; `POST /api/events` sem IP nem cookie | `test/site-metrics-insights.test.mjs`, subtestes 1 e 2 (4/4) |
| Isolamento entre vitrines em `GET /api/sites/:id/insights` | RLS restrita a membros e checagem no Worker | mesma suíte, subteste 2 |
| Coletor com `sendBeacon` e aviso de privacidade | `web/vitrine/` | mesma suíte, subteste 3 |

### #38 — QA visual, acessibilidade, testes integrados e dry-run

| Critério | Evidência | Teste |
| --- | --- | --- |
| T027: contratos de CSS, modelos CSV e integridade do build | `test/portal-redesign-qa.test.mjs` | 6/6 |
| T028: `build`, `test`, dry-run e status em `docs/portal-redesign-audit.md` | Comandos acima. **Lacuna corrigida neste PR:** a seção "5. Status de verificação" foi acrescentada a `docs/portal-redesign-audit.md`, com AUD-001 a AUD-010 | — |
| Resíduos baixos | AUD-007 (rótulos do editor sem teste) e AUD-010 (regra antiga `.brand img` em `web/styles.css`) | viraram rascunhos em `novas-issues.md` |

### #39 — Multi-inquilino, RBAC por vitrine, operadores e auditoria

| Critério | Evidência | Teste |
| --- | --- | --- |
| Viewer consulta, mas não altera rascunho nem publica | Políticas `drafts_update` (owner, admin, editor) e `publications_owner_update` (owner, admin) em `202611120005_multi_tenant_rbac_audit.sql` | **Teste novo neste PR:** "Viewer só consulta; editor altera o rascunho, mas não publica nem cadastra domínio" em `test/portal-redesign-backend.test.mjs` |
| Editor edita rascunho, mas não altera membros nem domínio | `set_showcase_member` recusa editor; `custom_domains_mutate` só owner e admin (`202611120007_assets_sandbox_domains.sql`) | teste "RBAC por vitrine protege a equipe…" e o teste novo |
| Só `platform_admin` acessa `/api/admin/*` | `private.is_platform_admin()` e guarda no Worker | `test/cms-preview-rollback.test.mjs` ("Rotas globais bloqueiam contas comuns…"), `test/admin-hierarchy-routes.test.mjs` |
| Toda mutação crítica gera registro imutável em `audit_logs` | gatilho `private.audit_membership_change()`; `delete` em `audit_logs` recusado | teste "RBAC por vitrine protege a equipe…" |
| Suíte `test/multi-tenant-rbac-audit.test.mjs` | Não existe com esse nome; a T005 registra a cobertura em `test/portal-redesign-backend.test.mjs` e `test/cms-preview-rollback.test.mjs`. Não foi criada uma suíte duplicada | — |

### #40 — Edição sem deploy, alternância rápida, prévia HMAC e rollback

| Critério | Evidência | Teste |
| --- | --- | --- |
| Token HMAC de prévia | `src/preview-token.mjs` | `test/cms-preview-rollback.test.mjs` (4/4) |
| `quick-toggle`, `preview-token`, `/__preview/:siteId` com `no-store` e `noindex`, `releases`, `rollback` | `workers/api.mjs` | mesma suíte |
| Retenção das 5 últimas versões | `202611120006_cms_pages_sections_releases.sql` | `test/portal-redesign-backend.test.mjs` ("Banco preserva as cinco versões recentes…") |

### #41 — Administração da plataforma e CMS institucional

| Critério | Evidência | Teste |
| --- | --- | --- |
| `platform_cms` com RLS de `platform_admin` | `202611120006_cms_pages_sections_releases.sql` | `test/portal-redesign-backend.test.mjs` ("CMS publica uma revisão consistente…") |
| Projeção pública sem vazamento | `src/platform-cms.mjs` com `assertNoPrivateLeakage()` | mesma suíte; `test/cms-preview-rollback.test.mjs` ("CMS serve a versão pública do cache…") |
| Rotas `/api/admin/*` e `GET /api/public/platform-cms` | `workers/api.mjs` | `test/cms-preview-rollback.test.mjs` |
| Visão Administração e consumo com fallback estático | `web/portal/platform-cms.js`; `loadPlatformCms()` em `web/app.js` mantém o HTML estático se a rota falhar | `test/admin-platform-ui.test.mjs` (visão restrita); o fallback é verificado só por leitura do código |

### #42 — Modelos reutilizáveis, herança em cascata e páginas, seções e menus

| Critério | Evidência | Teste |
| --- | --- | --- |
| Herança em cascata e troca de modelo sem perda | `resolveShowcaseManifest` em `src/showcase-structure.mjs` | `test/template-inheritance-modules.test.mjs` (5/5) |
| Tabelas `templates`, `modules`, `pages`, `sections`, `navigation_menus` | `202611120006_cms_pages_sections_releases.sql` | mesma suíte |
| `PUT /api/sites/:siteId/structure` e renderização ordenada | `workers/api.mjs`, `src/publication-engine.mjs`, `web/vitrine/` | mesma suíte |
| Editor de identidade, menus e seções | `web/portal/showcase-structure.js` | mesma suíte |

### #43 — Ativos WebP e sandbox em origem opaca

| Critério | Evidência | Teste |
| --- | --- | --- |
| Limite WebP de 200 KiB e MIME | `src/storage-adapter.mjs`; rotas `/api/sites/:siteId/assets` | `test/assets-opaque-sandbox.test.mjs` (3/3) |
| `iframe sandbox="allow-scripts"` sem `allow-same-origin` | `src/publication-engine.mjs` | mesma suíte |
| Entrega isolada em `/embed/:widgetId` com CSP e hash conferido | `workers/api.mjs` | mesma suíte |

### #44 — Domínios personalizados, DNS e SSL, trava de 95 domínios e cache SWR

| Critério | Evidência | Teste |
| --- | --- | --- |
| Validação de hostname, TXT e CNAME | `src/custom-domains.mjs` | `test/custom-domains-edge-cache.test.mjs` (4/4) |
| Trava de 95 domínios no banco e na API | `private.enforce_free_custom_domain_quota()` em `202611120007_assets_sandbox_domains.sql` | mesma suíte; `test/portal-redesign-backend.test.mjs` ("Banco emite o desafio DNS e reserva até 95 domínios…") |
| Roteamento por `Host` com SWR e Cron diário | `workers/api.mjs` (`scheduled`), `crons` em `wrangler.jsonc` | `test/custom-domains-edge-cache.test.mjs` |
| T034: test, build e dry-run | Comandos acima | — |
| Orçamento do Worker "< 100 KiB comprimido" (só no texto da T034) | O Worker tem hoje 201,02 KiB em gzip, depois das specs 010 a 022; nenhum teste ou documento verifica esse limite, e o limite do Workers Free é 3 MiB comprimido | **Lacuna:** rascunho em `novas-issues.md`; não bloqueia o fechamento porque o critério de aceite da issue (testes, build e dry-run) foi cumprido |

### #124 — Vitrine piloto Guavira Fotos (manter aberta)

| Item | Situação |
| --- | --- |
| Bloqueio | `BLK-GUAVIRA-01`: autorização escrita da Guavira, passo humano |
| Pronto | Roteiro e checklist em `docs/aquisicao/guavira-piloto.md`; rascunho fictício `content/vitrines/rascunho-guavira-fotos.json` (fora do build); `test/guavira-piloto.test.mjs` (3/3) |
| Dependências desejáveis | #117 e #118 já fechadas |
| Próximo passo | Quando a autorização chegar, seguir a seção 3 do roteiro; rascunho de acompanhamento em `novas-issues.md` |
