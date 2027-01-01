import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_IFOOD_API_BASE,
  IfoodApiError,
  createIfoodAdapter
} from '../src/integrations/adapters/ifood.mjs';
import {
  assertCatalogImportAdapter,
  validateNormalizedCatalog
} from '../src/integrations/contracts.mjs';
import {
  DEFAULT_MAX_WEBP_BYTES,
  ingestExternalImage,
  validateExternalImageUrl
} from '../src/integrations/media-ingest.mjs';
import {
  applyCatalogSyncPlan,
  planCatalogSync
} from '../src/integrations/catalog-sync.mjs';
import { validateDraftContent } from '../src/portal-validation.mjs';

const SITE_ID = '20000000-0000-0000-0000-000000000010';
const STORE_URL = 'https://www.ifood.com.br/delivery/belo-horizonte-mg/pizzaria-forno-de-minas/0f56a6a1-6301-430f-9544-128f339dc2bc';
const MERCHANT_ID = '0f56a6a1-6301-430f-9544-128f339dc2bc';
const SEGREDO_FICTICIO = 'SEGREDO-IFOOD-NAO-VAZAR-123';
const TOKEN_FICTICIO = 'TOKEN-IFOOD-NAO-VAZAR-456';
const REFRESH_FICTICIO = 'REFRESH-IFOOD-NAO-VAZAR-789';

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  });
}

function makeWebpBytes(size = 128) {
  const bytes = new Uint8Array(Math.max(12, size));
  // Cabeçalho RIFF....WEBP
  bytes.set([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50], 0);
  return bytes;
}

function makeJpegBytes(size = 64) {
  const bytes = new Uint8Array(Math.max(16, size));
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 0);
  return bytes;
}

function makeMemoryStorage(returnedUrlPrefix = '/media/catalog') {
  const saved = new Map();
  return {
    saved,
    adapter: {
      async put(key, bytes) {
        saved.set(key, bytes);
        return { url: `${returnedUrlPrefix}/${key}` };
      }
    }
  };
}

function draftBase(extra = {}) {
  return {
    schemaVersion: 1,
    template: 'pizzeria-v1',
    slug: 'forno-de-minas',
    businessName: 'Pizzaria Forno de Minas',
    whatsapp: '553135828479',
    categories: [],
    ...extra
  };
}

test('iFood: contrato do adaptador e fluxo OAuth userCode, troca e refresh de token', async () => {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ?? '' });
    if (url === `${DEFAULT_IFOOD_API_BASE}/authentication/v1.0/oauth/userCode`) {
      return jsonResponse({
        userCode: 'ABCD-1234',
        authorizationCodeVerifier: 'verificador-ficticio-pkce',
        verificationUrl: 'https://portal.ifood.com.br/apps/code',
        verificationUrlComplete: 'https://portal.ifood.com.br/apps/code?c=ABCD-1234',
        expiresIn: 600
      });
    }
    if (url === `${DEFAULT_IFOOD_API_BASE}/authentication/v1.0/oauth/token`) {
      const params = new URLSearchParams(init.body);
      if (params.get('grantType') === 'authorization_code') {
        assert.equal(params.get('authorizationCode'), 'codigo-autorizacao-01');
        assert.equal(params.get('authorizationCodeVerifier'), 'verificador-ficticio-pkce');
        return jsonResponse({
          accessToken: TOKEN_FICTICIO,
          refreshToken: REFRESH_FICTICIO,
          type: 'Bearer',
          expiresIn: 3600
        });
      }
      if (params.get('grantType') === 'refresh_token') {
        assert.equal(params.get('refreshToken'), REFRESH_FICTICIO);
        return jsonResponse({
          accessToken: 'TOKEN-RENOVADO-TESTE',
          refreshToken: 'REFRESH-RENOVADO-TESTE',
          expiresIn: 7200
        });
      }
    }
    throw new Error(`Chamada inesperada no mock: ${url}`);
  };

  const adapter = createIfoodAdapter({ fetchImpl });
  assertCatalogImportAdapter(adapter);

  const auth = await adapter.startAuth({ clientId: 'client-id-ifood' });
  assert.equal(auth.userCode, 'ABCD-1234');
  assert.equal(auth.authorizationCodeVerifier, 'verificador-ficticio-pkce');
  assert.equal(auth.verificationUrl, 'https://portal.ifood.com.br/apps/code');
  assert.equal(auth.verificationUrlComplete, 'https://portal.ifood.com.br/apps/code?c=ABCD-1234');
  assert.equal(auth.expiresIn, 600);

  const token = await adapter.completeAuth({
    clientId: 'client-id-ifood',
    clientSecret: SEGREDO_FICTICIO,
    authorizationCode: 'codigo-autorizacao-01',
    authorizationCodeVerifier: auth.authorizationCodeVerifier
  });
  assert.equal(token.accessToken, TOKEN_FICTICIO);
  assert.equal(token.refreshToken, REFRESH_FICTICIO);
  assert.equal(token.expiresIn, 3600);

  const refreshed = await adapter.refreshAuth({
    clientId: 'client-id-ifood',
    clientSecret: SEGREDO_FICTICIO,
    refreshToken: token.refreshToken
  });
  assert.equal(refreshed.accessToken, 'TOKEN-RENOVADO-TESTE');
  assert.equal(refreshed.refreshToken, 'REFRESH-RENOVADO-TESTE');
  assert.equal(requests.length, 3);
});

