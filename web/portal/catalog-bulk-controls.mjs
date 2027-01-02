import {
  applyItemVisibilityState,
  isItemSoon,
  itemVisibilityState
} from '../assets/item-availability.mjs';

export function retainVisibleSelection(selectedIds, anchorId, visibleItemIds) {
  if (!selectedIds.size && !anchorId) return null;
  const visible = new Set(visibleItemIds);
  for (const id of selectedIds) {
    if (!visible.has(id)) selectedIds.delete(id);
  }
  return visible.has(anchorId) ? anchorId : null;
}

export const DEFAULT_CATALOG_FILTERS = Object.freeze({
  visibility: 'all',
  photo: 'all',
  availability: 'all'
});

const VISIBILITY_OPTIONS = Object.freeze([
  { value: 'all', label: 'Todos' },
  { value: 'visible', label: 'Visíveis' },
  { value: 'hidden', label: 'Ocultos' }
]);

const PHOTO_OPTIONS = Object.freeze([
  { value: 'all', label: 'Todos' },
  { value: 'with-photo', label: 'Com foto' },
  { value: 'without-photo', label: 'Sem foto' }
]);

const AVAILABILITY_OPTIONS = Object.freeze([
  { value: 'all', label: 'Todos' },
  { value: 'available', label: 'Disponível' },
  { value: 'soon', label: 'Em breve' }
]);

export function hasActiveCatalogFilters(filters = DEFAULT_CATALOG_FILTERS) {
  return (
    (filters.visibility || 'all') !== 'all' ||
    (filters.photo || 'all') !== 'all' ||
    (filters.availability || 'all') !== 'all'
  );
}

export function itemHasPhoto(item) {
  return typeof item?.imageUrl === 'string' && item.imageUrl.trim().length > 0;
}

export function itemMatchesCatalogFilters(item, filters = DEFAULT_CATALOG_FILTERS) {
  const state = itemVisibilityState(item);
  const visibility = filters.visibility || 'all';
  if (visibility === 'visible' && state === 'hidden') return false;
  if (visibility === 'hidden' && state !== 'hidden') return false;

  const photo = filters.photo || 'all';
  const hasPhoto = itemHasPhoto(item);
  if (photo === 'with-photo' && !hasPhoto) return false;
  if (photo === 'without-photo' && hasPhoto) return false;

  const availability = filters.availability || 'all';
  if (availability === 'available' && isItemSoon(item)) return false;
  if (availability === 'soon' && !isItemSoon(item)) return false;

  return true;
}

/**
 * Filtra categorias e itens preservando índices originais no rascunho.
 * Categorias com 0 itens correspondentes são ocultadas enquanto houver filtro ativo.
 */
export function filterCatalogCategories(categories = [], filters = DEFAULT_CATALOG_FILTERS) {
  const hasFilters = hasActiveCatalogFilters(filters);
  const entries = [];
  let totalItems = 0;
  let visibleItems = 0;

  categories.forEach((category, catIndex) => {
    const rawItems = Array.isArray(category.items) ? category.items : [];
    totalItems += rawItems.length;
    const matchedItems = [];
    rawItems.forEach((item, itemIdx) => {
      if (!hasFilters || itemMatchesCatalogFilters(item, filters)) {
        matchedItems.push({ item, itemIdx });
      }
    });
    visibleItems += matchedItems.length;
    if (!hasFilters || matchedItems.length > 0) {
      entries.push({ category, catIndex, items: matchedItems });
    }
  });

  return { entries, totalItems, visibleItems, hasFilters };
}

/** Calcula o intervalo de IDs para seleção com Shift + Clique na ordem visível atual. */
export function computeRangeSelection(orderedIds = [], anchorId, targetId) {
  const targetIndex = orderedIds.indexOf(targetId);
  if (targetIndex === -1) return [];
  const anchorIndex = anchorId ? orderedIds.indexOf(anchorId) : -1;
  if (anchorIndex === -1) return [targetId];
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  return orderedIds.slice(start, end + 1);
}

