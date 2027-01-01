# Feature Specification: Integrações Externas de Delivery (iFood, 99Food e Ponte Assistida)

**Feature Branch**: `feat/025-integracoes-delivery` (Epic #216 / Sub-issue #217)  
**Created**: `2027-01-01`  
**Status**: Proposed (contratos e arquitetura em implementação; conectores ao vivo atrás de feature flag aguardando homologação)  
**Input**: Evoluir o delivery da spec `021-pizzaria-delivery` com contratos puros para importação oficial de cardápios (iFood e 99Food), alternativa assistida por arquivo JSON/CSV, armazenamento seguro isolado por vitrine e ponte de checkout assistida transparente, mantendo custo zero e privacidade rigorosa na publicação pública.

## Relação com outras especificações e ADRs

| Referência | Relação nesta spec |
|---|---|
| **Constituição** (Princípios I–V) | Projeção pública explícita, isolamento entre vitrines, segredos apenas no servidor, custos/condições verificáveis e entregas testáveis. |
| **ADR 0002** | Cada conexão OAuth e token pertence a uma única vitrine; equipe da vitrine A não lê nem opera conexões da vitrine B. |
| **ADR 0005** | Sem scraping, sem filas pagas nem browser headless; operação em Workers Free + Supabase Free. |
| **ADR 0011** | Imagens externas validadas por lista de hosts apenas para referência no rascunho; CSP `img-src 'self'` preservada na vitrine pública. |
| **ADR 0017 / Spec 019** | Reaproveita padrões de schema `private`, cifragem AES-GCM/HKDF com AAD, `oauth_state` de uso único e feature flags desligadas de fábrica. |
| **ADR 0019** | Formaliza `provider` proibido no snapshot público, compatibilidade de `deliveryPlatforms` e omissão de metadados internos em `externalBridge`. |
| **Spec 021** | Preserva `deliveryPlatforms` (strings HTTPS), `sizes`, `halfAndHalf`, `extras` e fluxo de pedidos por WhatsApp. |

---

## User Scenarios & Testing

### User Story 1 — Contratos puros e referência externa no rascunho (`025-US1`) (Priority: P1)

Como pessoa desenvolvedora da Vitrine, quero contratos puros e validadores compartilhados para referências externas de itens (`externalRef`), adaptadores de importação e adaptadores de ponte de checkout, para integrar novos provedores sem acoplar o núcleo nem quebrar o escopo global do Cloudflare Worker.

**Independent Test**: importar `src/integrations/contracts.mjs` no `test/worker-global-scope.test.mjs`, validar `normalizeExternalRef()`, `assertCatalogImportAdapter()`, `assertCheckoutBridgeAdapter()`, `validateCheckoutPlan()` e os 4 exemplos de `CANONICAL_MAPPING_EXAMPLES`.

**Acceptance Scenarios**:

1. **Given** `externalRef` vazio, `null` ou `undefined`, **When** passado para `normalizeExternalRef()`, **Then** retorna `null`.
2. **Given** `externalRef` com `externalItemUrl` em `http://`, com porta, credenciais ou domínio fora do provedor, **When** normalizado, **Then** lança erro com `code: 'INVALID_EXTERNAL_REF'`.
3. **Given** um adaptador de `ifood` ou `food99` declarando `supportsDirectCart: true`, **When** passado para `assertCheckoutBridgeAdapter()`, **Then** lança erro com `code: 'DIRECT_CART_UNSUPPORTED'`.
4. **Given** um item canônico com campos ausentes (sem nome ou preço zerado), **When** mapeado via `mapCanonicalDraftItem()`, **Then** retorna `active: false`, `needsReview: true` e lista de `warnings` em português.

### User Story 2 — Conexão OAuth isolada por vitrine e revogação (`025-US2`) (Priority: P1)

Como proprietária ou administradora de uma vitrine, quero conectar e desconectar minha conta oficial de iFood ou 99Food apenas para aquela vitrine, com garantia de que nenhum token ou dado de conexão vaze para outras vitrines ou para o navegador.

**Acceptance Scenarios**:

1. **Given** uma usuária sem vínculo administrativo na vitrine B, **When** tenta listar, conectar, sincronizar ou desconectar integrações da vitrine B, **Then** o servidor recusa o acesso.
2. **Given** um callback OAuth com `state` expirado, reutilizado, de outra vitrine, de outro usuário ou de outro provedor, **When** enviado ao Worker, **Then** é rejeitado sem gravar credenciais.
3. **Given** a ação de desconectar, **When** executada com permissão válida, **Then** os segredos cifrados são apagados, o status vira `disconnected` e o evento é registrado em `audit_logs`.

### User Story 3 — Importação para o rascunho com revisão humana (`025-US3`) (Priority: P1)

Como proprietária de restaurante ou pizzaria, quero importar meu cardápio do iFood/99Food (por API oficial quando homologada, ou por arquivo JSON/CSV assistido) diretamente para o rascunho da vitrine, vendo avisos claros antes de ativar ou publicar.

**Acceptance Scenarios**:

1. **Given** um catálogo com pizza meio a meio, borda e grupos extras não suportados (`CRUST`, frações `3`/`4`), **When** importado, **Then** a Vitrine preserva tamanhos, `halfAndHalf: true` e borda por tamanho, gera avisos dos campos descartados e não publica automaticamente.
2. **Given** uma URL de imagem de host fora de `allowedImageHostSuffixes`, **When** processada, **Then** é descartada com aviso em `warnings`.
3. **Given** uma sincronização concluída com sucesso ou parcialmente, **When** encerrada, **Then** registra contagens e `error_code` (sem segredos) em `site_integration_sync_logs`.

### User Story 4 — Ponte de checkout assistida na vitrine pública (`025-US4`) (Priority: P2)

Como consumidor final na vitrine pública, quero poder ir diretamente ao aplicativo parceiro escolhido (abrindo o item específico quando suportado, ou a loja), com o resumo do pedido pronto para copiar, e sem falsas promessas de carrinho preenchido automaticamente.

**Acceptance Scenarios**:

1. **Given** provedor com `supportsDirectCart: false` (iFood ou 99Food em `2027-01-01`), **When** gerado o plano de checkout, **Then** o modo é `assisted_handoff` ou `direct_url`, nunca `direct_cart`, e `notice` explica que o pedido é finalizado no app parceiro.
2. **Given** um único item iFood com `itemUrl` válida (`?prato=...`), **When** montado o plano de checkout, **Then** `singleItemDirect` pode ser `true` e `primaryUrl` aponta ao item (com texto copiável).
3. **Given** um item 99Food ou múltiplos itens selecionados, **When** montado o plano de checkout, **Then** `primaryUrl` aponta à loja oficial configurada em `deliveryPlatforms` e `copyText` traz os itens, opções e total formatado.

### User Story 5 — Privacidade e projeção pública (`025-US5`) (Priority: P1)

Como plataforma, queremos garantir que a publicação pública mantenha compatibilidade total com vitrines antigas e jamais exponha identificadores internos de integração, tokens ou a chave proibida `provider`.

**Acceptance Scenarios**:

1. **Given** itens no rascunho contendo `externalRef` completo (`provider`, `merchantId`, `externalCategoryId`, `externalItemId`, `externalItemName`, `externalItemUrl`, `syncedAt`), **When** gerada a projeção pública, **Then** o snapshot público não contém `provider`, `merchantId`, `externalCategoryId` nem `syncedAt`.
2. **Given** `deliveryPlatforms` configurado na vitrine como string (ou objeto com `enabled !== true`), **When** publicado, **Then** continua sendo um objeto plano `{ ifood?: string, food99?: string }` com strings HTTPS retrocompatíveis; quando `enabled === true`, aceita `{ storeUrl, enabled: true, checkoutMode: 'assisted_handoff', preferredForCheckout? }` sem `provider`.
3. **Given** um item com `externalItemId` seguro ou `externalItemUrl` válida no domínio oficial, **When** projetado `externalBridge` público via `projectPublicExternalBridge()`, **Then** expõe apenas `{ [idDaPlataforma]: { itemId?, itemUrl? } }` (sem `provider`, `merchantId`, `externalCategoryId`, `externalItemName` nem `syncedAt`).

---

## Casos de Borda

- `externalRef` parcial contendo apenas `{ provider: 'ifood' }` (sem URL nem ID) é válido no rascunho, mas `projectPublicExternalBridge()` retorna `null`.
- Item com apenas 1 tamanho retornado pelo parceiro: não cabe em `sizes` (que exige 2 a 4); o preço único é promovido ao campo base e gera aviso para revisão.
- Mais de 4 tamanhos ou mais de 6 opções de adicional: excedentes são truncados com `warnings` e `needsReview: true`.
- Reexecução de importação no mesmo item: deve preservar vínculo via `externalRef` sem duplicar itens já vinculados nem sobrescrever publicação ativa sem ação humana.
- Links `ifood://` ou `http://`: rejeitados na validação de `externalItemUrl`.
- Credenciais ausentes ou feature flag desligada (`IFOOD_INTEGRATION_ENABLED !== 'true'` / `FOOD99_INTEGRATION_ENABLED !== 'true'`): UI e APIs retornam indisponibilidade clara e mantêm importação assistida por arquivo disponível.

---

## Requisitos Funcionais

- **FR-001 (Provedores suportados)**: `INTEGRATION_PROVIDERS = ['ifood', 'food99']`; `open_delivery` declarado em `PROVIDER_CAPABILITIES` como ponto de extensão futuro (`supportsCatalogImport: false`, `supportsDirectCart: false`).
- **FR-002 (Modos de checkout)**: `CHECKOUT_MODES = ['assisted_handoff', 'direct_cart']`; planos aceitam `'direct_url' | 'assisted_handoff' | 'direct_cart'`, com bloqueio explícito de `'direct_cart'` quando `supportsDirectCart === false`.
- **FR-003 (Validação de `externalRef`)**: `normalizeExternalRef(raw)` aceita apenas `provider` em `INTEGRATION_PROVIDERS`, valida comprimentos/caracteres de texto, exige ISO 8601 em `syncedAt` e exige `https://` no domínio oficial do provedor (sem credenciais nem porta) em `externalItemUrl`.
- **FR-004 (Contrato `CatalogImportAdapter`)**: exige `provider`, `capabilities`, `startAuth`, `completeAuth`, `fetchCatalog` e `normalizeCatalog` (`refreshAuth` e `revokeAuth` opcionais), retornando `{ provider, merchantId?, fetchedAt, categories: [{ externalCategoryId, name, items }], warnings }`.
- **FR-005 (Contrato `CheckoutBridgeAdapter`)**: exige `provider`, `supportsDirectCart` e `buildCheckoutPlan({ storeConfig, items, totalCents, formatPrice })`, retornando `{ mode, provider, label, primaryUrl, singleItemDirect, items, copyText, notice }`.
- **FR-006 (Mapeamento canônico)**: `mapCanonicalDraftItem()` converte itens canônicos em itens compatíveis com `web/assets/item-options.mjs`, gerando `warnings` e `needsReview` quando há campos ausentes, perda de grupos (`CRUST`), frações além de meio a meio ou truncamentos.
- **FR-007 (Isolamento e cofre)**: tabelas em `private` com RLS e revogação total para `public`, `anon`, `authenticated`; tokens cifrados com AES-GCM 256-bit / HKDF e AAD vinculada a `siteId:provider:externalAccountId`.
- **FR-008 (Travas de homologação)**: adaptadores ao vivo só ficam ativos quando `IFOOD_INTEGRATION_ENABLED=true` ou `FOOD99_INTEGRATION_ENABLED=true`, acompanhados da chave de cifragem e credenciais do provedor.
- **FR-009 (Importação somente em rascunho)**: sincronizações e uploads assistidos nunca publicam a vitrine automaticamente.
- **FR-010 (Projeção pública e compatibilidade)**: `provider` nunca sai no snapshot público; `deliveryPlatforms` permanece mapa de strings HTTPS quando legado ou com `enabled !== true`; `externalBridge` público omite `merchantId`, `externalCategoryId`, `externalItemName` e `syncedAt` (emitindo apenas `{ [idDaPlataforma]: { itemId?, itemUrl? } }`).
- **FR-011 (Métricas agregadas)**: eventos agregados de clique na ponte (`integration_checkout_click`, `integration_checkout_ifood`, `integration_checkout_food99`) seguem o padrão de métricas anônimas da vitrine, sem dados pessoais do consumidor.
- **FR-012 (Escopo global do Worker)**: todos os módulos em `src/integrations/` carregam sem chamar `fetch`, timers, `Math.random`, `crypto.getRandomValues` ou `crypto.randomUUID` no escopo global.

## Requisitos Não Funcionais

- **NFR-001 (Segurança)**: zero segredos, `ciphertext` ou `accessToken`/`refreshToken` em respostas HTTP, snapshots públicos ou mensagens de erro.
- **NFR-002 (Privacidade / LGPD)**: nenhum cookie, senha ou sessão do consumidor final é coletado ou reutilizado.
- **NFR-003 (Custo zero)**: sem filas pagas, browsers headless, proxies ou download server-side de imagens externas (ADR 0005 / ADR 0011).
- **NFR-004 (Verificabilidade)**: cobertura por `node --test`, incluindo escopo global, ordem de migrações, isolamento RLS (PGlite) e auditoria de chaves proibidas no snapshot público.

## Critérios de Sucesso

- **SC-001**: `src/integrations/contracts.mjs` exporta todos os símbolos exigidos e passa em `test/worker-global-scope.test.mjs`.
- **SC-002**: `docs/adr/0019-integracoes-externas-e-privacidade.md`, `spec.md`, `plan.md` e `capabilities-matrix.md` distinguem claramente o que é confirmado, pendente de homologação e alternativa assistida com data `2027-01-01`.
- **SC-003**: Nenhum campo privado (`provider`, `merchantId`, `externalCategoryId`, `syncedAt`, tokens) vaza no snapshot público em testes automatizados.
- **SC-004**: `deliveryPlatforms` continua 100% compatível com o formato de strings da spec `021`.
- **SC-005**: `npm test` permanece verde após integração das sub-issues do Epic #216.

## Fora de Escopo

- Scraping de sites ou aplicativos terceiros.
- Coleta de sessões, senhas ou cookies do consumidor final.
- Recebimento de pedidos ou gestão de entregas diretamente dentro da API do iFood/99Food.
- Implementação do conector `open_delivery` (apenas declarado para extensibilidade).
- Provisionamento de credenciais de produção, homologação nos portais parceiros ou deploy remoto.