test('iFood: fetchCatalog (Catalog API v2.0) e fallback para /items', async () => {
  const calls = [];
  const fetchNested = async (url, init = {}) => {
    calls.push({ url, auth: init.headers?.authorization });
    if (url.endsWith(`/merchants/${MERCHANT_ID}/catalogs`)) {
      return jsonResponse([{ catalogId: 'cat-principal' }]);
    }
    if (url.endsWith(`/catalogs/cat-principal/categories?includeItems=true`)) {
      return jsonResponse([
        {
          id: 'cat-pizzas',
          name: 'Pizzas',
          items: [{ id: 'dish-marguerita', name: 'Marguerita', price: 49.9, status: 'AVAILABLE' }]
        }
      ]);
    }
    throw new Error(`Endpoint inesperado: ${url}`);
  };

  const adapterNested = createIfoodAdapter({ fetchImpl: fetchNested });
  const nested = await adapterNested.fetchCatalog({
    accessToken: TOKEN_FICTICIO,
    merchantId: MERCHANT_ID,
    storeUrl: STORE_URL
  });
  assert.equal(nested.categories.length, 1);
  assert.equal(nested.items.length, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].auth, `Bearer ${TOKEN_FICTICIO}`);

  const callsFallback = [];
  const fetchFlat = async (url) => {
    callsFallback.push(url);
    if (url.endsWith(`/merchants/${MERCHANT_ID}/catalogs`)) {
      return jsonResponse({ catalogs: [{ id: 'cat-vazio' }] });
    }
    if (url.endsWith(`/catalogs/cat-vazio/categories?includeItems=true`)) {
      return jsonResponse({ categories: [{ id: 'cat-bebidas', name: 'Bebidas', items: [] }] });
    }
    if (url.endsWith(`/merchants/${MERCHANT_ID}/items`)) {
      return jsonResponse({
        items: [{ id: 'dish-refri', categoryId: 'cat-bebidas', name: 'Guaraná 2L', price: 14.5 }]
      });
    }
    throw new Error(`Endpoint inesperado: ${url}`);
  };

  const adapterFlat = createIfoodAdapter({ fetchImpl: fetchFlat });
  const flat = await adapterFlat.fetchCatalog({
    accessToken: TOKEN_FICTICIO,
    merchantId: MERCHANT_ID,
    storeUrl: STORE_URL
  });
  assert.equal(flat.items.length, 1);
  assert.equal(callsFallback.length, 3);
});

