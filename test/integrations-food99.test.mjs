import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FOOD99_API_BASE,
  Food99ApiError,
  createFood99Adapter
} from '../src/integrations/adapters/food99.mjs';
import {
  assertCatalogImportAdapter,
  validateNormalizedCatalog
} from '../src/integrations/contracts.mjs';
import {
  applyCatalogSyncPlan,
  planCatalogSync
} from '../src/integrations/catalog-sync.mjs';
import {
  ingestExternalImage
} from '../src/integrations/media-ingest.mjs';
import {
  createIntegrationRegistry,
  isProviderLiveEnabled
} from '../src/integrations/registry.mjs';
import { validateDraftContent } from '../src/portal-validation.mjs';

const SITE_ID = '20000000-0000-0000-0000-000000000020';
const APP_SHOP_ID = 'shop-99-forno-minas';
const APP_SECRET_FICTICIO = 'SEGREDO-99FOOD-NAO-VAZAR-111';
const TOKEN_FICTICIO = 'TOKEN-99FOOD-NAO-VAZAR-222';
const REFRESH_FICTICIO = 'REFRESH-99FOOD-NAO-VAZAR-333';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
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

test('99Food: contrato do adaptador e fluxo OAuth vinculado a app_shop_id', async () => {
  const fetchImpl = async (url, init = {}) => {
    if (url === `${DEFAULT_FOOD99_API_BASE}/v1/auth/token`) {
      const payload = JSON.parse(init.body);
      assert.equal(payload.app_shop_id, APP_SHOP_ID);
      if (payload.grant_type === 'authorization_code') {
        assert.equal(payload.code, 'codigo-99-abc');
        return jsonResponse({
          errno: 0,
          data: {
            access_token: TOKEN_FICTICIO,
            refresh_token: REFRESH_FICTICIO,
            expires_in: 7200,
            app_shop_id: APP_SHOP_ID
          }
        });
      }
      if (payload.grant_type === 'refresh_token') {
        assert.equal(payload.refresh_token, REFRESH_FICTICIO);
        return jsonResponse({
          errno: 0,
          data: {
            access_token: 'TOKEN-99-RENOVADO',
            refresh_token: 'REFRESH-99-RENOVADO',
            expires_in: 7200,
            app_shop_id: APP_SHOP_ID
          }
        });
      }
    }
    throw new Error(`Endpoint inesperado no mock 99Food: ${url}`);
  };

  const adapter = createFood99Adapter({ fetchImpl });
  assertCatalogImportAdapter(adapter);

  const auth = await adapter.startAuth({
    appId: 'app-id-99',
    appShopId: APP_SHOP_ID,
    redirectUri: 'https://painel.inspira.dev.br/api/integrations/food99/callback',
    state: 'estado-aleatorio-seguro'
  });
  assert.equal(auth.appShopId, APP_SHOP_ID);
  assert.equal(auth.merchantId, APP_SHOP_ID);
  assert.equal(auth.oauthMode, 'shop_binding_oauth');
  assert.match(auth.authorizationUrl, /^https:\/\/open\.99app\.com\/oauth\/authorize\?/);
  assert.match(auth.authorizationUrl, /app_shop_id=shop-99-forno-minas/);

  const token = await adapter.completeAuth({
    appId: 'app-id-99',
    appSecret: APP_SECRET_FICTICIO,
    authorizationCode: 'codigo-99-abc',
    appShopId: APP_SHOP_ID
  });
  assert.equal(token.accessToken, TOKEN_FICTICIO);
  assert.equal(token.refreshToken, REFRESH_FICTICIO);

  const refreshed = await adapter.refreshAuth({
    appId: 'app-id-99',
    appSecret: APP_SECRET_FICTICIO,
    refreshToken: token.refreshToken,
    appShopId: APP_SHOP_ID
  });
  assert.equal(refreshed.accessToken, 'TOKEN-99-RENOVADO');
});

