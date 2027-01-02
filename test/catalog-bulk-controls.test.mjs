import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CATALOG_FILTERS,
  applyBulkDelete,
  applyBulkMoveCategory,
  applyBulkVisibility,
  applyCategoryVisibility,
  computeRangeSelection,
  createBulkActionBar,
  createCatalogFilterToolbar,
  createCategoryActionsMenu,
  filterCatalogCategories,
  retainVisibleSelection,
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

test('reexibir ocultos filtrados por foto e disponibilidade preserva o selo e os demais itens', () => {
  const categories = sampleCategories();
  applyCategoryVisibility(categories[0], 'hidden');
  const filters = { visibility: 'hidden', photo: 'with-photo', availability: 'soon' };
  const { entries } = filterCatalogCategories(categories, filters);
  const ids = entries.flatMap(entry => entry.items.map(({ item }) => item.id));
  assert.deepEqual(ids, ['i3']);
  assert.equal(applyBulkVisibility(categories, ids, 'visible').changedCount, 1);
  assert.equal(filterCatalogCategories(categories, filters).visibleItems, 0);
  assert.equal(categories[0].items[2].availability, 'soon');
  assert.equal(filterCatalogCategories(categories, { ...filters, availability: 'available' }).visibleItems, 1);
  assert.equal(filterCatalogCategories(categories, { visibility: 'hidden' }).visibleItems, 3);
});

test('trocar filtros protege itens fora do resultado e descarta a âncora de Shift oculta', () => {
  const categories = sampleCategories();
  const selected = new Set(['i1', 'i2', 'i4']);
  const { entries } = filterCatalogCategories(categories, { visibility: 'hidden' });
  const ids = entries.flatMap(entry => entry.items.map(({ item }) => item.id));
  assert.equal(retainVisibleSelection(selected, 'i2', ids), null);
  assert.equal(retainVisibleSelection(selected, 'i4', ids), 'i4');
  assert.equal(applyBulkDelete(categories, selected).deletedCount, 2);
  assert.deepEqual(categories[0].items.map(item => item.id), ['i2', 'i3']);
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

test('casos de borda em lote: destino inexistente, seleção vazia e categoria sem lista de itens', () => {
  const categories = sampleCategories();
  categories.push({ id: 'cat-sem-items', name: 'Sem array' });

  const missingTarget = applyBulkMoveCategory(categories, new Set(['i1']), 'inexistente');
  assert.equal(missingTarget.movedCount, 0);
  assert.equal(missingTarget.targetCategory, null);

  const sameTarget = applyBulkMoveCategory(categories, new Set(['i1', 'i2']), 'cat-1');
  assert.equal(sameTarget.movedCount, 0);
  assert.deepEqual(categories[0].items.map((i) => i.id), ['i1', 'i2', 'i3']);

  const moveIntoMissingArray = applyBulkMoveCategory(categories, new Set(['i4']), 'cat-sem-items');
  assert.equal(moveIntoMissingArray.movedCount, 1);
  assert.deepEqual(categories[3].items.map((i) => i.id), ['i4']);

  assert.equal(applyBulkVisibility(categories, new Set(), 'hidden').changedCount, 0);
  assert.equal(applyCategoryVisibility(null, 'hidden').changedCount, 0);
  assert.equal(applyBulkDelete(categories, new Set(['nao-existe'])).deletedCount, 0);
});

function createFakeDoc() {
  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.id = '';
      this.type = '';
      this.textContent = '';
      this.innerHTML = '';
      this.title = '';
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.listeners = new Map();
      this.parentNode = null;
      this.options = [];
      this.selectedIndex = 0;
      this.value = '';
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) { nodes.forEach((n) => this.appendChild(n)); }
    add(option) {
      this.options.push(option);
      this.appendChild(option);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchClick(event = {}) {
      let stopped = false;
      const evt = {
        ...event,
        target: this,
        stopPropagation() { stopped = true; }
      };
      let node = this;
      while (node && !stopped) {
        for (const fn of node.listeners.get('click') || []) fn(evt);
        node = node.parentNode;
      }
      return { stopped };
    }
    dispatchChange(value) {
      this.value = value;
      for (const fn of this.listeners.get('change') || []) fn({ target: this });
    }
  }
  return {
    createElement: (tag) => new FakeElement(tag),
    FakeOption: class FakeOption extends FakeElement {
      constructor(text, value) {
        super('option');
        this.text = text;
        this.textContent = text;
        this.value = value;
      }
    }
  };
}

test('createCategoryActionsMenu configura ARIA, desabilita ações sem itens e propaga clique ao menu', () => {
  const doc = createFakeDoc();
  let menuClicks = 0;
  let duplicateCalls = 0;

  const emptyCat = createCategoryActionsMenu({
    doc,
    category: { id: 'cat-vazia', name: 'Vazia' },
    hasItems: false,
    bindMenu: (_trigger, menu) => {
      menu.addEventListener('click', () => { menuClicks += 1; });
    },
    onDuplicate: () => { duplicateCalls += 1; }
  });

  assert.equal(emptyCat.trigger.getAttribute('aria-controls'), 'cat-menu-cat-vazia');
  assert.equal(emptyCat.menu.getAttribute('role'), 'menu');
  assert.equal(emptyCat.menu.hidden, true);
  const items = emptyCat.menu.children.filter((el) => el.getAttribute('role') === 'menuitem');
  assert.equal(items.length, 5);
  assert.equal(items[0].disabled, true);
  assert.equal(items[1].disabled, true);
  assert.equal(items[2].disabled, true);
  assert.equal(emptyCat.duplicateBtn.disabled, false);
  assert.equal(emptyCat.deleteBtn.disabled, false);

  const clickInfo = emptyCat.duplicateBtn.dispatchClick();
  assert.equal(duplicateCalls, 1);
  assert.equal(clickInfo.stopped, false);
  assert.equal(menuClicks, 1);
});

test('createCatalogFilterToolbar e createBulkActionBar expõem rótulos acessíveis e ações corretas', () => {
  const doc = createFakeDoc();
  const prevOption = globalThis.Option;
  globalThis.Option = doc.FakeOption;
  try {
    const toolbar = createCatalogFilterToolbar({
      doc,
      filters: { visibility: 'hidden', photo: 'all', availability: 'all' },
      selectionMode: true,
      selectedIds: new Set(['i1']),
      visibleItemIds: ['i1', 'i4'],
      totalItems: 4
    });
    const topBtns = toolbar.children[0].children;
    assert.equal(topBtns[0].getAttribute('aria-pressed'), 'true');
    assert.equal(topBtns[1].textContent, 'Selecionar todos os filtrados (2)');
    assert.equal(topBtns[2].textContent, 'Limpar filtros');

    const moved = [];
    const bar = createBulkActionBar({
      doc,
      selectedCount: 1,
      categories: [
        { id: 'c1', name: 'Pizzas' },
        { id: 'c2', name: 'Bebidas' }
      ],
      onMoveToCategory: (targetId) => moved.push(targetId)
    });
    assert.equal(bar.getAttribute('role'), 'region');
    assert.equal(bar.children[0].children[0].textContent, '1 item selecionado');
    const moveSelect = bar.children[1].children.find((el) => el.tagName === 'SELECT');
    assert.ok(moveSelect);
    moveSelect.dispatchChange('c2');
    assert.deepEqual(moved, ['c2']);
    assert.equal(moveSelect.selectedIndex, 0);
  } finally {
    globalThis.Option = prevOption;
  }
});