/**
 * Altera a visibilidade de todos os itens selecionados de forma atômica.
 * - `'visible'`: remove o status Oculto (preservando `availability: 'soon'` se já existir).
 * - `'hidden'`: marca como Oculto (`active: false`).
 */
export function applyBulkVisibility(categories = [], selectedIds, targetState) {
  const idSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  let changedCount = 0;

  for (const category of categories) {
    for (const item of category.items || []) {
      if (!idSet.has(item.id)) continue;
      const current = itemVisibilityState(item);
      if (targetState === 'visible') {
        if (current === 'hidden') {
          item.active = true;
          if (Object.hasOwn(item, 'available')) item.available = true;
          changedCount += 1;
        }
      } else if (targetState === 'hidden') {
        if (current !== 'hidden') {
          applyItemVisibilityState(item, 'hidden');
          changedCount += 1;
        }
      }
    }
  }

  return { changedCount };
}

export function applyCategoryVisibility(category, targetState) {
  const ids = (category?.items || []).map((item) => item.id);
  return applyBulkVisibility(category ? [category] : [], new Set(ids), targetState);
}

/** Move os itens selecionados para o final da categoria de destino em ordem preservada. */
export function applyBulkMoveCategory(categories = [], selectedIds, targetCategoryId) {
  const idSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  const targetCategory = categories.find((cat) => cat.id === targetCategoryId);
  if (!targetCategory) return { movedCount: 0, targetCategory: null };
  if (!Array.isArray(targetCategory.items)) targetCategory.items = [];

  const movedItems = [];
  for (const category of categories) {
    if (category.id === targetCategoryId || !Array.isArray(category.items)) continue;
    const remaining = [];
    for (const item of category.items) {
      if (idSet.has(item.id)) {
        movedItems.push(item);
      } else {
        remaining.push(item);
      }
    }
    category.items = remaining;
  }

  if (movedItems.length > 0) {
    targetCategory.items.push(...movedItems);
  }
  return { movedCount: movedItems.length, targetCategory };
}

/** Remove todos os itens selecionados de suas respectivas categorias. */
export function applyBulkDelete(categories = [], selectedIds) {
  const idSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  let deletedCount = 0;

  for (const category of categories) {
    if (!Array.isArray(category.items)) continue;
    const before = category.items.length;
    category.items = category.items.filter((item) => !idSet.has(item.id));
    deletedCount += before - category.items.length;
  }

  return { deletedCount };
}

function createFilterGroup(doc, { label, name, value, options, onChange }) {
  const group = doc.createElement('div');
  group.className = 'catalog-filter-group';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);

  const caption = doc.createElement('span');
  caption.className = 'catalog-filter-label';
  caption.textContent = label;
  group.appendChild(caption);

  const pills = doc.createElement('div');
  pills.className = 'catalog-filter-pills';
  for (const opt of options) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'catalog-filter-chip';
    btn.dataset.filterName = name;
    btn.dataset.filterValue = opt.value;
    btn.setAttribute('aria-pressed', value === opt.value ? 'true' : 'false');
    btn.textContent = opt.label;
    btn.addEventListener('click', () => onChange(opt.value));
    pills.appendChild(btn);
  }
  group.appendChild(pills);
  return group;
}

