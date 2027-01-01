# Matriz de Capacidades: Integrações de Delivery (iFood, 99Food, Open Delivery e PDVs)

**Data do levantamento**: `2027-01-01`  
**Especificação relacionada**: [`spec.md`](spec.md) | **Plano**: [`plan.md`](plan.md) | **ADR**: [`0019-integracoes-externas-e-privacidade.md`](../../docs/adr/0019-integracoes-externas-e-privacidade.md)

## Legenda de Status

- **Confirmado**: comportamento documentado em fonte oficial pública ou validado em padrão aberto/código do repositório.
- **Pendente de homologação**: fluxo documentado ou observado, mas que depende de credenciais, aprovação contratual, revisão do app parceiro ou teste em dispositivos reais antes de ativação em produção.
- **Não suportado**: limitação técnica/contratual conhecida da plataforma em `2027-01-01` (sem API ou URL pública oficial).
- **Alternativa assistida**: caminho seguro adotado pela Vitrine enquanto não há suporte oficial ou homologação concluída.

---

## Comparativo de Capacidades por Plataforma

| Capacidade | iFood (`ifood`) | 99Food (`food99`) | Open Delivery (`open_delivery`) | Futuros PDVs / ERPs |
|---|---|---|---|---|
| **Autenticação / OAuth** | **Confirmado (doc)** / **Pendente de homologação**: fluxo distribuído OAuth 2.0 com `userCode` / código de vínculo no Portal do Parceiro, troca por `accessToken` + `refreshToken` Bearer (`distributed_user_code`). | **Pendente de homologação**: plataforma aberta DiDi Food / 99Food (`developer-food.99app.com`) com OAuth / vínculo de loja (`shop_binding_oauth`). Detalhes finais de escopos e expiração dependem de credencial de parceiro. | **Confirmado (spec)**: OAuth 2.0 `client_credentials` (V1) e consentimento delegado opcional na V2 (`2.0.0-rc.4`), além de webhooks assinados com HMAC-SHA256. | **Alternativa assistida / Variável**: priorizar Open Delivery quando suportado pelo PDV; caso contrário, novo adaptador `CatalogImportAdapter` ou importação por arquivo JSON/CSV. |
| **Leitura de catálogo / cardápio** | **Confirmado (doc)** / **Pendente de homologação**: Catalog API v2.0 (`GET /catalog/v2.0/merchants/{merchantId}/catalogs`, categorias e itens) mediante aprovação no critério de homologação. | **Pendente de homologação**: API de catálogo na Open Platform 99Food (contratos específicos variam por região/versão; requer acesso ao painel de desenvolvedor). | **Confirmado (spec)**: módulo `Merchant` / catálogo padronizado pela Abrasel (não implementado na Vitrine em `2027-01-01`; `supportsCatalogImport: false`). | **Alternativa assistida**: arquivo JSON/CSV exportado pelo lojista enquanto não houver conector homologado. |
| **Pizzas, tamanhos, meio a meio e bordas** | **Confirmado (doc)**: categoria com `template: "PIZZA"` e 4 grupos obrigatórios (`SIZE`, `CRUST`, `EDGE`, `TOPPING`); campo `fractions` (`[1, 2]` inteira/meia; `[1, 2, 3]` terço; `[1, 2, 3, 4]` quarto). **Limitação Vitrine**: spec 021 aceita 2–4 tamanhos, meio a meio (2 sabores) e 1 grupo adicional (`Borda`). `CRUST` e frações `3`/`4` viram avisos de revisão. | **Pendente de homologação**: estrutura exata de combos/pizzas/tamanhos depende do payload oficial retornado em sandbox após homologação. | **Confirmado (spec)**: modelo de itens e grupos de opções no catálogo Open Delivery (mapeamento para `sizes`/`extras` a ser escrito no futuro adaptador). | **Alternativa assistida**: normalização canônica via `mapCanonicalDraftItem()`, com revisão manual obrigatória para grupos excedentes. |
| **Link de loja (Web)** | **Confirmado**: `https://www.ifood.com.br/delivery/...` (já validado por `deliveryPlatforms.ifood` na spec 021). | **Confirmado**: domínio `99app.com` (ex.: `https://food.99app.com/...`, já validado por `deliveryPlatforms.food99` na spec 021). | **Não suportado**: protocolo B2B entre sistemas (marketplace ↔ PDV), sem domínio consumidor único (`domain: ''`). | **Não aplicável**: PDVs não são vitrines de consumo direto; o checkout permanece no WhatsApp ou plataformas configuradas. |
| **Deep link de item único** | **Confirmado (padrão público)** / **Pendente de validação contratual**: parâmetro `?prato={dishId}` na URL da loja web (`singleItemDeepLink: true`). | **Não confirmado / Desabilitado**: sem contrato público estável de URL por item (`singleItemDeepLink: false`). | **Não suportado**: protocolo sem storefront própria. | **Não aplicável**. |
| **Carrinho pré-preenchido por URL ou API sem sessão do consumidor** | **Não suportado**: não existe endpoint/URL pública que monte carrinho no app do consumidor sem sessão autenticada. Proibido usar cookies/sessão do consumidor. | **Não suportado**: não há API/URL pública de pré-preenchimento de carrinho sem sessão do consumidor. | **Não suportado** para marketplace terceiro; criação de pedido exige ser a própria aplicação de pedidos homologada. | **Alternativa assistida**: enviar lista copiável formatada (`copyText`) para o consumidor colar ou confirmar rapidamente. |
| **Modo padrão de checkout na Vitrine** | **Alternativa assistida**: `assisted_handoff` / `direct_url` (`supportsDirectCart: false`). | **Alternativa assistida**: `assisted_handoff` / `direct_url` (`supportsDirectCart: false`). | **Alternativa assistida**: `assisted_handoff` (`supportsDirectCart: false`). | **Alternativa assistida**: WhatsApp da vitrine (spec 021) + links externos opcionais. |
| **Hostnames de imagens permitidos (rascunho)** | **Confirmado**: `ifood.com.br`, `ifood-static.com.br` (`allowedImageHostSuffixes`). Sem espelhamento automático no Worker (ADR 0011). | **Confirmado (domínios base)** / **Pendente de validação com sandbox**: `99app.com`, `didiglobal.com`. | **Lista vazia** (`[]`) até implementação do adaptador. | A declarar por adaptador na sua entrada em `PROVIDER_CAPABILITIES`. |
| **Webhooks / sincronização** | **Confirmado (doc)** (módulo Events com polling/webhooks assinados); na Vitrine **não ativado** no MVP para manter custo zero (ADR 0005). Sincronização inicial é manual no painel. | **Pendente de homologação**: verificar webhooks e cotas no onboarding DiDi Food / 99Food. | **Confirmado (spec)**: webhooks com assinatura HMAC-SHA256 (fora do escopo de `025`). | Fora do escopo de `025`. |
| **Custo / requisitos de parceria** | **Pendente de verificação comercial**: exige conta de desenvolvedor, homologação técnica e aceite de termos do iFood Developer. | **Pendente de verificação comercial**: exige cadastro na Open Platform 99Food e aprovação de aplicativo. | **Confirmado**: especificação aberta liderada pela Abrasel, mas cada integrador/PDV define suas credenciais e políticas. | Varia por fornecedor; evitar planos pagos automáticos (ADR 0005). |