test('iFood: normalizeCatalog cobre item simples, pizza meio a meio, tamanhos, extras, item pausado e sanitização', () => {
  const adapter = createIfoodAdapter({ fetchImpl: async () => jsonResponse({}) });
  const rawPayload = {
    categories: [
      {
        id: 'cat-pizzas',
        name: 'Pizzas Especiais',
        items: [
          {
            id: 'dish-fatia',
            name: 'Pizza fatia + Refri 200 ml',
            description: '<b>Fatia</b> saborosa <script>alert(1)</script> ' + 'a'.repeat(320),
            price: 9.9,
            status: 'AVAILABLE',
            imagePath: 'https://static.ifood-static.com.br/image/upload/fatia.webp'
          },
          {
            id: 'dish-marguerita',
            name: '15. Marguerita',
            description: 'Mussarela, tomate e manjericão.',
            status: 'AVAILABLE',
            halfAndHalf: true,
            sizes: [
              { id: 'media', label: 'Média', price: 39.9 },
              { id: 'grande', label: 'Grande', price: 49.9 },
              { id: 'gigante', label: 'Gigante', price: 59.9 }
            ],
            extras: {
              label: 'Borda',
              choices: [
                { id: 'catupiry', label: 'Catupiry', price: 9.9, prices: { media: 990, grande: 1290, gigante: 1490 } },
                { id: 'cheddar', label: 'Cheddar', price: 9.9 }
              ]
            },
            imagePath: 'https://cdn-inseguro.example.com/foto.webp'
          },
          {
            id: 'dish-pausado',
            name: 'Pizza Sazonal',
            description: 'Fora de temporada.',
            price: 55.0,
            status: 'PAUSED'
          }
        ]
      }
    ]
  };

  const normalized = adapter.normalizeCatalog(rawPayload, {
    merchantId: MERCHANT_ID,
    storeUrl: STORE_URL,
    syncedAt: '2027-01-01T18:00:00.000Z'
  });

  validateNormalizedCatalog(normalized, 'ifood');
  assert.equal(normalized.provider, 'ifood');
  assert.equal(normalized.merchantId, MERCHANT_ID);

  const [simple, pizza, paused] = normalized.categories[0].items;
  assert.equal(simple.priceCents, 990);
  assert.equal(simple.active, true);
  assert.ok(!simple.description.includes('<script>'));
  assert.ok(simple.description.length <= 280);
  assert.equal(simple.sourceImageUrl, 'https://static.ifood-static.com.br/image/upload/fatia.webp');
  assert.equal(simple.imageUrl, undefined);
  assert.equal(simple.externalRef.externalItemUrl, `${STORE_URL}?prato=dish-fatia`);

  assert.equal(pizza.halfAndHalf, true);
  assert.equal(pizza.sizes.length, 3);
  assert.equal(pizza.priceCents, 3990);
  assert.equal(pizza.extras.label, 'Borda');
  assert.equal(pizza.extras.choices[0].prices.grande, 1290);
  assert.equal(pizza.sourceImageUrl, undefined);
  assert.ok(normalized.warnings.some((w) => w.code === 'IMAGE_URL_DISCARDED'));

  assert.equal(paused.active, false);
});