export function createCatalogFilterToolbar({
  doc = globalThis.document,
  filters = DEFAULT_CATALOG_FILTERS,
  selectionMode = false,
  selectedIds = new Set(),
  visibleItemIds = [],
  totalItems = 0,
  onFilterChange,
  onClearFilters,
  onToggleSelectionMode,
  onSelectAllVisible,
  onClearSelection
}) {
  const bar = doc.createElement('div');
  bar.className = 'catalog-controls-bar';

  const topRow = doc.createElement('div');
  topRow.className = 'catalog-controls-top';

  const selectToggleBtn = doc.createElement('button');
  selectToggleBtn.type = 'button';
  selectToggleBtn.className = 'button button-small button-secondary button-pill catalog-select-toggle';
  selectToggleBtn.setAttribute('aria-pressed', selectionMode ? 'true' : 'false');
  selectToggleBtn.textContent = selectionMode ? 'Concluir seleção' : 'Selecionar';
  selectToggleBtn.disabled = totalItems === 0 && !selectionMode;
  selectToggleBtn.addEventListener('click', () => onToggleSelectionMode?.());
  topRow.appendChild(selectToggleBtn);

  if (selectionMode && visibleItemIds.length > 0) {
    const allVisibleSelected = visibleItemIds.every((id) => selectedIds.has(id));
    const selectAllBtn = doc.createElement('button');
    selectAllBtn.type = 'button';
    selectAllBtn.className = 'button button-small button-secondary button-pill catalog-select-all-btn';
    selectAllBtn.textContent = allVisibleSelected
      ? 'Desmarcar todos'
      : hasActiveCatalogFilters(filters)
        ? `Selecionar todos os filtrados (${visibleItemIds.length})`
        : `Selecionar todos (${visibleItemIds.length})`;
    selectAllBtn.addEventListener('click', () => {
      if (allVisibleSelected) onClearSelection?.();
      else onSelectAllVisible?.();
    });
    topRow.appendChild(selectAllBtn);
  }

  if (hasActiveCatalogFilters(filters)) {
    const clearFiltersBtn = doc.createElement('button');
    clearFiltersBtn.type = 'button';
    clearFiltersBtn.className = 'button button-small button-secondary button-pill catalog-clear-filters-btn';
    clearFiltersBtn.textContent = 'Limpar filtros';
    clearFiltersBtn.addEventListener('click', () => onClearFilters?.());
    topRow.appendChild(clearFiltersBtn);
  }

  bar.appendChild(topRow);

  const filtersRow = doc.createElement('div');
  filtersRow.className = 'catalog-filters-row';
  filtersRow.append(
    createFilterGroup(doc, {
      label: 'Visibilidade',
      name: 'visibility',
      value: filters.visibility || 'all',
      options: VISIBILITY_OPTIONS,
      onChange: (value) => onFilterChange?.('visibility', value)
    }),
    createFilterGroup(doc, {
      label: 'Foto',
      name: 'photo',
      value: filters.photo || 'all',
      options: PHOTO_OPTIONS,
      onChange: (value) => onFilterChange?.('photo', value)
    }),
    createFilterGroup(doc, {
      label: 'Disponibilidade',
      name: 'availability',
      value: filters.availability || 'all',
      options: AVAILABILITY_OPTIONS,
      onChange: (value) => onFilterChange?.('availability', value)
    })
  );
  bar.appendChild(filtersRow);

  return bar;
}