---

## Análise Web e Mobile: Deep Links e Limitação de Carrinho por URL

### iFood (Web e Mobile)

1. **URL pública da loja (Web — Confirmado):**
   - Padrão: `https://www.ifood.com.br/delivery/<cidade-uf>/<slug-da-loja>/<merchant-uuid>`
   - Quando aberta no celular com o app iFood instalado, o sistema operacional pode interceptar via Universal Links / App Links, dependendo da configuração vigente do app do iFood.
2. **URL pública de item único (`?prato={dishId}` — Observado publicamente / Pendente de validação contínua):**
   - Padrão observado em links de compartilhamento oficiais do próprio iFood:
     `https://www.ifood.com.br/delivery/<cidade-uf>/<slug-da-loja>/<merchant-uuid>?prato=<dishId>`
   - A Vitrine aceita esse formato em `externalRef.externalItemUrl` desde que comece com `https://`, pertença a `ifood.com.br` (ou subdomínio), sem usuário, senha nem porta.
   - Risco conhecido: por não ser um contrato documentado no Portal Developer (Catalog API v2), o iFood pode alterar o nome do parâmetro ou o comportamento no mobile; por isso, a ponte deve sempre manter a URL da loja como fallback seguro.
3. **Esquema nativo mobile (`ifood://` — Não oficial / Pendente de validação em aparelho real):**
   - Há registros comunitários de `ifood://restaurant/<id>`, mas ele **não** é publicado como contrato estável no Developer Portal e **não** funciona em navegadores desktop nem quando o app não está instalado.
   - **Decisão técnica**: `isOfficialProviderUrl()` e `normalizeExternalRef()` exigem estritamente `https://`. A Vitrine **não** gera nem salva esquemas `ifood://` diretamente em `externalItemUrl` ou `deliveryPlatforms`.
