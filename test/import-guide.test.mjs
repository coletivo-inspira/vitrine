import test from 'node:test';
import assert from 'node:assert/strict';
import { integrationUnavailable, sharedIfoodStore, prepareIfoodLink, previewIfoodItems } from '../web/portal/import-guide.mjs';
import { parseImportCatalogCSV } from '../web/portal/csv-catalog.js';
import { readFileSync } from 'node:fs';

test('iFood exige domínio legítimo e preserva o rascunho e as preferências até confirmar', () => {
  const draft = { deliveryPlatforms: { ifood: { enabled: true, preferredForCheckout: true, storeUrl: 'https://ifood.com.br/antiga' }, food99: 'https://food.99app.com/loja' } };
  for (const bad of ['https://www.ifood.com.br/delivery/cidade/loja/123', 'https://www.ifood.com.br/delivery/cidade/loja', 'https://www.ifood.com.br/qualquer', 'https://ifood.com.br.exemplo.org/x', 'https://ifood.com.br@evil.org/loja', 'http://ifood.com.br/x', 'https://ifood.com.br/']) {
    assert.equal(prepareIfoodLink(draft, bad), null);
  }
  const next = prepareIfoodLink(draft, ' www.ifood.com.br/delivery/belo-horizonte-mg/minha-loja/8f67d3bb-0d15-45b0-88c3-67c68183ad29 ');
  assert.equal(next.deliveryPlatforms.ifood.storeUrl, 'https://www.ifood.com.br/delivery/belo-horizonte-mg/minha-loja/8f67d3bb-0d15-45b0-88c3-67c68183ad29');
  assert.equal(next.deliveryPlatforms.ifood.preferredForCheckout, true);
  assert.equal(next.deliveryPlatforms.food99, draft.deliveryPlatforms.food99);
  assert.equal(draft.deliveryPlatforms.ifood.storeUrl, 'https://ifood.com.br/antiga');
});

test('Modelo CSV aceita acentos e rejeita linhas desalinhadas ou cabeçalhos ambíguos', () => {
  const header = 'Categoria;Nome;Descrição;Preço;Quantidade mínima;Ativo';
  const parsed = parseImportCatalogCSV(header + '\nDoces;Açaí;;9,90;1;sim\nDoces;Pudim;;9;90;1;sim');
  assert.equal(parsed.validRows.length, 1);
  assert.equal(parsed.validRows[0].priceCents, 990);
  assert.match(parsed.errors[0], /Linha 3.*colunas/);
  assert.match(parseImportCatalogCSV(header + ';nome').errors[0], /repetida/);
});

test('Arquivo do iFood importa itens novos e preserva alterações protegidas', () => {
  const draft = { categories: [{ name: 'Doces', id: 'c', items: [{ id: 'p', externalProtectedFields: ['priceCents'], name: 'Pudim', priceCents: 900 }] }] };
  const preview = previewIfoodItems(draft, 'categoria;nome;preco\nDoces;Pudim;12,00\nDoces;Bolo;6,00');
  assert.equal(preview.count, 1);
  assert.equal(preview.candidate.categories[0].items[0].priceCents, 900);
  assert.equal(preview.candidate.categories[0].items[1].priceCents, 600);
  assert.equal(draft.categories[0].items.length, 1);
});

test('Itens oferece importação guiada e exportação antes da lista', () => {
  const html = readFileSync(new URL('../web/portal/index.html', import.meta.url), 'utf8');
  const top = html.slice(html.indexOf('id="panel-itens"'), html.indexOf('id="items-container"'));
  for (const id of ['csv-upload-btn', 'csv-export-btn', 'import-guide', 'csv-download-primary-link', 'ifood-store-url', 'csv-apply-btn']) {
    assert.ok(top.includes('id="' + id + '"'), id);
  }
  assert.ok(!html.slice(html.indexOf('id="items-container"')).includes('id="csv-upload-btn"'));
});

test('CSV exportado volta com a foto da categoria ao substituir itens', async () => {
  const { applyCSVToCatalog, exportCatalogToCSV } = await import('../web/portal/csv-catalog.js');
  const category = { name: 'Cafés', imageUrl: 'https://example.org/cafe.webp', items: [{ name: 'Café; duplo', priceCents: 650 }] };
  const draft = { categories: [category] };
  const parsed = parseImportCatalogCSV(exportCatalogToCSV(draft));
  assert.deepEqual(parsed.errors, []);
  const next = applyCSVToCatalog(draft, parsed.validRows, 'replace');
  assert.equal(next.categories[0].imageUrl, category.imageUrl);
  assert.equal(next.categories[0].items[0].name, 'Café; duplo');
  assert.equal(next.categories[0].items[0].priceCents, 650);
});