export function createCategoryActionsMenu({
  doc = globalThis.document,
  category,
  hasItems = false,
  bindMenu,
  onShowAll,
  onHideAll,
  onSelectCategory,
  onDuplicate,
  onDelete
}) {
  const displayName = category?.name?.trim() || 'sem nome';
  const anchor = doc.createElement('div');
  anchor.className = 'menu-anchor category-actions-anchor';

  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'icon-btn category-more-btn';
  const menuId = `cat-menu-${category?.id || 'item'}`;
  trigger.setAttribute('aria-controls', menuId);
  trigger.setAttribute('aria-label', `Mais ações da categoria ${displayName}`);
  trigger.title = `Mais ações da categoria ${displayName}`;
  trigger.innerHTML =
    '<svg class="icon-dots" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/>' +
    '</svg>';

  const menu = doc.createElement('div');
  menu.id = menuId;
  menu.className = 'menu-popup menu-popup-end category-actions-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', `Ações da categoria ${displayName}`);
  menu.hidden = true;

  const addMenuItem = (text, onClick, { disabled = false, danger = false, action = '' } = {}) => {
    const itemBtn = doc.createElement('button');
    itemBtn.type = 'button';
    itemBtn.className = danger ? 'menu-item menu-item-danger' : 'menu-item';
    itemBtn.setAttribute('role', 'menuitem');
    if (action) itemBtn.dataset.categoryAction = action;
    itemBtn.disabled = disabled;
    itemBtn.textContent = text;
    itemBtn.addEventListener('click', () => {
      onClick?.(itemBtn);
    });
    menu.appendChild(itemBtn);
    return itemBtn;
  };

  addMenuItem('Tornar todos os itens visíveis', onShowAll, {
    disabled: !hasItems,
    action: 'show-all'
  });
  addMenuItem('Ocultar todos os itens da categoria', onHideAll, {
    disabled: !hasItems,
    action: 'hide-all'
  });
  addMenuItem('Selecionar todos os itens desta categoria', onSelectCategory, {
    disabled: !hasItems,
    action: 'select-category'
  });

  const divider = doc.createElement('div');
  divider.className = 'menu-divider';
  divider.setAttribute('role', 'separator');
  menu.appendChild(divider);

  const duplicateBtn = addMenuItem('Copiar categoria', onDuplicate, { action: 'duplicate' });
  const deleteBtn = addMenuItem('Excluir categoria', onDelete, { danger: true, action: 'delete' });

  anchor.append(trigger, menu);
  if (typeof bindMenu === 'function') bindMenu(trigger, menu);

  return { anchor, trigger, menu, duplicateBtn, deleteBtn };
}

export function createBulkActionBar({
  doc = globalThis.document,
  selectedCount = 0,
  categories = [],
  onMakeVisible,
  onHide,
  onMoveToCategory,
  onDelete,
  onClearSelection
}) {
  const bar = doc.createElement('div');
  bar.className = 'catalog-bulk-bar glass-surface';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Ações em lote');

  const summary = doc.createElement('div');
  summary.className = 'catalog-bulk-summary';

  const countEl = doc.createElement('strong');
  countEl.className = 'catalog-bulk-count';
  countEl.textContent =
    selectedCount === 1 ? '1 item selecionado' : `${selectedCount} itens selecionados`;

  const clearBtn = doc.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'catalog-bulk-clear';
  clearBtn.textContent = 'Limpar seleção';
  clearBtn.addEventListener('click', () => onClearSelection?.());

  summary.append(countEl, clearBtn);

  const actions = doc.createElement('div');
  actions.className = 'catalog-bulk-actions';

  const showBtn = doc.createElement('button');
  showBtn.type = 'button';
  showBtn.className = 'button button-small button-pill catalog-bulk-btn-show';
  showBtn.textContent = 'Tornar visíveis';
  showBtn.addEventListener('click', () => onMakeVisible?.());

  const hideBtn = doc.createElement('button');
  hideBtn.type = 'button';
  hideBtn.className = 'button button-small button-secondary button-pill catalog-bulk-btn-hide';
  hideBtn.textContent = 'Ocultar';
  hideBtn.addEventListener('click', () => onHide?.());

  actions.append(showBtn, hideBtn);

  if (categories.length > 1) {
    const moveSelect = doc.createElement('select');
    moveSelect.className = 'select-styled catalog-bulk-move-select';
    moveSelect.setAttribute('aria-label', 'Mover selecionados para categoria');
    moveSelect.add(new Option('Mover para categoria…', ''));
    categories.forEach((cat, idx) => {
      moveSelect.add(new Option(cat.name || `Categoria ${idx + 1}`, cat.id));
    });
    moveSelect.addEventListener('change', () => {
      if (!moveSelect.value) return;
      const targetId = moveSelect.value;
      moveSelect.selectedIndex = 0;
      onMoveToCategory?.(targetId);
    });
    actions.appendChild(moveSelect);
  }

  const deleteBtn = doc.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'button button-small button-secondary button-pill catalog-bulk-btn-delete';
  deleteBtn.textContent = 'Excluir selecionados';
  deleteBtn.addEventListener('click', () => onDelete?.(deleteBtn));
  actions.appendChild(deleteBtn);

  bar.append(summary, actions);
  return bar;
}