4. **Limitação de carrinho por URL (Confirmado — Não suportado):**
   - Não existe parâmetro público de query string nem API oficial que permita adicionar múltiplos itens, meio a meio ou bordas ao carrinho de um consumidor sem sessão autenticada dele no iFood.
   - Capturar cookies, tokens ou credenciais do consumidor para automatizar o carrinho viola termos de uso, LGPD e os Princípios I e III da Constituição.
   - **Solução adotada (`assisted_handoff`)**: quando há 1 item com `itemUrl` válida, o link aponta direto para o prato (`singleItemDirect: true` + aviso); quando há vários itens ou opções complexas (pizza meio a meio, borda, quantidade), a ponte abre a loja (`primaryUrl`), lista cada item com `itemUrl` quando disponível e oferece botão de cópia (`copyText`) com o resumo completo para o consumidor selecionar no app com facilidade.

### 99Food (Web e Mobile)

1. **URL pública da loja (Web — Confirmado):**
   - Domínio oficial validado: `99app.com` e subdomínios (ex.: `https://food.99app.com/...`).
2. **Deep link por item único (Não confirmado / Desabilitado):**
   - Em `2027-01-01`, `PROVIDER_CAPABILITIES.food99.singleItemDeepLink` é `false` porque não há garantia pública estável de URL web direta por item.
3. **Mobile e carrinho por URL (Não suportado):**
   - Assim como no iFood, não há montagem de carrinho anônima por URL. A ponte usa `assisted_handoff` abrindo a loja em `99app.com` junto ao resumo copiável (`copyText`).

### Open Delivery e futuros PDVs

- Open Delivery (Abrasel) padroniza a comunicação B2B entre aplicativos de pedidos e sistemas de gestão/PDV (`OAuth2 client_credentials`, módulo `Merchant`/`Catalog` e pedidos). Não fornece URL pública de carrinho ao consumidor final.
- Na Vitrine, `open_delivery` entra em `PROVIDER_CAPABILITIES` apenas como ponto de extensão documental (`supportsCatalogImport: false`, `supportsDirectCart: false`, `domain: ''`).

---

## Exemplos de Payload e Mapeamento Canônico

Os exemplos abaixo refletem os mesmos cenários executáveis exportados em `CANONICAL_MAPPING_EXAMPLES` em [`src/integrations/contracts.mjs`](../../src/integrations/contracts.mjs). Os payloads brutos externos são ilustrativos das estruturas documentadas publicamente (catálogo iFood v2 / formato canônico).

### 1. Item simples

**Payload externo ilustrativo (origem iFood Catalog v2):**

```json
{
  "id": "d880d043-6702-4bce-aafc-6a5aa7a265ff",
  "name": "Refrigerante Lata 350 ml",
  "description": "Bebida gelada em lata.",
  "status": "AVAILABLE",
  "price": { "value": 7.0 }
}
```

**Item canônico produzido por `normalizeCatalog()`:**

