---
status: proposed
---
# Arquitetura de integrações externas de delivery, isolamento e privacidade

Relaciona-se com a [Constituição](../../.specify/memory/constitution.md) e com as ADRs
[0002](0002-site-access-boundary.md) (acesso e equipe por vitrine),
[0005](0005-zero-cost-mvp.md) (custo zero e Workers Free),
[0011](0011-zero-cost-media-storage.md) (mídia WebP no cliente e cache de borda) e
[0017](0017-autoresposta-canais-sociais.md) (adaptadores de canais sociais, cofre cifrado e homologação),
além de estender sem quebra o modelo da spec [`021-pizzaria-delivery`](../../specs/021-pizzaria-delivery/spec.md).
Origem: [`specs/025-integracoes-delivery`](../../specs/025-integracoes-delivery/plan.md) (Epic #216 / Sub-issue #217).

## Contexto e Problema

Na spec `021-pizzaria-delivery`, os links para iFood e 99Food foram introduzidos como URLs
manuais (`deliveryPlatforms.ifood` e `deliveryPlatforms.food99`) sem comunicação com APIs
externas. Comerciantes que já operam nesses aplicativos pedem duas evoluções:

1. **Importar cardápios** do iFood e do 99Food para o rascunho da vitrine sem redigitar dezenas
   de itens, mantendo revisão humana antes de publicar.
2. **Guiar o consumidor ao aplicativo escolhido** com o máximo de precisão permitida por cada
   plataforma (loja ou item específico, mais texto assistido do pedido), sem prometer recursos
   inexistentes como preenchimento automático do carrinho.

Ao mesmo tempo, o projeto precisa respeitar:

- isolamento estrito entre vitrines (ADR 0002);
- operação em planos gratuitos, sem filas pagas, browsers headless nem scraping (ADR 0005);
- CSP `img-src 'self'` e processamento de mídia no navegador (ADR 0011);
- credenciais e tokens apenas no servidor, cifrados e com travas de homologação (ADR 0017);
- projeção pública explícita sem vazamento de metadados privados ou chaves proibidas (Constituição, Princípio I).

## Opções Consideradas

1. **Manter apenas links manuais estáticos**: zero risco, mas mantém atrito alto no cadastro de
   cardápios grandes e impede reaproveitar URLs oficiais de item (`?prato=...`).
2. **Scraping de páginas públicas ou automação de sessão do consumidor**: descartada. Viola
   termos de uso, quebra com mudanças de interface, exige infraestrutura paga/headless proibida
   pela ADR 0005 e criaria risco grave de segurança e LGPD ao manipular sessões do consumidor.
3. **Arquitetura de contratos puros + adaptadores oficiais OAuth + importação assistida + ponte
   assistida com projeção pública mínima**: separa regras canônicas de cada provedor, permite
   evoluir para Open Delivery e PDVs futuros e respeita limites oficiais de cada plataforma.

## Decisão

Adotamos a **Opção 3**, estruturada nas decisões abaixo:

- **D1. Contratos puros e adaptadores desacoplados.**
  O módulo [`src/integrations/contracts.mjs`](../../src/integrations/contracts.mjs) define as
  capacidades declarativas (`PROVIDER_CAPABILITIES`), a validação de `externalRef` no rascunho
  (`normalizeExternalRef`) e os contratos `CatalogImportAdapter` e `CheckoutBridgeAdapter`,
  sem efeitos colaterais no escopo global (exigência do Cloudflare Workers / erro 10021).
  Futuros conectores (como `open_delivery` ou PDVs) entram como novos adaptadores sem acoplar
  o núcleo da vitrine.

- **D2. Credenciais oficiais, cofre cifrado e isolamento por vitrine.**
  Seguindo a ADR 0002 e o padrão da ADR 0017, conexões, estados OAuth de uso único, credenciais
  cifradas (AES-GCM/HKDF com AAD vinculada a `siteId:provider:externalAccountId`) e logs de
  sincronização residem no schema `private`, inacessíveis a `anon` e `authenticated`. Nenhum
  token ou `ciphertext` retorna ao navegador. Adaptadores ao vivo permanecem desligados de
  fábrica por feature flag até homologação formal em cada parceiro.

- **D3. Importação exclusiva para o rascunho e revisão humana obrigatória.**
  Nenhuma sincronização oficial ou assistida (arquivo JSON/CSV) publica a vitrine
  automaticamente. Itens com campos ausentes, preços zerados, tamanhos incompatíveis ou grupos
  não mapeados (como `CRUST` ou frações `3`/`4` no modelo de pizza do iFood) entram inativos
  (`active: false`) com `warnings[]` explícitos para revisão no painel.

- **D4. Privacidade rigorosa e projeção pública explícita (`provider`, `deliveryPlatforms` e `externalBridge`).**
  - **`provider` NUNCA sai no snapshot público.** A chave `provider` permanece bloqueada em
    `FORBIDDEN_PUBLIC_KEYS` em `src/publication-engine.mjs` para impedir vazamento tanto de
    cobrança quanto de integrações externas no HTML/JSON público.
  - **`deliveryPlatforms` mantém compatibilidade retroativa com strings.** O formato público
    `{ ifood: "https://...", food99: "https://..." }` continua sendo emitido sempre que a entrada
    for string ou objeto com `enabled !== true`, preservando vitrines já publicadas e testes
    existentes. Apenas quando o lojista liga explicitamente o redirecionamento no botão Avançar
    (`enabled === true`), a projeção admite `{ storeUrl, enabled: true, checkoutMode: 'assisted_handoff', preferredForCheckout? }`
    (sem a chave `provider`).
  - **`externalBridge` público omite `merchantId`, `externalCategoryId` e `syncedAt`.** Também
    são omitidos a chave `provider` e `externalItemName`. Quando o item possui `externalItemId`
    seguro (`^[A-Za-z0-9._-]{1,128}$`) ou `externalItemUrl` oficial válida (`https://` no domínio
    do provedor, sem credenciais nem porta), `projectPublicExternalBridge()` expõe apenas
    `{ [idDaPlataforma]: { itemId?, itemUrl? } }`.

- **D5. Ponte de checkout transparente e sem sessões do consumidor.**
  A Vitrine nunca coleta, armazena ou reutiliza cookies, senhas ou sessões do consumidor final
  em plataformas terceiras. Quando `supportsDirectCart === false` (estado atual de `ifood`,
  `food99` e `open_delivery` em `2027-01-01`), o contrato impede o modo `direct_cart` e exige
  fallback para `assisted_handoff` ou `direct_url`, exibindo claramente que o pedido é
  concluído manualmente no aplicativo da plataforma (com lista copiável de itens e opções).

- **D6. Imagens externas e respeito à CSP (ADR 0011).**
  Durante a importação, URLs de imagem só são mantidas como referência no rascunho quando
  pertencem aos sufixos oficiais declarados em `allowedImageHostSuffixes` (`ifood.com.br`,
  `ifood-static.com.br`, `99app.com`, `didiglobal.com`). O Worker não baixa nem reprocessa
  imagens externas, evitando CPU acima de 10 ms e violações de licença/egress. Na vitrine
  pública, a CSP `img-src 'self'` permanece inalterada; imagens publicadas passam pelo fluxo
  WebP client-side da ADR 0011.

- **D7. Compatibilidade com custo zero (ADR 0005).**
  A arquitetura não adiciona filas pagas, bancos externos nem serviços de proxy. Sincronizações
  são disparadas sob demanda no painel por pessoa autorizada, dentro das cotas do Workers Free
  e do Supabase Free.

## Consequências

- **Positivas**:
  - Protege a privacidade e o contrato de publicação existente (`deliveryPlatforms` intacto e
    `provider` ausente do snapshot público).
  - Evita dependência frágil de scraping ou promessas enganosas de carrinho automático.
  - Facilita adicionar `open_delivery` e PDVs futuros por meio de novos adaptadores.
- **Negativas / Trade-offs**:
  - Enquanto iFood e 99Food não forem homologados, a importação oficial fica atrás de feature
    flag e o lojista usa importação assistida (JSON/CSV).
  - O consumidor precisa confirmar os itens no app parceiro (`assisted_handoff`), pois as
    plataformas não oferecem preenchimento anônimo de carrinho por URL.
  - Imagens externas não são espelhadas automaticamente no servidor; exigem ação consciente
    no navegador.
- **Custo**:
  - Zero serviços pagos novos; armazenamento adicional restrito às tabelas no schema `private`
    do Supabase Free e metadados leves de `externalRef` no rascunho.

## Pendências para ratificar e homologar

- [ ] Ratificação desta ADR pelo responsável do produto.
- [ ] Credenciais de aplicativo e aprovação/homologação de catálogo no Portal iFood Developer
  (fluxo distribuído com `userCode`).
- [ ] Credenciais de aplicativo e homologação OAuth/vínculo de loja na Open Platform 99Food.
- [ ] Revisão jurídica de termos de uso das plataformas, aviso de transparência ao consumidor
  na ponte assistida e atualização da política de privacidade (LGPD).
- [ ] Validação em dispositivos reais (iOS e Android) dos links web e de eventuais redirecionamentos
  para apps nativos (iFood e 99Food).