test('iFood: reimportação idempotente sem duplicar e conflitos protegidos exigem confirmação', () => {
  const adapter = createIfoodAdapter({ fetchImpl: async () => jsonResponse({}) });
  const incoming1 = adapter.normalizeCatalog({
    categories: [
      {
        id: 'cat-pizzas',
        name: 'Pizzas',
        items: [
          { id: 'dish-01', name: '01. Alho e Óleo', description: 'Alho e mussarela.', price: 39.9, status: 'AVAILABLE' },
          { id: 'dish-02', name: '02. Calabresa', description: 'Calabresa e cebola.', price: 42.0, status: 'AVAILABLE' }
        ]
      }
    ]
  }, { merchantId: MERCHANT_ID, storeUrl: STORE_URL, syncedAt: '2027-01-01T18:00:00.000Z' });

  const initialDraft = draftBase();
  const plan1 = planCatalogSync(initialDraft, incoming1);
  assert.equal(plan1.summary.addedItems, 2);
  assert.equal(plan1.summary.conflicts, 0);

  const afterFirst = applyCatalogSyncPlan(initialDraft, plan1);
  assert.equal(initialDraft.categories.length, 0); // imutabilidade preservada
  assert.equal(afterFirst.categories[0].items.length, 2);
  assert.equal(afterFirst.publishedAt, undefined);
  validateDraftContent(afterFirst);

  // Reimportação idêntica não duplica nem altera itens
  const planRepeat = planCatalogSync(afterFirst, incoming1);
  assert.equal(planRepeat.summary.addedItems, 0);
  assert.equal(planRepeat.summary.updatedItems, 0);
  assert.equal(planRepeat.summary.unchangedItems, 2);
  const afterRepeat = applyCatalogSyncPlan(afterFirst, planRepeat);
  assert.equal(afterRepeat.categories[0].items.length, 2);

  // Protege preço do item 01 e altera preço dos dois itens na origem
  afterRepeat.categories[0].items[0].externalProtectedFields = ['priceCents'];
  const incoming2 = adapter.normalizeCatalog({
    categories: [
      {
        id: 'cat-pizzas',
        name: 'Pizzas',
        items: [
          { id: 'dish-01', name: '01. Alho e Óleo', description: 'Alho e mussarela.', price: 45.9, status: 'AVAILABLE' },
          { id: 'dish-02', name: '02. Calabresa', description: 'Calabresa e cebola.', price: 44.0, status: 'AVAILABLE' }
        ]
      }
    ]
  }, { merchantId: MERCHANT_ID, storeUrl: STORE_URL, syncedAt: '2027-01-01T19:00:00.000Z' });

  const planConflict = planCatalogSync(afterRepeat, incoming2);
  assert.equal(planConflict.summary.conflicts, 1);
  assert.equal(planConflict.summary.updatedItems, 1);
  assert.equal(planConflict.conflicts[0].field, 'priceCents');
  assert.equal(planConflict.conflicts[0].previousValue, 3990);
  assert.equal(planConflict.conflicts[0].nextValue, 4590);

  // Sem confirmação, preço protegido não é sobrescrito
  const withoutConfirm = applyCatalogSyncPlan(afterRepeat, planConflict);
  assert.equal(withoutConfirm.categories[0].items[0].priceCents, 3990);
  assert.equal(withoutConfirm.categories[0].items[1].priceCents, 4400);

  // Com confirmação explícita, aplica o novo preço protegido
  const withConfirm = applyCatalogSyncPlan(afterRepeat, planConflict, {
    acceptConflicts: [planConflict.conflicts[0].conflictId]
  });
  assert.equal(withConfirm.categories[0].items[0].priceCents, 4590);
});

test('iFood: falhas 401, 429 e 500 são sanitizadas sem jamais vazar segredos ou tokens', async () => {
  for (const [status, expectedCode, expectedRetryable] of [
    [401, 'IFOOD_UNAUTHORIZED', false],
    [429, 'IFOOD_RATE_LIMITED', true],
    [500, 'IFOOD_UNAVAILABLE', true]
  ]) {
    const adapter = createIfoodAdapter({
      fetchImpl: async () => new Response(
        JSON.stringify({ error: `Falha com token ${TOKEN_FICTICIO} e segredo ${SEGREDO_FICTICIO}` }),
        { status, headers: { 'content-type': 'application/json' } }
      )
    });
    await assert.rejects(
      adapter.fetchCatalog({ accessToken: TOKEN_FICTICIO, merchantId: MERCHANT_ID }),
      (err) => {
        assert.ok(err instanceof IfoodApiError);
        assert.equal(err.code, expectedCode);
        assert.equal(err.retryable, expectedRetryable);
        assert.ok(!err.message.includes(TOKEN_FICTICIO));
        assert.ok(!err.message.includes(SEGREDO_FICTICIO));
        return true;
      }
    );
  }
});