```json
{
  "externalItemId": "d880d043-6702-4bce-aafc-6a5aa7a265ff",
  "name": "Refrigerante Lata 350 ml",
  "description": "Bebida gelada em lata.",
  "priceCents": 700,
  "externalRef": {
    "provider": "ifood",
    "merchantId": "0486d96f-e217-4e30-a70c-4553f386a142",
    "externalCategoryId": "cat-bebidas",
    "externalItemId": "d880d043-6702-4bce-aafc-6a5aa7a265ff",
    "externalItemName": "Refrigerante Lata 350 ml",
    "externalItemUrl": "https://www.ifood.com.br/delivery/belo-horizonte-mg/forno-de-minas/0486d96f-e217-4e30-a70c-4553f386a142?prato=d880d043-6702-4bce-aafc-6a5aa7a265ff",
    "syncedAt": "2027-01-01T12:00:00.000Z"
  }
}
```

**Projeção pública (`projectPublicExternalBridge`):**

```json
{
  "ifood": {
    "itemId": "d880d043-6702-4bce-aafc-6a5aa7a265ff",
    "itemUrl": "https://www.ifood.com.br/delivery/belo-horizonte-mg/forno-de-minas/0486d96f-e217-4e30-a70c-4553f386a142?prato=d880d043-6702-4bce-aafc-6a5aa7a265ff"
  }
}
```

*(Note a ausência das chaves `provider`, `merchantId`, `externalCategoryId`, `externalItemName` e `syncedAt`.)*

### 2. Pizza meio a meio (`template: "PIZZA"`)

No iFood Catalog v2, pizzas usam 4 grupos obrigatórios (`SIZE`, `CRUST`, `EDGE`, `TOPPING`) e o campo `fractions` (ex.: `[1, 2, 3, 4]`). A spec `021-pizzaria-delivery` da Vitrine modela `sizes` (2 a 4), `halfAndHalf: true` (2 sabores) e um grupo adicional opcional (`extras`, como `Borda`).

```json
{
  "externalItemId": "pizza-calabresa",
  "name": "Calabresa",
  "description": "Molho de tomate, mussarela, calabresa fatiada e cebola.",
  "priceCents": 5490,
  "halfAndHalf": true,
  "unsupportedFractions": [3, 4],
  "sizes": [
    { "id": "media", "label": "Média", "priceCents": 4490 },
    { "id": "grande", "label": "Grande", "priceCents": 5490 },
    { "id": "gigante", "label": "Gigante", "priceCents": 6990 }
  ],
  "extras": {
    "label": "Borda",
    "choices": [
      {
        "id": "catupiry",
        "label": "Catupiry",
        "priceCents": 1000,
        "prices": { "media": 800, "grande": 1000, "gigante": 1200 }
      },
      {
        "id": "cheddar",
        "label": "Cheddar",
        "priceCents": 1000,
        "prices": { "media": 800, "grande": 1000, "gigante": 1200 }
      }
    ]
  },
  "ignoredGroups": ["CRUST"],
  "externalRef": {
    "provider": "ifood",
    "merchantId": "merchant-pizza-01",
    "externalCategoryId": "cat-pizzas",
    "externalItemId": "pizza-calabresa",
    "externalItemName": "Pizza Calabresa",
    "syncedAt": "2027-01-01T12:00:00.000Z"
  }
}
```

**Comportamento de `mapCanonicalDraftItem()`:**
- Mantém `sizes`, `halfAndHalf: true` e `extras` (`Borda` com `prices` por tamanho).
- Emite `warnings` para `CRUST` (grupo não mapeado automaticamente) e para `unsupportedFractions: [3, 4]`.
- Marca `needsReview: true` e mantém `active: false` para revisão humana antes da publicação.

### 3. Item com tamanhos e adicionais (99Food)