test('Prévia oficial lê apenas a loja conectada e não aplica nem publica itens', async () => {
  const { handleIntegrationRoute, matchIntegrationRoute } = await import('../src/integrations/routes.mjs');
  const { sealIntegrationSecret } = await import('../src/integrations/crypto.mjs');
  const env = { SUPABASE_SERVICE_ROLE_KEY: 'test', IFOOD_INTEGRATION_ENABLED: 'true', IFOOD_CLIENT_ID: 'abc',
    IFOOD_CLIENT_SECRET: 'test', INTEGRATIONS_ENCRYPTION_KEY: 'local'.repeat(8) };
  const context = { siteId: 'site', provider: 'ifood', externalAccountId: 'loja' };
  const sealed = await sealIntegrationSecret('test-only', context, env);
  const url = new URL('https://example.org/api/sites/site/integrations/ifood/preview');
  let reads = 0;
  const preview = merchantId => handleIntegrationRoute({
    route: matchIntegrationRoute(url.pathname), url, method: 'POST', env,
    request: new Request(url, {method: 'POST', body: JSON.stringify({merchantId})}),
    store: { readSiteIntegrations() {}, getSite: async () => ({role: 'owner'}),
      readSiteIntegrationCredentials: async () => ({...context, accessTokenCiphertext: sealed.ciphertext}) },
    deps: { resolveUser: async () => ({id:'owner'}), catalogSync: () => assert.fail('Não aplicar'),
      adapterFor: () => ({fetchCatalog: async () => {
        reads++;
        return {categories:[{name:'Bebidas', items:[{name:'Suco', priceCents:850, active:true, internal:'privado', sizes:[{id:'p',label:'Pequeno',priceCents:850},{id:'g',label:'Grande',priceCents:1100}]}]}]};
      }}) }
  });
  await assert.rejects(preview('outra'), {code:'IFOOD_STORE_MISMATCH'});
  assert.equal(reads, 0);
  const response = await preview('loja');
  const data = await response.text();
  assert.ok(!data.includes('privado'));
  assert.equal(JSON.parse(data).categories[0].items[0].sizes[1].priceCents, 1100);
  assert.equal(previewIfoodItems({categories:[]}, data).candidate.categories[0].items[0].priceCents, 850);
});

test('exportCatalogToJSON exclui entregadores privados e preserva categorias e itens', async () => {
  const { exportCatalogToJSON } = await import('../web/portal/csv-catalog.js');
  const raw = exportCatalogToJSON({
    catalogType: 'products',
    deliveryCouriers: [{ name: 'João', whatsapp: '5511999990000' }],
    categories: [{ id: 'c1', name: 'Pizzas', items: [{ id: 'i1', name: 'Margherita', priceCents: 4800 }] }]
  });
  assert.ok(!raw.includes('deliveryCouriers'));
  assert.ok(!raw.includes('5511999990000'));
  const parsed = JSON.parse(raw);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.categories[0].items[0].name, 'Margherita');
});

test('CSV detecta troca entre planilha-modelo de serviços e produtos e rejeita colunas extras', () => {
  const servicesCsv = 'categoria;nome;descricao;preco;duracao_min;ativo\nCabelo;Corte;;40,00;30;sim';
  const mismatch = parseImportCatalogCSV(servicesCsv, 'products');
  assert.match(mismatch.errors[0], /duracao_min/);
  const productsCsv = 'categoria;nome;descricao;preco;quantidade_minima;ativo\nPizzas;Mussarela;;45,00;1;sim';
  const mismatch2 = parseImportCatalogCSV(productsCsv, 'booking');
  assert.match(mismatch2.errors[0], /quantidade_minima/);
  const extraCsv = 'categoria;nome;descricao;preco;quantidade_minima;ativo;extra_x\nPizzas;Mussarela;;45,00;1;sim;1';
  const extra = parseImportCatalogCSV(extraCsv, 'products');
  assert.match(extra.errors[0], /extra_x/);
});

test('Novas planilhas-modelo existem com BOM UTF-8 e cabeçalho válido', () => {
  for (const [name, type] of [['modelo-alimentacao.csv', 'products'], ['modelo-orcamento.csv', 'quote']]) {
    const raw = readFileSync(new URL('../web/portal/' + name, import.meta.url));
    assert.equal(raw[0], 0xEF, name + ' BOM');
    assert.equal(raw[1], 0xBB, name + ' BOM');
    assert.equal(raw[2], 0xBF, name + ' BOM');
    const text = raw.toString('utf8');
    const parsed = parseImportCatalogCSV(text, type);
    assert.deepEqual(parsed.errors, [], name + ' sem erros');
    assert.ok(parsed.validRows.length >= 2, name + ' exemplos');
  }
});

test('iFood aceita compartilhamento com texto e descarta rastreamento sem abrir URLs ambíguas', () => {
  const url = 'https://www.ifood.com.br/delivery/bh-mg/loja/8f67d3bb-0d15-45b0-88c3-67c68183ad29';
  assert.equal(sharedIfoodStore('Olha essa loja!\n' + url + '?utm_source=share\nConfira!').url, url);
  assert.equal(sharedIfoodStore(url).url, url);
  for (const bad of [url + ' ' + url, url.replace('.br/', '.br.exemplo.com/'), 'https://evil.org/?next=' + url,
    'https://www.ifood.com.br/', 'http://ifood.com.br/loja', 'sem link']) {
    assert.equal(sharedIfoodStore(bad), null);
  }
});

test('atalho público do iFood vem antes do campo e mantém a Vitrine aberta', () => {
  const html = readFileSync(new URL('../web/portal/index.html', import.meta.url), 'utf8');
  const guide = html.slice(html.indexOf('id="ifood-guide"'), html.indexOf('id="ifood-store-url"'));
  assert.ok(guide.includes('href="https://www.ifood.com.br/" target="_blank" rel="noopener noreferrer"'));
  assert.match(guide, /Compartilhar → Copiar link/);
});

test('mensagem compartilhada no iPhone permite recuperar a loja sem editar o identificador', () => {
  const url = 'https://www.ifood.com.br/delivery/rio-de-janeiro-rj/pizza-teste/8f67d3bb-0d15-45b0-88c3-67c68183ad29';
  assert.equal(sharedIfoodStore('Favoritos. Pizza Teste  ' + url + '?utm_medium=share').url, url);
});

test('indisponibilidade da integração é diferente de falha de autorização', () => {
  assert.ok(integrationUnavailable({ code: 'INTEGRATION_UNAVAILABLE' }));
  assert.ok(integrationUnavailable(new Error('As integrações externas não estão disponíveis neste ambiente.')));
  assert.equal(integrationUnavailable(new Error('Conecte a conta')), false);
});
