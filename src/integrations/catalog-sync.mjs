// Reconciliação pura e idempotente de catálogos externos no rascunho da vitrine.
// Nunca publica automaticamente nem sobrescreve campos protegidos sem confirmação explícita.

export const DEFAULT_MAX_TOTAL_ITEMS = 100;
export const MAX_ITEM_NAME_LENGTH = 160;
export const MAX_ITEM_DESCRIPTION_LENGTH = 280;
export const MAX_CATEGORY_NAME_LENGTH = 160;

export const ALLOWED_PROTECTABLE_FIELDS = Object.freeze([
  'name',
  'description',
  'priceCents',
  'imageUrl',
  'sizes',
  'extras',
  'halfAndHalf',
  'active'
]);

const COMPARED_FIELDS = Object.freeze([
  'name',
  'description',
  'priceCents',
  'imageUrl',
  'sizes',
  'extras',
  'halfAndHalf',
  'active'
]);

const DANGEROUS_TEXT_PATTERN =
  /\b(?:javascript|vbscript)\s*:|(?:^|[\s"'=(])data\s*:|<\s*\/?\s*(?:script|iframe|object|embed|svg|img|style|link|meta)\b|\bon[a-z]+\s*=/i;

function normalizeKeyText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function slugifyId(value, fallback = 'item') {
  const base = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return base || fallback;
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const truncated = Array.from(cleaned).slice(0, maxLength).join('').trim();
  if (DANGEROUS_TEXT_PATTERN.test(truncated)) return '';
  return truncated;
}

function deepClone(value) {
  if (value === undefined) return undefined;
  return structuredClone(value);
}

function canonicalStringify(value) {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalStringify(value[key])}`).join(',')}}`;
}

function isEqualValue(a, b) {
  const normA = a === undefined ? null : a;
  const normB = b === undefined ? null : b;
  return canonicalStringify(normA) === canonicalStringify(normB);
}

function getEffectiveProtectedFields(existingItem, defaultProtectedFields) {
  const set = new Set();
  if (Array.isArray(existingItem?.externalProtectedFields)) {
    for (const field of existingItem.externalProtectedFields) {
      if (ALLOWED_PROTECTABLE_FIELDS.includes(field)) set.add(field);
    }
  }
  if (Array.isArray(defaultProtectedFields)) {
    for (const field of defaultProtectedFields) {
      if (ALLOWED_PROTECTABLE_FIELDS.includes(field)) set.add(field);
    }
  }
  return set;
}

function buildMatchingKey(provider, externalItemId, categoryName, itemName) {
  const cleanProvider = String(provider ?? '').trim().toLowerCase();
  const cleanExtId = typeof externalItemId === 'string' ? externalItemId.trim() : '';
  if (cleanProvider && cleanExtId) {
    return `${cleanProvider}::${cleanExtId}`;
  }
  return `${cleanProvider}::name::${normalizeKeyText(categoryName)}::${normalizeKeyText(itemName)}`;
}

function buildFallbackNameKey(provider, categoryName, itemName) {
  const cleanProvider = String(provider ?? '').trim().toLowerCase();
  return `${cleanProvider}::name::${normalizeKeyText(categoryName)}::${normalizeKeyText(itemName)}`;
}

function isSafeOwnImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  const trimmed = value.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    // Bloqueia CDNs externas dos parceiros como imageUrl pública direta.
    if (
      host === 'ifood.com.br' || host.endsWith('.ifood.com.br') ||
      host === 'ifood-static.com.br' || host.endsWith('.ifood-static.com.br') ||
      host === '99app.com' || host.endsWith('.99app.com') ||
      host === 'didiglobal.com' || host.endsWith('.didiglobal.com')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function resolveIncomingPriceCents(rawItem, allowZeroPrice) {
  if (Number.isSafeInteger(rawItem?.priceCents)) {
    if (rawItem.priceCents > 0 || (allowZeroPrice && rawItem.priceCents === 0)) {
      return rawItem.priceCents;
    }
  }
  if (Array.isArray(rawItem?.sizes) && rawItem.sizes.length > 0) {
    const validPrices = rawItem.sizes
      .map((size) => size?.priceCents)
      .filter((cents) => Number.isSafeInteger(cents) && cents > 0);
    if (validPrices.length > 0) return Math.min(...validPrices);
  }
  return null;
}

function resolveIngestedImageUrl(rawItem, key, ingestedImages) {
  if (ingestedImages && typeof ingestedImages === 'object') {
    const extId = rawItem?.externalRef?.externalItemId;
    const candidate = ingestedImages[key] ?? (extId ? ingestedImages[extId] : undefined);
    if (isSafeOwnImageUrl(candidate)) return candidate.trim();
  }
  if (isSafeOwnImageUrl(rawItem?.imageUrl)) {
    return rawItem.imageUrl.trim();
  }
  return undefined;
}

function extractExistingIndex(currentDraft) {
  const byExternalKey = new Map();
  const byFallbackKey = new Map();
  const usedItemIds = new Set();
  const categories = Array.isArray(currentDraft?.categories) ? currentDraft.categories : [];

  categories.forEach((category, catIndex) => {
    const items = Array.isArray(category?.items) ? category.items : [];
    items.forEach((item, itemIndex) => {
      if (!item || typeof item !== 'object') return;
      if (typeof item.id === 'string' && item.id.trim()) {
        usedItemIds.add(item.id.trim());
      }
      const ref = item.externalRef;
      if (ref && typeof ref === 'object' && typeof ref.provider === 'string') {
        const entry = { item, category, catIndex, itemIndex };
        const extId = typeof ref.externalItemId === 'string' ? ref.externalItemId.trim() : '';
        if (extId) {
          byExternalKey.set(`${ref.provider.toLowerCase()}::${extId}`, entry);
        }
        const fallbackKey = buildFallbackNameKey(ref.provider, category?.name ?? '', item.name ?? '');
        if (!byFallbackKey.has(fallbackKey)) {
          byFallbackKey.set(fallbackKey, entry);
        }
      }
    });
  });

  if (Array.isArray(currentDraft?.items)) {
    currentDraft.items.forEach((item) => {
      if (typeof item?.id === 'string' && item.id.trim()) usedItemIds.add(item.id.trim());
    });
  }

  return { byExternalKey, byFallbackKey, usedItemIds, categories };
}

function pickUniqueItemId(provider, externalItemId, itemName, usedItemIds) {
  const base = `ext-${slugifyId(provider, 'ext')}-${slugifyId(externalItemId || itemName, 'item')}`.slice(0, 60);
  if (!usedItemIds.has(base)) {
    usedItemIds.add(base);
    return base;
  }
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base.slice(0, 56)}-${suffix}`;
    if (!usedItemIds.has(candidate)) {
      usedItemIds.add(candidate);
      return candidate;
    }
  }
  return `${base}-${usedItemIds.size + 1}`;
}

function pickCategoryId(categoryName, externalCategoryId, existingCategories, usedCategoryIds) {
  const normalizedName = normalizeKeyText(categoryName);
  const existingByName = existingCategories.find((cat) => normalizeKeyText(cat?.name) === normalizedName);
  if (existingByName && typeof existingByName.id === 'string' && existingByName.id.trim()) {
    return { id: existingByName.id.trim(), exists: true };
  }
  const base = `cat-${slugifyId(externalCategoryId || categoryName, 'categoria')}`.slice(0, 56);
  let candidate = base;
  let counter = 2;
  while (usedCategoryIds.has(candidate)) {
    candidate = `${base.slice(0, 52)}-${counter}`;
    counter += 1;
  }
  usedCategoryIds.add(candidate);
  return { id: candidate, exists: false };
}

function sanitizeIncomingItem(rawItem, { provider, merchantId, externalCategoryId, syncedAt, key, ingestedImages, allowZeroPrice }) {
  const name = cleanText(rawItem?.name, MAX_ITEM_NAME_LENGTH);
  if (!name) {
    return { ok: false, reason: 'INVALID_NAME', message: 'Item ignorado por não ter nome válido.' };
  }
  const priceCents = resolveIncomingPriceCents(rawItem, allowZeroPrice);
  if (priceCents === null) {
    return { ok: false, reason: 'INVALID_PRICE', message: `Item "${name}" ignorado por não ter preço válido.` };
  }
  const description = rawItem?.description !== undefined && rawItem?.description !== null
    ? cleanText(String(rawItem.description), MAX_ITEM_DESCRIPTION_LENGTH)
    : '';
  const active = rawItem?.active !== false;
  const imageUrl = resolveIngestedImageUrl(rawItem, key, ingestedImages);
  const sourceImageUrl = typeof rawItem?.sourceImageUrl === 'string' && rawItem.sourceImageUrl.trim()
    ? rawItem.sourceImageUrl.trim()
    : null;

  const baseRef = rawItem?.externalRef && typeof rawItem.externalRef === 'object' ? rawItem.externalRef : {};
  const externalRef = {
    provider: baseRef.provider ?? provider,
    ...(baseRef.merchantId ?? merchantId ? { merchantId: String(baseRef.merchantId ?? merchantId) } : {}),
    ...(baseRef.externalCategoryId ?? externalCategoryId
      ? { externalCategoryId: String(baseRef.externalCategoryId ?? externalCategoryId) }
      : {}),
    ...(baseRef.externalItemId ? { externalItemId: String(baseRef.externalItemId) } : {}),
    externalItemName: cleanText(baseRef.externalItemName ?? name, MAX_ITEM_NAME_LENGTH) || name,
    ...(baseRef.externalItemUrl ? { externalItemUrl: String(baseRef.externalItemUrl) } : {}),
    ...(syncedAt ? { syncedAt } : {})
  };

  const normalized = {
    name,
    description,
    priceCents,
    active,
    ...(imageUrl ? { imageUrl } : {}),
    ...(Array.isArray(rawItem?.sizes) && rawItem.sizes.length ? { sizes: deepClone(rawItem.sizes) } : {}),
    ...(rawItem?.extras && typeof rawItem.extras === 'object' ? { extras: deepClone(rawItem.extras) } : {}),
    ...(rawItem?.halfAndHalf === true ? { halfAndHalf: true } : {}),
    externalRef
  };

  return { ok: true, item: normalized, sourceImageUrl };
}

function getComparableFieldValue(item, field) {
  if (field === 'active') return item?.active !== false;
  if (field === 'description') return typeof item?.description === 'string' ? item.description : '';
  if (field === 'halfAndHalf') return item?.halfAndHalf === true;
  if (field === 'imageUrl') return typeof item?.imageUrl === 'string' && item.imageUrl ? item.imageUrl : null;
  if (field === 'sizes') return Array.isArray(item?.sizes) && item.sizes.length ? item.sizes : null;
  if (field === 'extras') return item?.extras && typeof item.extras === 'object' ? item.extras : null;
  return item?.[field] ?? null;
}

/**
 * Gera um plano de sincronização estruturado e idempotente entre o rascunho atual
 * e o catálogo normalizado vindo de um conector externo.
 */
export function planCatalogSync(currentDraft, incomingCatalog, options = {}) {
  const provider = String(incomingCatalog?.provider ?? options.provider ?? '').trim().toLowerCase();
  const merchantId = incomingCatalog?.merchantId ?? options.merchantId ?? null;
  const syncedAt = options.syncedAt ?? incomingCatalog?.fetchedAt ?? null;
  const maxTotalItems = Number.isSafeInteger(options.maxTotalItems) && options.maxTotalItems > 0
    ? options.maxTotalItems
    : DEFAULT_MAX_TOTAL_ITEMS;
  const allowZeroPrice = options.allowZeroPrice === true;
  const defaultProtectedFields = Array.isArray(options.protectedFields) ? options.protectedFields : [];
  const ingestedImages = options.ingestedImages ?? null;

  const { byExternalKey, byFallbackKey, usedItemIds, categories: existingCategories } = extractExistingIndex(currentDraft);
  const usedCategoryIds = new Set(
    existingCategories
      .map((cat) => (typeof cat?.id === 'string' ? cat.id.trim() : ''))
      .filter(Boolean)
  );
  let totalItemsCount = usedItemIds.size;

  const addedCategories = [];
  const addedCategoryIds = new Set();
  const addedItems = [];
  const updatedItems = [];
  const unchangedItems = [];
  const conflicts = [];
  const skippedItems = [];
  const warnings = Array.isArray(incomingCatalog?.warnings) ? deepClone(incomingCatalog.warnings) : [];
  const seenIncomingKeys = new Set();

  const incomingCategories = Array.isArray(incomingCatalog?.categories) ? incomingCatalog.categories : [];

  for (const rawCategory of incomingCategories) {
    const categoryName = cleanText(rawCategory?.name ?? 'Geral', MAX_CATEGORY_NAME_LENGTH) || 'Geral';
    const externalCategoryId = typeof rawCategory?.externalCategoryId === 'string'
      ? rawCategory.externalCategoryId.trim()
      : '';
    const categoryInfo = pickCategoryId(categoryName, externalCategoryId, existingCategories, usedCategoryIds);
    const items = Array.isArray(rawCategory?.items) ? rawCategory.items : [];
    let categoryUsed = false;

    for (const rawItem of items) {
      const extItemId = typeof rawItem?.externalRef?.externalItemId === 'string'
        ? rawItem.externalRef.externalItemId.trim()
        : '';
      const key = buildMatchingKey(provider, extItemId, categoryName, rawItem?.name ?? '');

      if (seenIncomingKeys.has(key)) {
        skippedItems.push({
          reason: 'DUPLICATE_IN_PAYLOAD',
          categoryName,
          externalItemId: extItemId || null,
          name: cleanText(rawItem?.name, MAX_ITEM_NAME_LENGTH) || null,
          message: 'Item duplicado no mesmo catálogo importado; apenas a primeira ocorrência foi considerada.'
        });
        continue;
      }
      seenIncomingKeys.add(key);

      const sanitized = sanitizeIncomingItem(rawItem, {
        provider,
        merchantId,
        externalCategoryId,
        syncedAt,
        key,
        ingestedImages,
        allowZeroPrice
      });
      if (!sanitized.ok) {
        skippedItems.push({
          reason: sanitized.reason,
          categoryName,
          externalItemId: extItemId || null,
          name: cleanText(rawItem?.name, MAX_ITEM_NAME_LENGTH) || null,
          message: sanitized.message
        });
        continue;
      }

      if (sanitized.sourceImageUrl && !sanitized.item.imageUrl) {
        warnings.push({
          code: 'IMAGE_PENDING_INGEST',
          externalItemId: extItemId || null,
          message: `A foto externa de "${sanitized.item.name}" não foi aplicada diretamente (exige ingestão em WebP próprio).`
        });
      }

      const fallbackKey = buildFallbackNameKey(provider, categoryName, sanitized.item.name);
      const matched = (extItemId ? byExternalKey.get(key) : null) ?? byFallbackKey.get(fallbackKey) ?? null;

      if (!matched) {
        if (totalItemsCount >= maxTotalItems) {
          skippedItems.push({
            reason: 'TOTAL_ITEMS_LIMIT_EXCEEDED',
            categoryName,
            externalItemId: extItemId || null,
            name: sanitized.item.name,
            message: `Limite máximo de ${maxTotalItems} itens no rascunho atingido.`
          });
          continue;
        }
        const itemId = pickUniqueItemId(provider, extItemId, sanitized.item.name, usedItemIds);
        totalItemsCount += 1;
        categoryUsed = true;
        addedItems.push({
          key,
          itemId,
          categoryId: categoryInfo.id,
          categoryName,
          externalRef: deepClone(sanitized.item.externalRef),
          item: {
            id: itemId,
            ...deepClone(sanitized.item)
          },
          sourceImageUrl: sanitized.sourceImageUrl
        });
        continue;
      }

      const existingItem = matched.item;
      const protectedSet = getEffectiveProtectedFields(existingItem, defaultProtectedFields);
      const changes = [];
      const itemConflicts = [];
      const previousValues = {};
      const nextValues = {};

      for (const field of COMPARED_FIELDS) {
        // Não apagar imagem própria existente quando o payload externo não trouxe imagem ingesta.
        if (field === 'imageUrl' && !sanitized.item.imageUrl) continue;
        // Não apagar opções locais ausentes no payload quando vierem undefined (mantém se não fornecido).
        if ((field === 'sizes' || field === 'extras') && sanitized.item[field] === undefined) continue;

        const prevVal = getComparableFieldValue(existingItem, field);
        const nextVal = getComparableFieldValue(sanitized.item, field);
        if (isEqualValue(prevVal, nextVal)) continue;

        if (protectedSet.has(field)) {
          const conflictEntry = {
            conflictId: `${existingItem.id}:${field}`,
            key,
            itemId: existingItem.id,
            externalItemId: extItemId || null,
            categoryId: matched.category?.id ?? categoryInfo.id,
            categoryName: matched.category?.name ?? categoryName,
            externalRef: deepClone(sanitized.item.externalRef),
            field,
            previousValue: deepClone(prevVal),
            nextValue: deepClone(nextVal),
            protected: true,
            reason: 'FIELD_PROTECTED'
          };
          conflicts.push(conflictEntry);
          itemConflicts.push(conflictEntry);
        } else {
          changes.push({
            field,
            previousValue: deepClone(prevVal),
            nextValue: deepClone(nextVal)
          });
          previousValues[field] = deepClone(prevVal);
          nextValues[field] = deepClone(nextVal);
        }
      }

      if (changes.length > 0) {
        const nextItem = deepClone(existingItem);
        for (const change of changes) {
          if (change.nextValue === null || change.nextValue === false && change.field === 'halfAndHalf') {
            delete nextItem[change.field];
          } else {
            nextItem[change.field] = deepClone(change.nextValue);
          }
        }
        nextItem.externalRef = {
          ...(existingItem.externalRef ?? {}),
          ...deepClone(sanitized.item.externalRef)
        };
        updatedItems.push({
          key,
          itemId: existingItem.id,
          categoryId: matched.category?.id ?? categoryInfo.id,
          categoryName: matched.category?.name ?? categoryName,
          externalRef: deepClone(nextItem.externalRef),
          changes,
          previousValues,
          nextValues,
          previousItem: deepClone(existingItem),
          nextItem,
          sourceImageUrl: sanitized.sourceImageUrl
        });
      } else if (itemConflicts.length === 0) {
        unchangedItems.push({
          key,
          itemId: existingItem.id,
          categoryId: matched.category?.id ?? categoryInfo.id,
          categoryName: matched.category?.name ?? categoryName,
          externalRef: deepClone(existingItem.externalRef ?? sanitized.item.externalRef)
        });
      }
    }

    if (!categoryInfo.exists && categoryUsed && !addedCategoryIds.has(categoryInfo.id)) {
      addedCategoryIds.add(categoryInfo.id);
      addedCategories.push({
        id: categoryInfo.id,
        externalCategoryId: externalCategoryId || null,
        name: categoryName
      });
    }
  }

  return {
    provider,
    merchantId,
    syncedAt,
    addedCategories,
    addedItems,
    updatedItems,
    unchangedItems,
    conflicts,
    skippedItems,
    warnings,
    summary: {
      addedCategories: addedCategories.length,
      addedItems: addedItems.length,
      updatedItems: updatedItems.length,
      unchangedItems: unchangedItems.length,
      conflicts: conflicts.length,
      skippedItems: skippedItems.length,
      warnings: warnings.length
    }
  };
}

function shouldApplyEntry(entry, listOption, flagOption, defaultValue) {
  if (Array.isArray(listOption)) {
    const ids = new Set(listOption);
    return ids.has(entry.key) || ids.has(entry.itemId) || ids.has(entry.id) || ids.has(entry.externalCategoryId);
  }
  if (typeof flagOption === 'boolean') return flagOption;
  return defaultValue;
}

function shouldAcceptConflict(conflict, decisions) {
  if (!decisions || typeof decisions !== 'object') return false;
  const accepted = decisions.acceptConflicts ?? decisions.confirmedConflicts;
  if (accepted === true) return true;
  if (Array.isArray(accepted)) {
    const set = new Set(accepted);
    return (
      set.has(conflict.conflictId) ||
      set.has(`${conflict.itemId}:${conflict.field}`) ||
      (conflict.externalItemId ? set.has(`${conflict.externalItemId}:${conflict.field}`) : false) ||
      set.has(conflict.key)
    );
  }
  if (accepted && typeof accepted === 'object') {
    const direct = accepted[conflict.conflictId] ?? accepted[`${conflict.itemId}:${conflict.field}`];
    if (direct === true || direct === 'incoming') return true;
    if (direct === false || direct === 'keep') return false;
    const byKey = accepted[conflict.key] ?? accepted[conflict.itemId];
    if (byKey && typeof byKey === 'object') {
      const fieldChoice = byKey[conflict.field];
      return fieldChoice === true || fieldChoice === 'incoming';
    }
  }
  return false;
}

/**
 * Aplica de forma imutável ao rascunho somente as mudanças e conflitos confirmados.
 * Nunca altera snapshot público nem sinaliza publicação automática.
 */
export function applyCatalogSyncPlan(currentDraft, syncPlan, decisions = {}) {
  const nextDraft = deepClone(currentDraft && typeof currentDraft === 'object' ? currentDraft : {});
  if (!Array.isArray(nextDraft.categories)) nextDraft.categories = [];

  const applyDefaults = decisions?.applyDefaults !== false;
  const categoryById = new Map();
  for (const category of nextDraft.categories) {
    if (category && typeof category.id === 'string') {
      if (!Array.isArray(category.items)) category.items = [];
      categoryById.set(category.id, category);
    }
  }

  const addedItemsToApply = (syncPlan?.addedItems ?? []).filter((entry) =>
    shouldApplyEntry(entry, decisions?.acceptedAddedItems ?? decisions?.addedItems, decisions?.applyAddedItems, applyDefaults)
  );

  const neededCategoryIds = new Set(addedItemsToApply.map((entry) => entry.categoryId));
  for (const categoryEntry of syncPlan?.addedCategories ?? []) {
    const allowCategory = shouldApplyEntry(
      categoryEntry,
      decisions?.acceptedAddedCategories ?? decisions?.addedCategories,
      decisions?.applyAddedCategories,
      applyDefaults
    );
    if (!allowCategory && !neededCategoryIds.has(categoryEntry.id)) continue;
    if (!neededCategoryIds.has(categoryEntry.id) && decisions?.applyEmptyCategories !== true) continue;
    if (!categoryById.has(categoryEntry.id)) {
      const created = { id: categoryEntry.id, name: categoryEntry.name, items: [] };
      nextDraft.categories.push(created);
      categoryById.set(categoryEntry.id, created);
    }
  }

  for (const added of addedItemsToApply) {
    let targetCategory = categoryById.get(added.categoryId);
    if (!targetCategory) {
      targetCategory = { id: added.categoryId, name: added.categoryName, items: [] };
      nextDraft.categories.push(targetCategory);
      categoryById.set(added.categoryId, targetCategory);
    }
    const alreadyExists = targetCategory.items.some((item) => item?.id === added.itemId);
    if (!alreadyExists) {
      targetCategory.items.push(deepClone(added.item));
    }
  }

  const itemById = new Map();
  for (const category of nextDraft.categories) {
    for (const item of category.items ?? []) {
      if (item && typeof item.id === 'string') itemById.set(item.id, item);
    }
  }

  for (const updated of syncPlan?.updatedItems ?? []) {
    const allowUpdate = shouldApplyEntry(
      updated,
      decisions?.acceptedUpdatedItems ?? decisions?.updatedItems,
      decisions?.applyUpdatedItems,
      applyDefaults
    );
    if (!allowUpdate) continue;
    const target = itemById.get(updated.itemId);
    if (!target) continue;
    for (const change of updated.changes ?? []) {
      if (change.nextValue === null || (change.nextValue === false && change.field === 'halfAndHalf')) {
        delete target[change.field];
      } else {
        target[change.field] = deepClone(change.nextValue);
      }
    }
    if (updated.externalRef) {
      target.externalRef = {
        ...(target.externalRef ?? {}),
        ...deepClone(updated.externalRef)
      };
    }
  }

  for (const conflict of syncPlan?.conflicts ?? []) {
    if (!shouldAcceptConflict(conflict, decisions)) continue;
    const target = itemById.get(conflict.itemId);
    if (!target) continue;
    if (conflict.nextValue === null || (conflict.nextValue === false && conflict.field === 'halfAndHalf')) {
      delete target[conflict.field];
    } else {
      target[conflict.field] = deepClone(conflict.nextValue);
    }
    if (conflict.externalRef) {
      target.externalRef = {
        ...(target.externalRef ?? {}),
        ...deepClone(conflict.externalRef)
      };
    }
  }

  return nextDraft;
}
