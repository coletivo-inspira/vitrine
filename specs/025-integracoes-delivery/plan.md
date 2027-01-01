# Implementation Plan: Integrações Externas de Delivery

**Branch**: `feat/025-integracoes-delivery` (Epic #216) | **Date**: `2027-01-01` | **Spec**: [spec.md](spec.md)  
**Matriz de Capacidades**: [capabilities-matrix.md](capabilities-matrix.md) | **ADR**: [0019-integracoes-externas-e-privacidade.md](../../docs/adr/0019-integracoes-externas-e-privacidade.md)

## Summary

Entregar uma camada extensível de integrações externas de delivery (iFood e 99Food agora; Open Delivery e PDVs futuros via adaptadores) respeitando custo zero, isolamento estrito por vitrine, importação somente para rascunho e transparência total na ponte de checkout com o consumidor (`assisted_handoff` / `direct_url`, sem uso de sessões de terceiros). O `provider` jamais sai no snapshot público, `deliveryPlatforms` permanece retrocompatível com strings HTTPS e `externalBridge` público omite `merchantId`, `externalCategoryId` e `syncedAt`.

```mermaid
flowchart LR
  subgraph Painel["Painel autenticado (por vitrine)"]
    UI["Configurações > Delivery / Integrações"]
    ImportUI["Revisão de rascunho + avisos"]
  end

  subgraph Worker["Cloudflare Worker (src/integrations/)"]
    Contracts["contracts.mjs (puro)"]
    Routes["routes.mjs (OAuth / sync)"]
    Crypto["crypto.mjs (AES-GCM + AAD)"]
    Registry["registry.mjs (flags)"]
    Store["store.mjs (RPC / memória)"]
    Adapters["Adaptadores: iFood, 99Food, assistido"]
    Bridge["Ponte de checkout (assisted_handoff)"]
  end

  subgraph Banco["Supabase Postgres (schema private)"]
    IntTbl["site_integrations"]
    CredTbl["site_integration_credentials"]
    StateTbl["site_integration_oauth_states"]
    LogTbl["site_integration_sync_logs"]
  end

  subgraph Publico["Vitrine pública"]
    Snap["Snapshot explícito (sem provider / sem IDs internos)"]
  end

  UI --> Routes
  Routes --> Crypto
  Routes --> Registry
  Routes --> Store
  Routes --> Adapters
  Adapters --> Contracts
  Store --> IntTbl
  Store --> CredTbl
  Store --> StateTbl
  Store --> LogTbl
  Adapters --> ImportUI
  ImportUI --> Snap
  Snap --> Bridge
```

## Technical Context

- **Linguagem / Runtime**: JavaScript ES2022 (`.mjs`), zero dependências npm novas; SQL Postgres 15 (Supabase).
- **APIs de Plataforma**: Web Crypto API (HKDF SHA-256 + AES-GCM 256-bit), `fetch` apenas dentro de funções de adaptador/rotas (nunca no escopo global).
- **Persistência**: schema `private` em migração append-only `supabase/migrations/20270101001000_site_integrations.sql` (após `20261128001000_platform_hierarchy_licenses.sql`).
- **Hospedagem e Limites**: Cloudflare Workers Free (sem erro 10021 no escopo global, sem fila paga, sem processamento de imagens no servidor) e Supabase Free.
- **Testes**: `node --test`, PGlite para migrações/RLS/grants, `test/worker-global-scope.test.mjs`, `test/migration-order.test.mjs`, adaptadores simulados (zero chamadas reais a iFood/99Food).

## Constitution Check

| Princípio / Restrição | Situação | Como é garantido |
|---|---|---|
| **I. Administração privada e publicação pública** | Passa | Projeção explícita em `projectPublicExternalBridge()`; `provider` bloqueado em `FORBIDDEN_PUBLIC_KEYS`; `externalBridge` omite `merchantId`, `externalCategoryId` e `syncedAt`; `deliveryPlatforms` permanece string. |
| **II. Isolamento entre vitrines** | Passa | Tabelas no schema `private` sem grants a `anon`/`authenticated`; RPCs validam acesso à vitrine; `oauth_state` atômico e vinculado a `siteId` + `userId` + `provider`. |
| **III. Credenciais apenas no servidor** | Passa | Segredos cifrados com AES-GCM + AAD (`siteId:provider:externalAccountId`); nunca trafegam para o cliente nem aparecem em logs/erros; flags desligadas por padrão. |
| **IV. Custo e condições verificáveis** | Passa | Zero scraping, zero filas pagas, zero download de fotos no Worker; limitações, pendências de homologação e fontes registradas em `capabilities-matrix.md` (`2027-01-01`). |
| **V. Entregas verificáveis** | Passa | Cenários `025-US1` a `025-US5` com validação de contratos, testes de isolamento/vazamento e exemplos executáveis em `CANONICAL_MAPPING_EXAMPLES`. |
| **Delivery Constraints (Workers Free / ADR 0005 / ADR 0011)** | Passa | Módulo puro sem efeitos colaterais globais; CSP `img-src 'self'` preservada; importação assistida por arquivo disponível antes da homologação. |

## Divisão de Estrutura e Frentes (Epic #216)

```text
docs/adr/
└── 0019-integracoes-externas-e-privacidade.md   # Sub-issue #217 (arquiteto-contratos)

specs/025-integracoes-delivery/
├── spec.md                                      # Sub-issue #217 (arquiteto-contratos)
├── plan.md                                      # Sub-issue #217 (arquiteto-contratos)
└── capabilities-matrix.md                       # Sub-issue #217 (arquiteto-contratos)

supabase/migrations/
└── 20270101001000_site_integrations.sql         # Sub-issue #218 (seguranca-e-oauth)

src/integrations/
├── contracts.mjs                                # Sub-issue #217 (arquiteto-contratos)
├── crypto.mjs                                   # Sub-issue #218 (seguranca-e-oauth)
├── store.mjs                                    # Sub-issue #218 (seguranca-e-oauth)
├── registry.mjs                                 # Sub-issue #218 (seguranca-e-oauth)
├── routes.mjs                                   # Sub-issue #218 (seguranca-e-oauth)
├── adapters/ (ifood, food99, arquivo assistido) # Frente conectores-parceiros
└── checkout-bridge / helpers de ponte           # Frente ponte-checkout
```

## Fases e Estratégia de Execução

1. **Fase 1 — Contratos e Arquitetura (`#217`)**:
   - Confirmar numeração livre (`ADR 0019`, `specs/025-integracoes-delivery/`).
   - Implementar `src/integrations/contracts.mjs` (puro, sem efeitos colaterais globais).
   - Publicar ADR 0019, `spec.md`, `plan.md` e `capabilities-matrix.md`.
2. **Fase 2 — Segurança, Persistência e OAuth (`#218`)**:
   - Migração SQL/RLS no schema `private`, RPCs `security definer` e 3 novas métricas agregadas.
   - `crypto.mjs`, `registry.mjs`, `store.mjs` (memória + REST) e `routes.mjs`.
3. **Fase 3 — Conectores e Importação Assistida**:
   - Implementar adaptadores `ifood` (`distributed_user_code`, Catalog API v2) e `food99` (`shop_binding_oauth`), ambos validados por `assertCatalogImportAdapter` e `validateNormalizedCatalog`, mais importação assistida (JSON/CSV) para operação imediata antes da homologação.
   - Aplicar `mapCanonicalDraftItem()` para preservar opções da spec 021 e gerar avisos em campos ausentes/não suportados.
4. **Fase 4 — Ponte de Checkout Assistida**:
   - Implementar adaptadores de checkout (`assertCheckoutBridgeAdapter`), respeitando `supportsDirectCart: false` -> fallback `assisted_handoff` / `direct_url`, com `?prato={dishId}` apenas para iFood quando houver URL oficial válida, e texto copiável formatado.
5. **Fase 5 — Integração no Núcleo e Projeção Pública**:
   - Registrar rotas no Worker, validação de `externalRef` no rascunho (`portal-validation.mjs`) e projeção explícita sem `provider` nem metadados privados em `publication-engine.mjs` (mantendo `deliveryPlatforms` como strings).
6. **Fase 6 — Verificação e Homologação**:
   - Rodar `npm test` (incluindo `worker-global-scope`, `migration-order`, PGlite, isolamento entre vitrines, replay de `oauth_state`, projeção pública sem chaves proibidas e fallback de checkout).
   - Homologar apps reais nos portais iFood Developer e 99Food Open Platform antes de habilitar `IFOOD_INTEGRATION_ENABLED` e `FOOD99_INTEGRATION_ENABLED` em produção.

## Estratégia de Homologação e Rollback

- **Padrão seguro (desligado)**: enquanto `IFOOD_INTEGRATION_ENABLED` e `FOOD99_INTEGRATION_ENABLED` não forem `'true'` (ou faltar `INTEGRATIONS_ENCRYPTION_KEY`), `isProviderLiveEnabled()` retorna `false`.
- **Reversão imediata**: desligar a flag bloqueia novas conexões/sincronizações ao vivo sem afetar a vitrine publicada, pois `deliveryPlatforms` e o snapshot público são estáticos e independentes da API do parceiro.
- **Revogação**: o lojista pode desconectar a qualquer momento no painel, apagando credenciais cifradas e mantendo os itens já revisados no rascunho.
