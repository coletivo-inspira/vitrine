# Runbook de homologação e operação — Conectores de Delivery (iFood e 99Food)

Data de criação: `2027-01-01`.
Escopo: Epic #216 (Sub-issues #217 a #222), especificação [`specs/025-integracoes-delivery/`](../../specs/025-integracoes-delivery/spec.md) e decisão [`ADR 0019`](../adr/0019-integracoes-externas-e-privacidade.md) (proposta).

> **Estado real:** este documento cobre o procedimento operacional e os requisitos externos necessários antes de habilitar qualquer integração em ambiente real. Nenhuma credencial de produção está cadastrada no repositório e nenhum conector oficial foi ativado remotamente até que todos os itens de homologação tenham evidência registrada (link, data e responsável).

## 1. Visão geral dos conectores e travas de ambiente

A arquitetura mantém duas trilhas independentes:

| Trilha | Como funciona | Dependência externa | Estado atual |
| --- | --- | --- | --- |
| **Importação assistida (JSON / CSV / planilha)** | O lojista cola ou envia arquivo, corrige erros inline, revisa o diff e aplica ao rascunho (sem publicação automática). | Nenhuma (sem OAuth) | Disponível localmente |
| **Conector oficial iFood (Catalog API v2.0)** | App Distribuído com fluxo `userCode` + `token` + `refresh_token`, leitura de catálogo e geração de atalho `?prato={dishId}`. | Cadastro CNPJ, aprovação de App Distribuído e segredos no cofre | Pendente de homologação |
| **Conector oficial 99Food (Open Platform)** | Vínculo via `app_shop_id` + OAuth/token, normalização para o contrato canônico e handoff assistido. | Credenciamento em `developer-food.99app.com` e segredos no cofre | Pendente de homologação |

Travas obrigatórias antes de liberar tráfego real (`isProviderLiveEnabled` em `src/integrations/registry.mjs`):

- `IFOOD_INTEGRATION_ENABLED` deve ser `'true'` (qualquer outro valor ou ausência mantém o conector iFood desligado).
- `FOOD99_INTEGRATION_ENABLED` deve ser `'true'` (qualquer outro valor ou ausência mantém o conector 99Food desligado).
- `INTEGRATIONS_ENCRYPTION_KEY` deve estar configurada no cofre de segredos do ambiente (Worker).
- Credenciais do app parceiro (`clientId` / `clientSecret` correspondentes ao ambiente) devem existir apenas como segredos do servidor — nunca no frontend, nunca no snapshot público e nunca no repositório.

## 2. Credenciamento e homologação iFood (App Distribuído)

### 2.1 Pré-requisitos cadastrais

- [ ] **CNPJ ativo do Coletivo Inspira** (ou entidade operadora legal) compatível com a categoria de tecnologia/software para restaurantes.
- [ ] Conta corporativa no **iFood Developer Portal** com responsável técnico e e-mail institucional monitorado.
- [ ] Política de privacidade e termos de uso públicos atualizados descrevendo: acesso somente leitura ao catálogo do lojista, ausência de armazenamento de dados de consumidores finais e direito de desconexão imediata.
- [ ] Ambiente de staging acessível em HTTPS com domínio sob controle do coletivo (sem usar segredos de produção).

### 2.2 Registro e aprovação de App Distribuído

1. [ ] Criar aplicativo no iFood Developer Portal na modalidade **App Distribuído** (não usar credenciais centralizadas para lojas de terceiros).
2. [ ] Selecionar apenas os escopos estritamente necessários:
   - Autenticação distribuída (`userCode` / `token` / `refresh_token`);
   - Leitura de catálogo (`Catalog API v2.0`: catálogos, categorias e itens).
   - **Não** solicitar escopos de pedidos, cancelamento, dados pessoais de consumidores ou edição de cardápio nesta fase.
3. [ ] Configurar e validar em sandbox/homologação:
   - `POST /authentication/v1.0/oauth/userCode` retornando `userCode`, `authorizationCodeVerifier`, `verificationUrl` e `verificationUrlComplete`;
   - `POST /authentication/v1.0/oauth/token` (`grantType=authorization_code` e `grantType=refresh_token`);
   - `GET /catalog/v2.0/merchants/{merchantId}/catalogs`, `/categories` e `/items`.
4. [ ] Executar bateria de testes com loja de teste autorizada cobrindo:
   - Item simples, pizza com tamanhos, meio a meio, extras/adicionais e item pausado;
   - Reimportação idempotente sem duplicação;
   - Campos protegidos (`externalProtectedFields`) exigindo confirmação explícita no diff;
   - Tratamento seguro de HTTP `401`, `403`, `429` e `5xx` sem expor tokens ou payloads brutos;
   - Download e conversão segura de imagens externas para WebP `<= 200 KB` em armazenamento próprio (`img-src 'self'`).