test('99Food: fetchCatalog e normalizeCatalog produzem contrato canônico completo', async () => {
  const fetchImpl = async (url, init = {}) => {
    assert.equal(url, `${DEFAULT_FOOD99_API_BASE}/v1/shop/menu?app_shop_id=${APP_SHOP_ID}`);
    assert.equal(init.headers?.authorization, `Bearer ${TOKEN_FICTICIO}`);
    return jsonResponse({
      errno: 0,
      data: {
        app_shop_id: APP_SHOP_ID,
        menus: [
          {
            category_id: 'menu-pizzas',
            name: 'Pizzas',
            items: [
              {
                app_item_id: 'item-99-calabresa',
                name: 'Pizza Calabresa',
                desc: 'Calabresa artesanal e cebola roxa.',
                sku_list: [
                  { sku_id: 'media', spec: 'Média', price: 32.9 },
                  { sku_id: 'grande', spec: 'Grande', price: 44.9 }
                ],
                extras: {
                  label: 'Borda',
                  choices: [{ id: 'catupiry', label: 'Catupiry', price: 10.0 }]
                },
                half_and_half: true,
                status: 1,
                pic_url: 'https://img.didiglobal.com/99food/calabresa.webp',
                item_url: 'https://food.99app.com/pt-BR/store/forno-de-minas/item-99-calabresa'
              },
              {
                app_item_id: 'item-99-pausado',
                name: 'Lasanha Especial',
                price_cents: 3890,
                status: 'SOLD_OUT',
                pic_url: 'https://dominio-externo.example.com/lasanha.webp'
              }
            ]
          }
        ]
      }
    });
  };

  const adapter = createFood99Adapter({ fetchImpl });
  const raw = await adapter.fetchCatalog({ accessToken: TOKEN_FICTICIO, appShopId: APP_SHOP_ID });
  const normalized = adapter.normalizeCatalog(raw, {
    appShopId: APP_SHOP_ID,
    syncedAt: '2027-01-01T18:30:00.000Z'
  });

  validateNormalizedCatalog(normalized, 'food99');
  assert.equal(normalized.provider, 'food99');
  assert.equal(normalized.merchantId, APP_SHOP_ID);

  const [pizza, pausada] = normalized.categories[0].items;
  assert.equal(pizza.externalRef.provider, 'food99');
  assert.equal(pizza.externalRef.merchantId, APP_SHOP_ID);
  assert.equal(pizza.externalRef.externalItemUrl, 'https://food.99app.com/pt-BR/store/forno-de-minas/item-99-calabresa');
  assert.equal(pizza.halfAndHalf, true);
  assert.equal(pizza.sizes.length, 2);
  assert.equal(pizza.priceCents, 3290);
  assert.equal(pizza.sourceImageUrl, 'https://img.didiglobal.com/99food/calabresa.webp');
  assert.equal(pizza.imageUrl, undefined);

  assert.equal(pausada.active, false);
  assert.equal(pausada.priceCents, 3890);
  assert.equal(pausada.sourceImageUrl, undefined);
  assert.ok(normalized.warnings.some((w) => w.code === 'IMAGE_URL_DISCARDED'));
});