```json
{
  "externalItemId": "acai-tigela",
  "name": "Açaí na Tigela",
  "description": "Açaí tradicional acompanhado de granola.",
  "priceCents": 2200,
  "sizes": [
    { "id": "p300", "label": "300 ml", "priceCents": 1600 },
    { "id": "p500", "label": "500 ml", "priceCents": 2200 }
  ],
  "extras": {
    "label": "Cobertura",
    "choices": [
      { "id": "leite-condensado", "label": "Leite condensado", "priceCents": 0 },
      { "id": "mel", "label": "Mel", "priceCents": 200 }
    ]
  },
  "externalRef": {
    "provider": "food99",
    "merchantId": "shop-99-001",
    "externalCategoryId": "cat-sobremesas",
    "externalItemId": "acai-tigela",
    "externalItemName": "Açaí na Tigela",
    "syncedAt": "2027-01-01T12:00:00.000Z"
  }
}
```

- Se a origem trouxer mais de 4 tamanhos ou mais de 6 escolhas no adicional, `mapCanonicalDraftItem()` trunca aos limites de `ITEM_OPTION_LIMITS`, gera aviso em `warnings` e marca `needsReview: true`.
- `projectPublicExternalBridge()` emite `{ "food99": { "itemId": "acai-tigela" } }` (sem `itemUrl` enquanto não houver deep link oficial para 99Food; a ponte usa o link da loja em `deliveryPlatforms.food99`).

### 4. Campos ausentes

```json
{
  "externalItemId": "item-incompleto-01",
  "name": "",
  "priceCents": 0,
  "externalRef": {
    "provider": "food99",
    "externalItemId": "item-incompleto-01"
  }
}
```

**Saída esperada de `mapCanonicalDraftItem()`:**
- `item`: `{ id: "item-incompleto-01", name: "Item importado sem nome", priceCents: 0, active: false, externalRef: { provider: "food99", externalItemId: "item-incompleto-01" } }`
- `needsReview: true`
- `warnings`: inclui avisos explícitos sobre nome ausente e preço ausente/zerado, impedindo ativação acidental.

---

## Fontes Consultadas (`2027-01-01`)

- **iFood Developer — Autenticação (fluxo distribuído):** https://developer.ifood.com.br/en-US/docs/food/guides/modules/authentication/distributed
- **iFood Developer — Referências e servidores (`/authentication/v1.0/`, `/catalog/v2.0/`):** https://developer.ifood.com.br/pt-BR/docs/references
- **iFood Developer — Catalog API v2.0 (introdução e UUID v4):** https://developer.ifood.com.br/en-US/docs/food/guides/modules/catalog/introduction
- **iFood Developer — Guia de Pizzas (`SIZE`, `CRUST`, `EDGE`, `TOPPING`, `fractions`):** https://developer.ifood.com.br/en-US/docs/food/guides/modules/catalog/guides/pizza
- **iFood Developer — Critérios de homologação de catálogo:** https://developer.ifood.com.br/en-US/docs/food/guides/modules/catalog/homologation
- **iFood Web — Padrão público observado de URL com `?prato={dishId}`:** observado em links públicos de compartilhamento em `https://www.ifood.com.br/delivery/...` (ex.: páginas públicas de lojas no domínio `www.ifood.com.br`).
- **99Food Open Platform (Brasil):** https://developer-food.99app.com/ e https://developer-food.99app.com/pt-BR/openapi
- **DiDi Food Developers:** https://developer.didi-food.com/
- **Open Delivery (Abrasel) — Portal institucional e termos:** https://opendelivery.com.br/ e https://opendelivery.com.br/termos/termos-de-uso-open-delivery/
- **Open Delivery Protocol — Autenticação e Merchant (V1/V2 rc):** https://docs.opendelivery.com.br/en/protocol/authentication/ , https://docs.opendelivery.com.br/en/protocol/merchant/ , https://abrasel-nacional.github.io/opendelivery/
- **Código existente no repositório Vitrine:** `web/assets/delivery.mjs`, `web/assets/item-options.mjs`, `src/publication-engine.mjs` (`FORBIDDEN_PUBLIC_KEYS`), `specs/021-pizzaria-delivery/spec.md`, `docs/adr/0017-autoresposta-canais-sociais.md`.