5. [ ] Submeter o App Distribuído para **homologação e aprovação** no portal do iFood com vídeo/evidências do fluxo de consentimento do lojista, desconexão e uso somente leitura.
6. [ ] Após aprovação, registrar credenciais de produção exclusivamente no cofre do Cloudflare Worker e somente então alternar `IFOOD_INTEGRATION_ENABLED=true`.

## 3. Credenciamento e homologação 99Food (Open Platform)

### 3.1 Pré-requisitos cadastrais

- [ ] Cadastro da empresa operadora no portal **`developer-food.99app.com`**.
- [ ] Identificação da loja piloto e obtenção do **`app_shop_id`** correspondente (autorizado pelo lojista titular).
- [ ] Definição do ambiente de homologação (sandbox) separado da produção.

### 3.2 Vínculo e validação técnica

1. [ ] Solicitar acesso à **99Food Open Platform** com escopo mínimo de leitura de loja/cardápio.
2. [ ] Validar o fluxo de vínculo por `app_shop_id` e emissão/renovação de tokens OAuth.
3. [ ] Conferir se os campos de categoria, item, preço em centavos, tamanhos, extras, pizza meio a meio, status ativo/pausado e imagem são normalizados corretamente para o contrato canônico (`CatalogImportAdapter` em `src/integrations/contracts.mjs`).
4. [ ] Confirmar que `externalRef.provider = 'food99'` e `externalRef.merchantId = app_shop_id` nunca vazam para o snapshot público (`assertNoPrivateLeakage` bloqueia `provider`, `merchantId`, `externalCategoryId`, `syncedAt` e credenciais).
5. [ ] Confirmar que a ponte de checkout permanece em `assisted_handoff` com URL HTTPS em `99app.com` (sem tentativa de preenchimento de carrinho via sessão do consumidor).
6. [ ] Validar recusa de ativação em produção enquanto `FOOD99_INTEGRATION_ENABLED !== 'true'`.
7. [ ] Após aprovação formal da 99Food, registrar credenciais no cofre do servidor e somente então ligar `FOOD99_INTEGRATION_ENABLED=true`.

## 4. Termos de uso, conformidade e operação gratuita (ADRs 0005 e 0011)

### 4.1 Regras de uso e privacidade

- **Sem scraping e sem sessão do consumidor:** é proibido automatizar navegadores, raspar páginas HTML públicas do iFood/99Food ou reutilizar cookies/tokens de compradores finais.
- **Somente leitura no catálogo:** as integrações jamais alteram preços, disponibilidade ou pedidos no app parceiro.
- **Rascunho primeiro:** nenhuma sincronização (oficial ou assistida) publica automaticamente a vitrine. O lojista sempre revisa e clica em **Publicar**.
- **Zero PII e zero carrinho na métrica:** os eventos agregados permitidos são apenas `integration_checkout_click` (com `platform` em `['ifood', 'food99']`), `integration_checkout_ifood` e `integration_checkout_food99` — sempre sem `itemId`, sem lista de itens, sem telefone, sem nome e sem endereço.
- **Conformidade de marca:** exibir apenas rótulos claros (`iFood`, `99Food`) e avisos honestos informando que o pedido é concluído no app parceiro e que o carrinho não é preenchido automaticamente por link.

### 4.2 Limites e cotas gratuitas (ADR 0005 e ADR 0011)

| Recurso | Limite do plano gratuito | Proteção implementada | Ação se aproximar do teto |
| --- | --- | --- | --- |
| **Cloudflare Workers Free** | 100.000 req/dia, até 10 ms de CPU/req e 50 subrequisições | Sincronização sob demanda pelo lojista (sem polling agressivo); módulos sem I/O ou timers no escopo global | Reduzir janela de sincronização ou pausar conector específico via variável de ambiente |
| **Supabase Postgres Free** | 500 MB de banco | Logs em `private.site_integration_sync_logs` armazenam apenas contadores e códigos de erro (nunca `rawPayload`); retenção enxuta | Arquivar/expurgar logs antigos de sincronização mantendo apenas resumo operacional |
| **Imagens / Mídia (ADR 0011)** | Supabase Storage Free 1 GB / 2 GB egress (ou R2 quando habilitado) | `media-ingest.mjs` exige `https://` na allowlist oficial, anti-SSRF, `redirect: 'manual'`, limite de bytes e grava apenas WebP `<= 200 KB` (`204800` bytes) em origem própria (`img-src 'self'`) | Se a imagem vier fora de WebP ou acima de 200 KB sem conversão client-side, gera aviso sem bloquear a importação |
| **Vitrine pública (orçamento)** | Soma estática `< 100 KB` (`102400` bytes) e `<= 120 KB` gzip | `checkout-bridge.mjs` enxuto, superfícies sólidas (sem glass/blur na vitrine pública) e carregamento só do necessário | Conferir sempre `test/e2e-full-journey.test.mjs` e `test/storefront-budget.test.mjs` antes de cada deploy |