test('99Food: falhas de autenticação, errno e mídia não expõem segredos nem derrubam importação', async () => {
  for (const [status, expectedCode] of [
    [401, 'FOOD99_UNAUTHORIZED'],
    [403, 'FOOD99_FORBIDDEN'],
    [429, 'FOOD99_RATE_LIMITED'],
    [502, 'FOOD99_UNAVAILABLE']
  ]) {
    const adapter = createFood99Adapter({
      fetchImpl: async () => jsonResponse(
        { error: `Erro com ${TOKEN_FICTICIO} e ${APP_SECRET_FICTICIO}` },
        status
      )
    });
    await assert.rejects(
      adapter.fetchCatalog({ accessToken: TOKEN_FICTICIO, appShopId: APP_SHOP_ID }),
      (err) => {
        assert.ok(err instanceof Food99ApiError);
        assert.equal(err.code, expectedCode);
        assert.ok(!err.message.includes(TOKEN_FICTICIO));
        assert.ok(!err.message.includes(APP_SECRET_FICTICIO));
        return true;
      }
    );
  }

  // Erro de negócio errno !== 0 com HTTP 200
  const adapterErrno = createFood99Adapter({
    fetchImpl: async () => jsonResponse({ errno: 10001, errmsg: `Token expirado ${TOKEN_FICTICIO}` }, 200)
  });
  await assert.rejects(
    adapterErrno.fetchCatalog({ accessToken: TOKEN_FICTICIO, appShopId: APP_SHOP_ID }),
    (err) => {
      assert.equal(err.code, 'FOOD99_UNAUTHORIZED');
      assert.ok(!err.message.includes(TOKEN_FICTICIO));
      return true;
    }
  );

  // Falha de mídia externa retorna aviso sem lançar exceção
  const imgResult = await ingestExternalImage({
    url: 'https://img.99app.com/foto.svg',
    provider: 'food99',
    siteId: SITE_ID,
    itemId: 'item-99-svg',
    storageAdapter: { async put() { return { url: '/media/ok.webp' }; } },
    fetchImpl: async () => new Response('<svg></svg>', { status: 200, headers: { 'content-type': 'image/svg+xml' } })
  });
  assert.equal(imgResult.ok, false);
  assert.equal(imgResult.warning.code, 'UNSUPPORTED_IMAGE_TYPE');
});

test('99Food: reimportação idempotente sem duplicar e trava de homologação antes de produção', () => {
  const adapter = createFood99Adapter({ fetchImpl: async () => jsonResponse({}) });
  const incoming = adapter.normalizeCatalog({
    data: {
      app_shop_id: APP_SHOP_ID,
      categories: [
        {
          category_id: 'cat-massas',
          name: 'Massas',
          items: [
            { app_item_id: 'm1', name: 'Lasanha Bolonhesa 750 g', price_cents: 2990, status: 1 }
          ]
        }
      ]
    }
  }, { appShopId: APP_SHOP_ID, syncedAt: '2027-01-01T18:30:00.000Z' });

  const plan1 = planCatalogSync(draftBase(), incoming);
  const draft1 = applyCatalogSyncPlan(draftBase(), plan1);
  assert.equal(draft1.categories[0].items.length, 1);
  validateDraftContent(draft1);

  const plan2 = planCatalogSync(draft1, incoming);
  assert.equal(plan2.summary.addedItems, 0);
  assert.equal(plan2.summary.updatedItems, 0);
  assert.equal(plan2.summary.unchangedItems, 1);

  // Registro e trava de homologação
  const registry = createIntegrationRegistry([adapter]);
  assert.equal(registry.has('food99'), true);
  assert.equal(registry.get('food99').provider, 'food99');

  const key = '0123456789abcdef0123456789abcdef';
  assert.equal(isProviderLiveEnabled('food99', {
    FOOD99_APP_ID: 'app-1',
    FOOD99_APP_SECRET: 'sec-1',
    INTEGRATIONS_ENCRYPTION_KEY: key
  }), false);
  assert.equal(isProviderLiveEnabled('food99', {
    FOOD99_INTEGRATION_ENABLED: 'false',
    FOOD99_APP_ID: 'app-1',
    FOOD99_APP_SECRET: 'sec-1',
    INTEGRATIONS_ENCRYPTION_KEY: key
  }), false);
  assert.equal(isProviderLiveEnabled('food99', {
    FOOD99_INTEGRATION_ENABLED: 'true',
    FOOD99_APP_ID: 'app-1',
    FOOD99_APP_SECRET: 'sec-1'
  }), false);
  assert.equal(isProviderLiveEnabled('food99', {
    FOOD99_INTEGRATION_ENABLED: 'true',
    FOOD99_APP_ID: 'app-1',
    FOOD99_APP_SECRET: 'sec-1',
    INTEGRATIONS_ENCRYPTION_KEY: key
  }), true);
});
