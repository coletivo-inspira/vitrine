import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CATALOG_FILTERS,
  applyBulkDelete,
  applyBulkMoveCategory,
  applyBulkVisibility,
  applyCategoryVisibility,
  computeRangeSelection,
  filterCatalogCategories,
  hasActiveCatalogFilters,
  itemHasPhoto,
  itemMatchesCatalogFilters
} from '../web/portal/catalog-bulk-controls.mjs';

function sampleCategories() {
  return [
    {
      id: 'cat-1',
      name: 'Especialidades da casa',
      items: [
        { id: 'i1', name: 'Lasanha', active: false, imageUrl: '' },
        { id: 'i2', name: 'Mexidão', active: true, imageUrl: 'https://cdn.example/mexidao.webp' },
        { id: 'i3', name: 'Picanha', active: true, availability: 'soon', imageUrl: 'https://cdn.example/picanha.webp' }
      ]
    },
    {
      id: 'cat-2',
      name: 'Bebidas',
      items: [
        { id: 'i4', name: 'Suco de laranja', active: false, available: false }
      ]
    },
    {
      id: 'cat-3',
      name: 'Sobremesas',
      items: []
    }
  ];
}

test('filtros combináveis filtram por visibilidade, foto e disponibilidade e ocultam categorias vazias', () => {
  const categories = sampleCategories();

  assert.equal(hasActiveCatalogFilters(DEFAULT_CATALOG_FILTERS), false);
  const all = filterCatalogCategories(categories, DEFAULT_CATALOG_FILTERS);
  assert.equal(all.totalItems, 4);
  assert.equal(all.visibleItems, 4);
  assert.equal(all.entries.length, 3); // preserva categoria vazia sem filtro

  // Ocultos
  const hidden = filterCatalogCategories(categories, { ...DEFAULT_CATALOG_FILTERS, visibility: 'hidden' });
  assert.equal(hidden.hasFilters, true);
  assert.equal(hidden.visibleItems, 2);
  assert.deepEqual(hidden.entries.map((e) => e.category.id), ['cat-1', 'cat-2']);
  assert.deepEqual(hidden.entries.flatMap((e) => e.items.map((x) => x.item.id)), ['i1', 'i4']);

  // Visíveis + Com foto + Em breve
  const soonWithPhoto = filterCatalogCategories(categories, {
    visibility: 'visible',
    photo: 'with-photo',
    availability: 'soon'
  });
  assert.equal(soonWithPhoto.visibleItems, 1);
  assert.deepEqual(soonWithPhoto.entries.map((e) => e.category.id), ['cat-1']);
  assert.equal(soonWithPhoto.entries[0].items[0].item.id, 'i3');

  // Sem foto + Disponível -> 0 resultados (todas as categorias ocultadas)
  const none = filterCatalogCategories(categories, {
    visibility: 'visible',
    photo: 'without-photo',
    availability: 'available'
  });
  assert.equal(none.visibleItems, 0);
  assert.equal(none.entries.length, 0);

  assert.equal(itemHasPhoto({ imageUrl: ' https://img.test/a.webp ' }), true);
  assert.equal(itemHasPhoto({ imageUrl: '   ' }), false);
  assert.equal(itemMatchesCatalogFilters(categories[0].items[1], { visibility: 'visible', photo: 'with-photo', availability: 'available' }), true);
});

test('computeRangeSelection calcula intervalo em ambas as direções para Shift + Clique', () => {
  const ordered = ['i1', 'i2', 'i3', 'i4'];
  assert.deepEqual(computeRangeSelection(ordered, 'i1', 'i3'), ['i1', 'i2', 'i3']);
  assert.deepEqual(computeRangeSelection(ordered, 'i4', 'i2'), ['i2', 'i3', 'i4']);
  assert.deepEqual(computeRangeSelection(ordered, null, 'i2'), ['i2']);
  assert.deepEqual(computeRangeSelection(ordered, 'i1', 'nao-existe'), []);
});

test('applyBulkVisibility e applyCategoryVisibility atualizam rascunho atomicamente sem perder selo Em breve', () => {
  const categories = sampleCategories();

  // Tornar visíveis: i1 (oculto), i3 (em breve já visível), i4 (oculto com available: false)
  const showRes = applyBulkVisibility(categories, new Set(['i1', 'i3', 'i4']), 'visible');
  assert.equal(showRes.changedCount, 2);
  assert.equal(categories[0].items[0].active, true);
  assert.equal(categories[0].items[2].availability, 'soon');
  assert.equal(categories[1].items[0].active, true);
  assert.equal(categories[1].items[0].available, true);

  // Ocultar todos os itens da categoria cat-1
  const hideCatRes = applyCategoryVisibility(categories[0], 'hidden');
  assert.equal(hideCatRes.changedCount, 3);
  assert.ok(categories[0].items.every((item) => item.active === false));

  // Reativar todos da categoria cat-1
  const showCatRes = applyCategoryVisibility(categories[0], 'visible');
  assert.equal(showCatRes.changedCount, 3);
  assert.ok(categories[0].items.every((item) => item.active === true));
});

test('applyBulkMoveCategory move itens preservando ordem e applyBulkDelete remove selecionados', () => {
  const categories = sampleCategories();

  const moveRes = applyBulkMoveCategory(categories, new Set(['i1', 'i3', 'i4']), 'cat-3');
  assert.equal(moveRes.movedCount, 3);
  assert.deepEqual(categories[0].items.map((i) => i.id), ['i2']);
  assert.deepEqual(categories[1].items.map((i) => i.id), []);
  assert.deepEqual(categories[2].items.map((i) => i.id), ['i1', 'i3', 'i4']);

  const delRes = applyBulkDelete(categories, new Set(['i2', 'i3']));
  assert.equal(delRes.deletedCount, 2);
  assert.deepEqual(categories[0].items.map((i) => i.id), []);
  assert.deepEqual(categories[2].items.map((i) => i.id), ['i1', 'i4']);
});