## 5. Segredos e rotação de chaves de cifragem

### 5.1 Variáveis do servidor (cofre Cloudflare Workers)

| Variável | Tipo | Finalidade |
| --- | --- | --- |
| `INTEGRATIONS_ENCRYPTION_KEY` | Segredo | Chave mestra atual usada pelo HKDF-SHA-256 + AES-GCM (256 bits) com AAD `${siteId}:${provider}:${externalAccountId}`. |
| `INTEGRATIONS_ENCRYPTION_KEY_PREVIOUS` | Segredo (transitório) | Chave anterior mantida apenas durante a janela de rotação para abrir credenciais antigas. |
| `INTEGRATIONS_KEY_VERSION` | Variável numérica (`1..32767`) | Versão gravada em `private.site_integration_credentials.key_version`. |
| `IFOOD_INTEGRATION_ENABLED` | Flag (`'true'`/`'false'`) | Kill-switch e trava de homologação do conector iFood. |
| `FOOD99_INTEGRATION_ENABLED` | Flag (`'true'`/`'false'`) | Kill-switch e trava de homologação do conector 99Food. |

> **Regra de segurança:** nunca imprima, salve em log, exponha em mensagem de erro ou inclua no repositório qualquer valor de `INTEGRATIONS_ENCRYPTION_KEY`, `INTEGRATIONS_ENCRYPTION_KEY_PREVIOUS`, `access_token`, `refresh_token`, `clientSecret`, `userCode` ou `authorizationCode`.

### 5.2 Procedimento de rotação de chaves (zero downtime)

1. **Preparação:** confirmar que há backup seguro da chave atual fora do repositório (cofre administrativo) e registrar o valor atual de `INTEGRATIONS_KEY_VERSION` (ex.: `1`).
2. **Ativação da janela dupla:**
   - Copiar o valor atual de `INTEGRATIONS_ENCRYPTION_KEY` para `INTEGRATIONS_ENCRYPTION_KEY_PREVIOUS`.
   - Gerar uma nova chave criptográfica aleatória com pelo menos 32 bytes de entropia e gravá-la em `INTEGRATIONS_ENCRYPTION_KEY`.
   - Incrementar `INTEGRATIONS_KEY_VERSION` em `+1` (ex.: de `1` para `2`).
   - Publicar a atualização de segredos/variáveis do Worker.
3. **Validação de compatibilidade:**
   - Conferir que novas conexões gravam `key_version = 2` e abrem normalmente com a chave atual.
   - Conferir que conexões antigas (`key_version = 1`) continuam abrindo via `INTEGRATIONS_ENCRYPTION_KEY_PREVIOUS` com AAD idêntica (`${siteId}:${provider}:${externalAccountId}`).
4. **Recifragem controlada:**
   - Executar rotina de recifragem (`reencryptIntegrationSecret`) e gravar via `service_rotate_site_integration_credentials` (atualização condicional para nunca sobrescrever uma reconexão concorrente).
   - Repetir em lotes pequenos até que `SELECT count(*) FROM private.site_integration_credentials WHERE key_version < 2;` retorne `0`.
5. **Encerramento:**
   - Somente após confirmar contagem `0` de credenciais antigas, remover `INTEGRATIONS_ENCRYPTION_KEY_PREVIOUS` do cofre e publicar o Worker.
   - **Atenção:** remover `INTEGRATIONS_ENCRYPTION_KEY_PREVIOUS` antes da recifragem completa tornará as credenciais antigas ilegíveis, exigindo reconexão manual dos lojistas afetados.

### 5.3 Procedimento de resposta se houver suspeita de vazamento de chave

1. Desligar imediatamente `IFOOD_INTEGRATION_ENABLED=false` e `FOOD99_INTEGRATION_ENABLED=false`.
2. Revogar/rotacionar `clientSecret` nos portais do iFood e da 99Food.
3. Executar a rotação de `INTEGRATIONS_ENCRYPTION_KEY` (sem reutilizar a chave comprometida).
4. Se a suspeita incluir leitura indevida do banco, revogar todos os tokens emitidos marcando conexões afetadas como `reconnect_required` e apagando registros de `private.site_integration_credentials`.
5. Revisar `public.audit_logs` e `private.site_integration_sync_logs` para delimitar o período afetado (sem expor tokens nos relatórios).

## 6. Reversão e desativação imediata (kill-switch e retorno ao WhatsApp)

A vitrine pública **não depende** da disponibilidade da API de integrações nem das credenciais OAuth para continuar vendendo pelo WhatsApp.

### 6.1 Desligar uma única vitrine (sem afetar demais lojistas)