test('Mídia segura e SSRF: bloqueia IPs privados, localhost, redirects inseguros e impõe WebP <= 200 KB', async () => {
  const blockedUrls = [
    'http://static.ifood-static.com.br/foto.webp',
    'https://user:pass@static.ifood-static.com.br/foto.webp',
    'https://static.ifood-static.com.br:443/foto.webp',
    'https://static.ifood-static.com.br:8443/foto.webp',
    'https://localhost/foto.webp',
    'https://interno.local/foto.webp',
    'https://servico.internal/foto.webp',
    'https://127.0.0.1/foto.webp',
    'https://10.0.0.1/foto.webp',
    'https://172.16.5.4/foto.webp',
    'https://192.168.1.10/foto.webp',
    'https://169.254.169.254/latest/meta-data',
    'https://100.64.0.1/foto.webp',
    'https://0.0.0.0/foto.webp',
    'https://[::1]/foto.webp',
    'https://[fc00::1]/foto.webp',
    'https://[fe80::1]/foto.webp',
    'https://[::ffff:127.0.0.1]/foto.webp',
    'https://static.ifood-static.com.br.atacante.example/foto.webp'
  ];
  for (const url of blockedUrls) {
    assert.equal(validateExternalImageUrl(url).ok, false, `Deveria bloquear: ${url}`);
  }

  assert.equal(validateExternalImageUrl('https://static.ifood-static.com.br/img/pizza.webp').ok, true);

  // Redirect inseguro recusado sem seguir o destino
  const storage = makeMemoryStorage();
  const redirectResult = await ingestExternalImage({
    url: 'https://static.ifood-static.com.br/img/pizza.webp',
    provider: 'ifood',
    siteId: SITE_ID,
    itemId: 'pizza-1',
    storageAdapter: storage.adapter,
    fetchImpl: async (_url, init) => {
      assert.equal(init.redirect, 'manual');
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secreto' } });
    }
  });
  assert.equal(redirectResult.ok, false);
  assert.equal(redirectResult.warning.code, 'IMAGE_REDIRECT_REFUSED');
  assert.equal(storage.saved.size, 0);

  // WebP válido <= 200 KB salvo em origem própria
  const okResult = await ingestExternalImage({
    url: 'https://static.ifood-static.com.br/img/pizza.webp',
    provider: 'ifood',
    siteId: SITE_ID,
    itemId: 'pizza-ok',
    storageAdapter: storage.adapter,
    fetchImpl: async () => new Response(makeWebpBytes(512), { status: 200, headers: { 'content-type': 'image/webp' } })
  });
  assert.equal(okResult.ok, true);
  assert.match(okResult.imageUrl, /^\/media\/catalog\//);
  assert.equal(okResult.contentType, 'image/webp');
  assert.ok(okResult.bytes <= DEFAULT_MAX_WEBP_BYTES);

  // WebP > 200 KB recusado com aviso (sem derrubar importação)
  const bigResult = await ingestExternalImage({
    url: 'https://static.ifood-static.com.br/img/grande.webp',
    provider: 'ifood',
    siteId: SITE_ID,
    itemId: 'pizza-grande',
    storageAdapter: storage.adapter,
    fetchImpl: async () => new Response(makeWebpBytes(DEFAULT_MAX_WEBP_BYTES + 1), {
      status: 200,
      headers: { 'content-type': 'image/webp' }
    })
  });
  assert.equal(bigResult.ok, false);
  assert.equal(bigResult.warning.code, 'IMAGE_TOO_LARGE');

  // JPEG sem conversor retorna aviso; com convertToWebp converte e salva WebP próprio
  const noConv = await ingestExternalImage({
    url: 'https://static.ifood-static.com.br/img/foto.jpg',
    provider: 'ifood',
    siteId: SITE_ID,
    itemId: 'pizza-jpg',
    storageAdapter: storage.adapter,
    fetchImpl: async () => new Response(makeJpegBytes(), { status: 200, headers: { 'content-type': 'image/jpeg' } })
  });
  assert.equal(noConv.ok, false);
  assert.equal(noConv.warning.code, 'IMAGE_NOT_WEBP');

  const withConv = await ingestExternalImage({
    url: 'https://static.ifood-static.com.br/img/foto.jpg',
    provider: 'ifood',
    siteId: SITE_ID,
    itemId: 'pizza-jpg-conv',
    storageAdapter: storage.adapter,
    fetchImpl: async () => new Response(makeJpegBytes(), { status: 200, headers: { 'content-type': 'image/jpeg' } }),
    convertToWebp: async () => makeWebpBytes(256)
  });
  assert.equal(withConv.ok, true);
  assert.equal(withConv.contentType, 'image/webp');

  // Recusa storageAdapter que tente devolver CDN externa do parceiro (img-src 'self')
  const leakyStorage = makeMemoryStorage('https://static.ifood-static.com.br');
  const leakyResult = await ingestExternalImage({
    url: 'https://static.ifood-static.com.br/img/pizza.webp',
    provider: 'ifood',
    siteId: SITE_ID,
    itemId: 'pizza-leak',
    storageAdapter: leakyStorage.adapter,
    fetchImpl: async () => new Response(makeWebpBytes(128), { status: 200, headers: { 'content-type': 'image/webp' } })
  });
  assert.equal(leakyResult.ok, false);
  assert.equal(leakyResult.warning.code, 'MEDIA_UPLOAD_FAILED');
});
