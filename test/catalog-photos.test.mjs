import test from 'node:test';
import assert from 'node:assert/strict';
import { parseImportCatalogCSV, applyCSVToCatalog, exportCatalogToCSV } from '../web/portal/csv-catalog.js';

const url = 'https://storage.googleapis.com/prod-cardapio-web/uploads/item/image/123/thumb_foto.jpg';
const header = 'categoria,nome,descricao,preco_atual,preco_numerico,preco_original,informacoes_adicionais,url_imagem,origem';
const line = `Pratos,Lasanha,Frango,"R$ 25,90",25.90,,,${url},https://app.cardapioweb.com/loja`;
test('Cardápio Web mantém foto, preço e categoria do prato repetido em Mais pedidos', () => {
  const parsed = parseImportCatalogCSV([header, line.replace('Pratos','Mais pedidos'), line].join('\n'));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.validRows.length, 1);
  const draft = applyCSVToCatalog({}, parsed.validRows);
  const item = draft.categories[0].items[0];
  assert.equal(draft.categories[0].name, 'Pratos');
  assert.equal(item.priceCents, 2590);
  assert.equal(item.minQuantity, 1);
  assert.equal(item.active, true);
  assert.equal(item.imageUrl, url);
  assert.equal(parseImportCatalogCSV(exportCatalogToCSV(draft)).validRows[0].imageUrl, url);
});
test('Serviços aceitam foto opcional e recusam endereços fora das origens suportadas', () => {
  const csv = 'categoria;nome;descricao;preco;duracao_min;ativo;url_imagem\nCabelo;Corte;;40,00;30;sim;';
  assert.equal(parseImportCatalogCSV(csv + url, 'booking').validRows[0]?.imageUrl, url);
  for (const bad of ['javascript:alert(1)', 'https://storage.googleapis.com/outro/a.jpg', 'http://localhost/img.jpg']) {
    assert.match(parseImportCatalogCSV(csv + bad, 'booking').errors[0], /url_imagem/);
  }
});

test('Importação online usa a URL devolvida pela biblioteca, sem repetir uploads após uma falha', async () => {
  const { storeCatalogPhotos } = await import('../web/portal/catalog-photos.mjs');
  const first = { id:'a', name:'A', imageUrl:url };
  const other = { id:'b', name:'B', imageUrl:url + '2' };
  const cache = new Map();
  const library = 'https://qawlpsrfewosxsfgmmpm.supabase.co/storage/v1/object/public/catalog-images/site/';
  const jobs = [first, other];
  let calls = 0;
  const upload = async (_, id) => {
    calls++;
    if (id === 'b' && calls === 2) throw Error('sem rede');
    return library + id + '.webp';
  };
  await assert.rejects(storeCatalogPhotos(jobs, upload, cache), /B/);
  assert.equal(first.imageUrl, url);
  await storeCatalogPhotos(jobs, upload, cache);
  assert.equal(calls, 3);
  assert.equal(first.imageUrl, library + 'a.webp');
  assert.equal(other.imageUrl, library + 'b.webp');
});