1. No painel da vitrine (**Configurações → Delivery / Integrações**), desmarcar **“Ativar redirecionamento no botão Avançar”** em iFood e/ou 99Food.
2. Clicar em **Salvar** e depois em **Publicar**.
   - O campo `draft.deliveryPlatforms[id]` volta a ser string HTTPS pura (ou vazio, se removido).
   - O botão **Avançar** volta imediatamente ao fluxo padrão do **WhatsApp**, preservando os links informativos de *“Também estamos no”* caso a URL permaneça preenchida.
3. Se houver conexão OAuth ativa, clicar em **Desconectar** (`POST /api/sites/:siteId/integrations/:provider/disconnect`):
   - Apaga o registro de `private.site_integration_credentials`;
   - Marca `private.site_integrations.status = 'disconnected'`;
   - Registra evento em `public.audit_logs` (sem credenciais).

### 6.2 Desligar um conector globalmente (kill-switch de emergência)

1. Alterar no Cloudflare Worker:
   - `IFOOD_INTEGRATION_ENABLED=false` (ou `FOOD99_INTEGRATION_ENABLED=false`, ou ambos).
2. Publicar a alteração de configuração do Worker.
3. Efeito imediato:
   - Novas tentativas de `/connect`, `/callback` e `/sync` são bloqueadas com resposta sanitizada indicando homologação/indisponibilidade.
   - O importador assistido (JSON/CSV) e as vitrines públicas continuam operando normalmente.
   - Nenhuma seleção do comprador é perdida.

### 6.3 Reversão completa de versão (rollback de deploy)

1. Reverter o Worker para a revisão anterior aprovada no painel do Cloudflare Workers.
2. Manter a migração `supabase/migrations/20270101001000_site_integrations.sql` intacta (migrações são append-only):
   - As novas tabelas residem em `private` com RLS habilitado e zero acesso para `anon`/`authenticated`.
   - As métricas antigas (`visit`, `item_view`, `item_select`, `whatsapp_order`, `route_click`, `qr_visit`, `notify_click`, `payment_link_click`) continuam preservadas em `private.site_metric_names()`.
3. Como `deliveryPlatforms` aceita string HTTPS pura, qualquer artefato já publicado antes da feature continua válido e abrindo o WhatsApp normalmente.
4. Para vitrines que já publicaram `deliveryPlatforms[id]` como objeto com `enabled: true`:
   - Reverter a opção no painel para string pura e republicar, **ou** publicar a versão de fallback mantendo `whatsapp` ativo.
5. Conferir após rollback:
   - Página pública abre com HTTP `200`, sem erro de console e com orçamento `< 100 KB`;
   - Pedido pelo WhatsApp monta a mensagem completa com itens, quantidades, taxa de entrega e pagamento.

## 7. Checklist consolidado de aprovação antes de produção

| Item | Tipo | Estado em `2027-01-01` | Evidência / Responsável |
| --- | --- | --- | --- |
| Migração `20270101001000_site_integrations.sql` validada em PGlite | Local | Aprovado (`test/database/site-integrations.test.mjs`) | 4/4 pass (RLS, `oauth_state`, AES-GCM + rotação, métricas SQL e `assertNoPrivateLeakage`) |
| Testes unitários iFood, 99Food, ponte de checkout e painel assistido | Local | Aprovado (`test/integrations-*.test.mjs`, `test/checkout-bridge.test.mjs`, `test/assisted-import-panel.test.mjs`) | 17/17 pass; `npm test` com 753 pass / 0 fail (13 cancelados pré-existentes em `billing-asaas.test.mjs` por Node `v22.23.5`) |
| Orçamento da vitrine `< 100 KB` e CSP/RLS auditados | Local | Aprovado (`npm run build`, `test/e2e-full-journey.test.mjs`, `test/storefront-budget.test.mjs`, `test/security-rls-csp-audit.test.mjs`) | Soma estática `dist/` = `101.316 B` (`< 102.400 B`, margem `1.084 B`) |
| ADR 0019 ratificado | Governança | Proposto | Pendente |
| Revisão jurídica de política de privacidade e termos | Externo | Pendente | Pendente |
| Aplicação da migração no Supabase de staging + teste Data API | Staging | Pendente | Pendente |
| Cadastro CNPJ e aprovação de App Distribuído no iFood | Parceiro | Pendente | Pendente |
| Credenciamento 99Food (`developer-food.99app.com`) e `app_shop_id` | Parceiro | Pendente | Pendente |
| Piloto controlado na loja real Forno de Minas | Piloto | Pendente (roteiro em [`pilot-forno-de-minas.md`](pilot-forno-de-minas.md)) | Pendente |
| Exercício real de rotação de chaves e kill-switch em staging | Operação | Pendente | Pendente |
