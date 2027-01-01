// Contratos puros e capacidades das integrações externas de delivery (ADR 0019 / spec 025).
// Módulo sem efeitos colaterais no escopo global: zero fetch, timers ou geração aleatória.
// Roda no Cloudflare Worker, no Node (testes) e no navegador.

import { ITEM_OPTION_LIMITS } from '../../web/assets/item-options.mjs';

export const INTEGRATION_PROVIDERS = Object.freeze(['ifood', 'food99']);

export const CHECKOUT_MODES = Object.freeze(['assisted_handoff', 'direct_cart']);

export const CHECKOUT_PLAN_MODES = Object.freeze(['direct_url', 'assisted_handoff', 'direct_cart']);

export const PROVIDER_CAPABILITIES = Object.freeze({
  ifood: Object.freeze({
    id: 'ifood',
    label: 'iFood',
    domain: 'ifood.com.br',
    oauthMode: 'distributed_user_code',
    supportsCatalogImport: true,
    supportsDirectCart: false,
    defaultCheckoutMode: 'assisted_handoff',
    singleItemDeepLink: true,
    allowedImageHostSuffixes: Object.freeze(['ifood.com.br', 'ifood-static.com.br'])
  }),
  food99: Object.freeze({
    id: 'food99',
    label: '99Food',
    domain: '99app.com',
    oauthMode: 'shop_binding_oauth',
    supportsCatalogImport: true,
    supportsDirectCart: false,
    defaultCheckoutMode: 'assisted_handoff',
    singleItemDeepLink: false,
    allowedImageHostSuffixes: Object.freeze(['99app.com', 'didiglobal.com'])
  }),
  open_delivery: Object.freeze({
    id: 'open_delivery',
    label: 'Open Delivery',
    domain: '',
    oauthMode: 'oauth2_client_credentials',
    supportsCatalogImport: false,
    supportsDirectCart: false,
    defaultCheckoutMode: 'assisted_handoff',
    singleItemDeepLink: false,
    allowedImageHostSuffixes: Object.freeze([])
  })
});

export const EXTERNAL_REF_LIMITS = Object.freeze({
  merchantId: 120,
  externalCategoryId: 120,
  externalItemId: 120,
  externalItemName: 160,
  externalItemUrl: 500
});

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const UNSAFE_ID_CHAR_PATTERN = /[<>{}]/;
const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const OPTION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

const EXTERNAL_REF_KEYS = Object.freeze([
  'provider',
  'merchantId',
  'externalCategoryId',
  'externalItemId',
  'externalItemName',
  'externalItemUrl',
  'syncedAt'
]);

const CATALOG_REQUIRED_METHODS = Object.freeze([
  'startAuth',
  'completeAuth',
  'fetchCatalog',
  'normalizeCatalog'
]);

const CATALOG_OPTIONAL_METHODS = Object.freeze([
  'refreshAuth',
  'revokeAuth'
]);

export class IntegrationContractError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'IntegrationContractError';
    this.code = code;
    this.status = Number.isInteger(extra.status) ? extra.status : 422;
    if (extra.field !== undefined) this.field = extra.field;
    if (extra.provider !== undefined) this.provider = extra.provider;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPresentValue(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

function cleanOptionalText(value, field, max, { forbidMarkup = false, collapseSpaces = false } = {}) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new IntegrationContractError(
      'INVALID_EXTERNAL_REF',
      `O campo ${field} deve ser um texto válido.`,
      { field: `externalRef.${field}` }
    );
  }
  const normalized = collapseSpaces ? value.replace(/\s+/g, ' ').trim() : value.trim();
  if (!normalized) return undefined;
  if (normalized.length > max) {
    throw new IntegrationContractError(
      'INVALID_EXTERNAL_REF',
      `O campo ${field} deve ter no máximo ${max} caracteres.`,
      { field: `externalRef.${field}` }
    );
  }
  if (CONTROL_CHAR_PATTERN.test(normalized) || (forbidMarkup && UNSAFE_ID_CHAR_PATTERN.test(normalized))) {
    throw new IntegrationContractError(
      'INVALID_EXTERNAL_REF',
      `O campo ${field} contém caracteres não permitidos.`,
      { field: `externalRef.${field}` }
    );
  }
  return normalized;
}

function hostMatchesSuffix(hostname, suffix) {
  const host = hostname.toLowerCase();
  const target = suffix.toLowerCase();
  return Boolean(target) && (host === target || host.endsWith(`.${target}`));
}

function parseStrictHttpsUrl(value, maxLength = EXTERNAL_REF_LIMITS.externalItemUrl) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > maxLength || CONTROL_CHAR_PATTERN.test(raw) || /\s/.test(raw)) return null;
  if (!/^https:\/\//i.test(raw)) return null;
  const authority = raw.slice('https://'.length).split(/[/?#]/, 1)[0];
  if (!authority || authority.includes(':') || authority.includes('@')) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
  return parsed;
}

function slugifyOptionId(value, fallback) {
  if (typeof value === 'string' && value.trim()) {
    const cleaned = value
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/g, '');
    if (OPTION_ID_PATTERN.test(cleaned)) return cleaned;
  }
  return fallback;
}

function normalizeIsoTimestamp(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new IntegrationContractError(
      'INVALID_EXTERNAL_REF',
      'O campo syncedAt deve ser uma data/hora em formato ISO 8601.',
      { field: 'externalRef.syncedAt' }
    );
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!ISO_DATETIME_PATTERN.test(trimmed)) {
    throw new IntegrationContractError(
      'INVALID_EXTERNAL_REF',
      'O campo syncedAt deve estar em formato ISO 8601 válido.',
      { field: 'externalRef.syncedAt' }
    );
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new IntegrationContractError(
      'INVALID_EXTERNAL_REF',
      'O campo syncedAt não representa uma data/hora válida.',
      { field: 'externalRef.syncedAt' }
    );
  }
  return new Date(ms).toISOString();
}

/** Retorna as capacidades congeladas de um provedor conhecido, ou `null`. */
export function getProviderCapabilities(provider) {
  if (typeof provider !== 'string') return null;
  return Object.prototype.hasOwnProperty.call(PROVIDER_CAPABILITIES, provider)
    ? PROVIDER_CAPABILITIES[provider]
    : null;
}

/**
 * Valida URL HTTPS oficial do provedor (host igual ou subdomínio), sem credenciais nem porta.
 * Retorna a URL normalizada ou `null`.
 */
export function isOfficialProviderUrl(provider, value) {
  const capabilities = getProviderCapabilities(provider);
  if (!capabilities || !capabilities.domain) return null;
  const parsed = parseStrictHttpsUrl(value, EXTERNAL_REF_LIMITS.externalItemUrl);
  if (!parsed) return null;
  return hostMatchesSuffix(parsed.hostname, capabilities.domain) ? parsed.href : null;
}

/**
 * Valida URL HTTPS de imagem contra os sufixos de host permitidos do provedor (sem fetch).
 * Retorna a URL normalizada ou `null`.
 */
export function isAllowedProviderImageUrl(provider, value) {
  const capabilities = getProviderCapabilities(provider);
  if (!capabilities || !capabilities.allowedImageHostSuffixes.length) return null;
  const parsed = parseStrictHttpsUrl(value, EXTERNAL_REF_LIMITS.externalItemUrl);
  if (!parsed) return null;
  return capabilities.allowedImageHostSuffixes.some((suffix) => hostMatchesSuffix(parsed.hostname, suffix))
    ? parsed.href
    : null;
}

/**
 * Valida e normaliza `externalRef` de um item no rascunho.
 * Retorna `null` quando vazio/ausente; lança `IntegrationContractError` (`code: 'INVALID_EXTERNAL_REF'`) quando inválido.
 */
export function normalizeExternalRef(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (!isPlainObject(raw)) {
    throw new IntegrationContractError(
      'INVALID_EXTERNAL_REF',
      'A referência externa do item precisa ser um objeto.',
      { field: 'externalRef' }
    );
  }

  const hasAnyValue = EXTERNAL_REF_KEYS.some((key) => isPresentValue(raw[key]));
  if (!hasAnyValue) return null;

  const provider = typeof raw.provider === 'string' ? raw.provider.trim().toLowerCase() : '';
  if (!INTEGRATION_PROVIDERS.includes(provider)) {
    throw new IntegrationContractError(
      'INVALID_EXTERNAL_REF',
      `Provedor de integração inválido ou ausente. Valores aceitos: ${INTEGRATION_PROVIDERS.join(', ')}.`,
      { field: 'externalRef.provider' }
    );
  }

  const result = { provider };

  const merchantId = cleanOptionalText(raw.merchantId, 'merchantId', EXTERNAL_REF_LIMITS.merchantId, { forbidMarkup: true });
  if (merchantId !== undefined) result.merchantId = merchantId;

  const externalCategoryId = cleanOptionalText(
    raw.externalCategoryId,
    'externalCategoryId',
    EXTERNAL_REF_LIMITS.externalCategoryId,
    { forbidMarkup: true }
  );
  if (externalCategoryId !== undefined) result.externalCategoryId = externalCategoryId;

  const externalItemId = cleanOptionalText(
    raw.externalItemId,
    'externalItemId',
    EXTERNAL_REF_LIMITS.externalItemId,
    { forbidMarkup: true }
  );
  if (externalItemId !== undefined) result.externalItemId = externalItemId;

  const externalItemName = cleanOptionalText(
    raw.externalItemName,
    'externalItemName',
    EXTERNAL_REF_LIMITS.externalItemName,
    { collapseSpaces: true }
  );
  if (externalItemName !== undefined) result.externalItemName = externalItemName;

  if (isPresentValue(raw.externalItemUrl)) {
    const normalizedUrl = isOfficialProviderUrl(provider, raw.externalItemUrl);
    if (!normalizedUrl) {
      const domain = PROVIDER_CAPABILITIES[provider].domain;
      throw new IntegrationContractError(
        'INVALID_EXTERNAL_REF',
        `A URL externa do item deve usar https:// no domínio ${domain}, sem credenciais nem porta.`,
        { field: 'externalRef.externalItemUrl', provider }
      );
    }
    result.externalItemUrl = normalizedUrl;
  }

  const syncedAt = normalizeIsoTimestamp(raw.syncedAt);
  if (syncedAt !== undefined) result.syncedAt = syncedAt;

  return result;
}

const SAFE_PUBLIC_ITEM_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Projeção pública mínima de `externalRef` para `externalBridge` (ADR 0019).
 * Nunca expõe a chave `provider` (proibida no snapshot público), `merchantId`,
 * `externalCategoryId`, `externalItemName` nem `syncedAt`.
 * Retorna `{ [provider]: { itemId?, itemUrl? } }` quando houver dado público válido, ou `null`.
 */
export function projectPublicExternalBridge(externalRef) {
  let normalized;
  try {
    normalized = normalizeExternalRef(externalRef);
  } catch {
    return null;
  }
  if (!normalized) return null;
  const entry = {};
  if (normalized.externalItemId && SAFE_PUBLIC_ITEM_ID_PATTERN.test(normalized.externalItemId)) {
    entry.itemId = normalized.externalItemId;
  }
  if (normalized.externalItemUrl) {
    entry.itemUrl = normalized.externalItemUrl;
  }
  if (!Object.keys(entry).length) return null;
  return { [normalized.provider]: entry };
}

/**
 * Valida a estrutura de um adaptador de importação de catálogo.
 */
export function assertCatalogImportAdapter(adapter) {
  if (!isPlainObject(adapter)) {
    throw new IntegrationContractError(
      'INVALID_CATALOG_ADAPTER',
      'O adaptador de importação de catálogo precisa ser um objeto.'
    );
  }

  const capabilities = getProviderCapabilities(adapter.provider);
  if (!capabilities) {
    throw new IntegrationContractError(
      'INVALID_CATALOG_ADAPTER',
      'O adaptador de importação precisa declarar um provedor conhecido em PROVIDER_CAPABILITIES.'
    );
  }

  if (!isPlainObject(adapter.capabilities)) {
    throw new IntegrationContractError(
      'INVALID_CATALOG_ADAPTER',
      'O adaptador de importação precisa expor o objeto capabilities.',
      { provider: adapter.provider }
    );
  }

  for (const flag of ['supportsCatalogImport', 'supportsDirectCart', 'singleItemDeepLink']) {
    if (typeof adapter.capabilities[flag] !== 'boolean') {
      throw new IntegrationContractError(
        'INVALID_CATALOG_ADAPTER',
        `A capacidade capabilities.${flag} deve ser booleana.`,
        { provider: adapter.provider }
      );
    }
  }

  if (
    !Array.isArray(adapter.capabilities.allowedImageHostSuffixes) ||
    !adapter.capabilities.allowedImageHostSuffixes.every((entry) => typeof entry === 'string')
  ) {
    throw new IntegrationContractError(
      'INVALID_CATALOG_ADAPTER',
      'A capacidade capabilities.allowedImageHostSuffixes deve ser uma lista de domínios.',
      { provider: adapter.provider }
    );
  }

  for (const method of CATALOG_REQUIRED_METHODS) {
    if (typeof adapter[method] !== 'function') {
      throw new IntegrationContractError(
        'INVALID_CATALOG_ADAPTER',
        `O adaptador de importação precisa implementar o método ${method}().`,
        { provider: adapter.provider }
      );
    }
  }

  for (const method of CATALOG_OPTIONAL_METHODS) {
    if (adapter[method] !== undefined && typeof adapter[method] !== 'function') {
      throw new IntegrationContractError(
        'INVALID_CATALOG_ADAPTER',
        `O método opcional ${method}() precisa ser uma função quando informado.`,
        { provider: adapter.provider }
      );
    }
  }

  return adapter;
}

/**
 * Classe base para adaptadores de importação de catálogo.
 * Subclasses devem implementar `startAuth`, `completeAuth`, `fetchCatalog` e `normalizeCatalog`;
 * `refreshAuth` e `revokeAuth` são opcionais.
 */
export class CatalogImportAdapter {
  constructor({ provider, capabilities } = {}) {
    const defaultCapabilities = getProviderCapabilities(provider);
    if (!defaultCapabilities) {
      throw new IntegrationContractError(
        'INVALID_CATALOG_ADAPTER',
        'Provedor inválido ao inicializar CatalogImportAdapter.'
      );
    }
    this.provider = provider;
    this.capabilities = Object.freeze({
      ...(capabilities ?? defaultCapabilities),
      allowedImageHostSuffixes: Object.freeze([
        ...((capabilities ?? defaultCapabilities).allowedImageHostSuffixes ?? [])
      ])
    });
  }

  async startAuth(_ctx) {
    throw new IntegrationContractError('NOT_IMPLEMENTED', `startAuth() não implementado para ${this.provider}.`, {
      status: 501,
      provider: this.provider
    });
  }

  async completeAuth(_ctx) {
    throw new IntegrationContractError('NOT_IMPLEMENTED', `completeAuth() não implementado para ${this.provider}.`, {
      status: 501,
      provider: this.provider
    });
  }

  async fetchCatalog(_ctx) {
    throw new IntegrationContractError('NOT_IMPLEMENTED', `fetchCatalog() não implementado para ${this.provider}.`, {
      status: 501,
      provider: this.provider
    });
  }

  normalizeCatalog(_rawPayload, _options = {}) {
    throw new IntegrationContractError('NOT_IMPLEMENTED', `normalizeCatalog() não implementado para ${this.provider}.`, {
      status: 501,
      provider: this.provider
    });
  }
}

/**
 * Valida o retorno normalizado de `normalizeCatalog()`.
 */
export function validateNormalizedCatalog(result, expectedProvider) {
  if (!isPlainObject(result)) {
    throw new IntegrationContractError(
      'INVALID_NORMALIZED_CATALOG',
      'O catálogo normalizado precisa ser um objeto.'
    );
  }
  const provider = result.provider;
  if (!getProviderCapabilities(provider) || (expectedProvider && provider !== expectedProvider)) {
    throw new IntegrationContractError(
      'INVALID_NORMALIZED_CATALOG',
      'O catálogo normalizado possui provedor ausente ou incompatível.',
      { provider }
    );
  }
  if (result.merchantId !== undefined && result.merchantId !== null && typeof result.merchantId !== 'string') {
    throw new IntegrationContractError(
      'INVALID_NORMALIZED_CATALOG',
      'merchantId deve ser uma string quando presente.',
      { provider }
    );
  }
  if (typeof result.fetchedAt !== 'string' || !ISO_DATETIME_PATTERN.test(result.fetchedAt) || !Number.isFinite(Date.parse(result.fetchedAt))) {
    throw new IntegrationContractError(
      'INVALID_NORMALIZED_CATALOG',
      'fetchedAt deve ser uma data/hora ISO 8601 válida.',
      { provider }
    );
  }
  if (!Array.isArray(result.categories)) {
    throw new IntegrationContractError(
      'INVALID_NORMALIZED_CATALOG',
      'categories deve ser uma lista de categorias normalizadas.',
      { provider }
    );
  }
  for (let catIdx = 0; catIdx < result.categories.length; catIdx += 1) {
    const category = result.categories[catIdx];
    if (!isPlainObject(category) || typeof category.externalCategoryId !== 'string' || typeof category.name !== 'string' || !Array.isArray(category.items)) {
      throw new IntegrationContractError(
        'INVALID_NORMALIZED_CATALOG',
        `Categoria normalizada inválida no índice ${catIdx}.`,
        { provider, field: `categories.${catIdx}` }
      );
    }
  }
  if (!Array.isArray(result.warnings)) {
    throw new IntegrationContractError(
      'INVALID_NORMALIZED_CATALOG',
      'warnings deve ser uma lista (mesmo que vazia).',
      { provider }
    );
  }
  return result;
}

/**
 * Valida um adaptador de ponte de checkout.
 * Impede que provedores sem suporte oficial declarem `supportsDirectCart: true`.
 */
export function assertCheckoutBridgeAdapter(adapter) {
  if (!isPlainObject(adapter)) {
    throw new IntegrationContractError(
      'INVALID_CHECKOUT_BRIDGE',
      'O adaptador de ponte de checkout precisa ser um objeto.'
    );
  }
  const capabilities = getProviderCapabilities(adapter.provider);
  if (!capabilities) {
    throw new IntegrationContractError(
      'INVALID_CHECKOUT_BRIDGE',
      'O adaptador de ponte de checkout precisa declarar um provedor conhecido.'
    );
  }
  if (typeof adapter.supportsDirectCart !== 'boolean') {
    throw new IntegrationContractError(
      'INVALID_CHECKOUT_BRIDGE',
      'supportsDirectCart precisa ser um booleano.',
      { provider: adapter.provider }
    );
  }
  if (adapter.supportsDirectCart && !capabilities.supportsDirectCart) {
    throw new IntegrationContractError(
      'DIRECT_CART_UNSUPPORTED',
      `O provedor ${capabilities.label} não suporta carrinho direto homologado; mantenha supportsDirectCart como false.`,
      { provider: adapter.provider }
    );
  }
  if (typeof adapter.buildCheckoutPlan !== 'function') {
    throw new IntegrationContractError(
      'INVALID_CHECKOUT_BRIDGE',
      'O adaptador de ponte de checkout precisa implementar buildCheckoutPlan().',
      { provider: adapter.provider }
    );
  }
  return adapter;
}

/**
 * Classe base para adaptadores de ponte de checkout entre a vitrine e o aplicativo externo.
 */
export class CheckoutBridgeAdapter {
  constructor({ provider, supportsDirectCart } = {}) {
    const capabilities = getProviderCapabilities(provider);
    if (!capabilities) {
      throw new IntegrationContractError(
        'INVALID_CHECKOUT_BRIDGE',
        'Provedor inválido ao inicializar CheckoutBridgeAdapter.'
      );
    }
    const resolvedDirectCart = supportsDirectCart === undefined ? capabilities.supportsDirectCart : supportsDirectCart;
    if (typeof resolvedDirectCart !== 'boolean') {
      throw new IntegrationContractError(
        'INVALID_CHECKOUT_BRIDGE',
        'supportsDirectCart precisa ser um booleano.',
        { provider }
      );
    }
    if (resolvedDirectCart && !capabilities.supportsDirectCart) {
      throw new IntegrationContractError(
        'DIRECT_CART_UNSUPPORTED',
        `O provedor ${capabilities.label} não suporta carrinho direto homologado.`,
        { provider }
      );
    }
    this.provider = provider;
    this.supportsDirectCart = resolvedDirectCart;
  }

  buildCheckoutPlan(_params) {
    throw new IntegrationContractError('NOT_IMPLEMENTED', `buildCheckoutPlan() não implementado para ${this.provider}.`, {
      status: 501,
      provider: this.provider
    });
  }
}

/**
 * Valida o plano devolvido por `buildCheckoutPlan()`, garantindo fallback para
 * `assisted_handoff` ou `direct_url` quando `supportsDirectCart === false`.
 */
export function validateCheckoutPlan(plan, { supportsDirectCart } = {}) {
  if (!isPlainObject(plan)) {
    throw new IntegrationContractError(
      'INVALID_CHECKOUT_PLAN',
      'O plano de checkout precisa ser um objeto.'
    );
  }
  const capabilities = getProviderCapabilities(plan.provider);
  if (!capabilities) {
    throw new IntegrationContractError(
      'INVALID_CHECKOUT_PLAN',
      'O plano de checkout precisa informar um provedor conhecido.'
    );
  }
  if (!CHECKOUT_PLAN_MODES.includes(plan.mode)) {
    throw new IntegrationContractError(
      'INVALID_CHECKOUT_PLAN',
      `Modo de checkout inválido: ${String(plan.mode)}.`,
      { provider: plan.provider }
    );
  }
  const effectiveDirectCart = supportsDirectCart ?? capabilities.supportsDirectCart;
  if (!effectiveDirectCart && plan.mode === 'direct_cart') {
    throw new IntegrationContractError(
      'DIRECT_CART_UNSUPPORTED',
      `Quando supportsDirectCart é false, o plano precisa usar assisted_handoff ou direct_url.`,
      { provider: plan.provider }
    );
  }
  if (typeof plan.label !== 'string' || !plan.label.trim()) {
    throw new IntegrationContractError('INVALID_CHECKOUT_PLAN', 'label é obrigatório no plano de checkout.', {
      provider: plan.provider
    });
  }
  if (plan.primaryUrl !== null && plan.primaryUrl !== undefined) {
    const validPrimary = capabilities.domain
      ? isOfficialProviderUrl(plan.provider, plan.primaryUrl)
      : parseStrictHttpsUrl(plan.primaryUrl)?.href ?? null;
    if (!validPrimary) {
      throw new IntegrationContractError(
        'INVALID_CHECKOUT_PLAN',
        `primaryUrl inválida para ${capabilities.label}.`,
        { provider: plan.provider, field: 'primaryUrl' }
      );
    }
  }
  if (typeof plan.singleItemDirect !== 'boolean') {
    throw new IntegrationContractError('INVALID_CHECKOUT_PLAN', 'singleItemDirect deve ser booleano.', {
      provider: plan.provider
    });
  }
  if (!Array.isArray(plan.items)) {
    throw new IntegrationContractError('INVALID_CHECKOUT_PLAN', 'items deve ser uma lista.', {
      provider: plan.provider
    });
  }
  for (let idx = 0; idx < plan.items.length; idx += 1) {
    const item = plan.items[idx];
    if (
      !isPlainObject(item) ||
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      typeof item.choiceLabel !== 'string' ||
      typeof item.lineTotal !== 'string'
    ) {
      throw new IntegrationContractError(
        'INVALID_CHECKOUT_PLAN',
        `Item inválido no plano de checkout (índice ${idx}).`,
        { provider: plan.provider, field: `items.${idx}` }
      );
    }
    if (item.itemUrl !== null && item.itemUrl !== undefined) {
      const validItemUrl = capabilities.domain
        ? isOfficialProviderUrl(plan.provider, item.itemUrl)
        : parseStrictHttpsUrl(item.itemUrl)?.href ?? null;
      if (!validItemUrl) {
        throw new IntegrationContractError(
          'INVALID_CHECKOUT_PLAN',
          `itemUrl inválida no item ${idx} para ${capabilities.label}.`,
          { provider: plan.provider, field: `items.${idx}.itemUrl` }
        );
      }
    }
  }
  if (typeof plan.copyText !== 'string' || typeof plan.notice !== 'string') {
    throw new IntegrationContractError(
      'INVALID_CHECKOUT_PLAN',
      'copyText e notice devem ser textos no plano de checkout.',
      { provider: plan.provider }
    );
  }
  return plan;
}

function normalizePriceCents(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= ITEM_OPTION_LIMITS.maxPriceCents ? value : null;
}

/**
 * Converte um item canônico intermediário (produzido por `normalizeCatalog`) em
 * estrutura compatível com o rascunho da Vitrine e `web/assets/item-options.mjs`.
 * Retorna `{ item, warnings, needsReview }`; nunca aprova publicação automática.
 */
export function mapCanonicalDraftItem(rawCanonical, options = {}) {
  const warnings = [];
  let needsReview = false;

  const source = isPlainObject(rawCanonical) ? rawCanonical : {};
  const externalRef = source.externalRef ? normalizeExternalRef(source.externalRef) : null;
  const fallbackId = options.fallbackId ?? 'item-importado';
  const id = slugifyOptionId(source.id ?? source.externalItemId ?? source.name, fallbackId);

  const rawName = typeof source.name === 'string' ? source.name.replace(/\s+/g, ' ').trim() : '';
  const name = rawName ? rawName.slice(0, 120) : 'Item importado sem nome';
  if (!rawName) {
    needsReview = true;
    warnings.push('Nome do item ausente na origem; revisá-lo antes de ativar na vitrine.');
  }

  const description = typeof source.description === 'string' ? source.description.replace(/\s+/g, ' ').trim().slice(0, 500) : '';

  const draft = {
    id,
    name,
    priceCents: 0,
    active: false
  };
  if (description) draft.description = description;
  if (externalRef) draft.externalRef = externalRef;

  if (source.imageUrl) {
    const provider = externalRef?.provider ?? options.provider;
    const allowedImage = provider ? isAllowedProviderImageUrl(provider, source.imageUrl) : null;
    if (allowedImage) {
      // Mantida apenas no rascunho para referência visual; a vitrine pública usa CSP img-src 'self'.
      draft.externalImageUrl = allowedImage;
      warnings.push('Imagem externa registrada apenas para referência; envie WebP pelo painel para exibir na vitrine pública.');
    } else {
      warnings.push('URL de imagem descartada porque não pertence aos domínios permitidos do provedor.');
    }
  }

  const rawSizes = Array.isArray(source.sizes) ? source.sizes : [];
  if (rawSizes.length >= ITEM_OPTION_LIMITS.minSizes) {
    const seenSizeIds = new Set();
    const mappedSizes = [];
    for (let idx = 0; idx < rawSizes.length; idx += 1) {
      if (mappedSizes.length >= ITEM_OPTION_LIMITS.maxSizes) {
        warnings.push(`Mais de ${ITEM_OPTION_LIMITS.maxSizes} tamanhos encontrados; tamanhos excedentes foram ignorados.`);
        needsReview = true;
        break;
      }
      const entry = rawSizes[idx];
      const sizeLabel = typeof entry?.label === 'string' ? entry.label.trim().slice(0, ITEM_OPTION_LIMITS.sizeLabel) : '';
      const sizePrice = normalizePriceCents(entry?.priceCents);
      if (!sizeLabel || sizePrice === null || sizePrice === 0) {
        warnings.push(`Tamanho no índice ${idx} ignorado por falta de nome ou preço positivo válido.`);
        needsReview = true;
        continue;
      }
      let sizeId = slugifyOptionId(entry?.id ?? sizeLabel, `tam-${idx + 1}`);
      if (seenSizeIds.has(sizeId)) sizeId = `tam-${idx + 1}`;
      seenSizeIds.add(sizeId);
      mappedSizes.push({ id: sizeId, label: sizeLabel, priceCents: sizePrice });
    }
    if (mappedSizes.length >= ITEM_OPTION_LIMITS.minSizes) {
      draft.sizes = mappedSizes;
    } else if (mappedSizes.length === 1) {
      warnings.push('Apenas 1 tamanho válido foi encontrado; o preço foi promovido para o preço base do item.');
      draft.priceCents = mappedSizes[0].priceCents;
      needsReview = true;
    }
  } else if (rawSizes.length === 1) {
    const onlySizePrice = normalizePriceCents(rawSizes[0]?.priceCents);
    if (onlySizePrice && onlySizePrice > 0) {
      draft.priceCents = onlySizePrice;
    }
    warnings.push('Item possuía apenas 1 tamanho; tamanhos exigem entre 2 e 4 opções na Vitrine.');
    needsReview = true;
  }

  const basePrice = normalizePriceCents(source.priceCents);
  if (basePrice !== null && basePrice > 0) {
    draft.priceCents = basePrice;
  } else if (Array.isArray(draft.sizes) && draft.sizes.length > 0) {
    draft.priceCents = draft.sizes[0].priceCents;
  } else if (draft.priceCents === 0) {
    needsReview = true;
    warnings.push('Preço ausente ou zerado na origem; o item foi importado inativo para revisão.');
  }

  if (source.halfAndHalf === true) {
    draft.halfAndHalf = true;
    if (Array.isArray(source.unsupportedFractions) && source.unsupportedFractions.length > 0) {
      warnings.push(`Frações adicionais (${source.unsupportedFractions.join(', ')}) não são suportadas; apenas meio a meio (2 sabores) foi mantido.`);
    }
  }

  if (isPlainObject(source.extras) && Array.isArray(source.extras.choices) && source.extras.choices.length > 0) {
    const extrasLabel = typeof source.extras.label === 'string' && source.extras.label.trim()
      ? source.extras.label.trim().slice(0, ITEM_OPTION_LIMITS.extrasLabel)
      : 'Adicional';
    const validSizeIds = new Set((draft.sizes ?? []).map((size) => size.id));
    const seenExtraIds = new Set();
    const mappedChoices = [];
    for (let idx = 0; idx < source.extras.choices.length; idx += 1) {
      if (mappedChoices.length >= ITEM_OPTION_LIMITS.maxExtraChoices) {
        warnings.push(`Grupo "${extrasLabel}" excede ${ITEM_OPTION_LIMITS.maxExtraChoices} opções; opções excedentes foram ignoradas.`);
        needsReview = true;
        break;
      }
      const choice = source.extras.choices[idx];
      const choiceLabel = typeof choice?.label === 'string' ? choice.label.trim().slice(0, ITEM_OPTION_LIMITS.extraChoiceLabel) : '';
      const choicePrice = normalizePriceCents(choice?.priceCents);
      if (!choiceLabel || choicePrice === null) {
        warnings.push(`Opção no índice ${idx} de "${extrasLabel}" ignorada por nome ou preço inválido.`);
        needsReview = true;
        continue;
      }
      let choiceId = slugifyOptionId(choice?.id ?? choiceLabel, `op-${idx + 1}`);
      if (seenExtraIds.has(choiceId)) choiceId = `op-${idx + 1}`;
      seenExtraIds.add(choiceId);
      const entry = { id: choiceId, label: choiceLabel, priceCents: choicePrice };
      if (isPlainObject(choice.prices) && validSizeIds.size > 0) {
        const pricesBySize = {};
        for (const [sizeId, cents] of Object.entries(choice.prices)) {
          const valid = normalizePriceCents(cents);
          if (validSizeIds.has(sizeId) && valid !== null) pricesBySize[sizeId] = valid;
        }
        if (Object.keys(pricesBySize).length > 0) entry.prices = pricesBySize;
      }
      mappedChoices.push(entry);
    }
    if (mappedChoices.length > 0) {
      draft.extras = { label: extrasLabel, choices: mappedChoices };
    }
  }

  if (Array.isArray(source.ignoredGroups) && source.ignoredGroups.length > 0) {
    warnings.push(`Grupos extras não mapeados automaticamente: ${source.ignoredGroups.join(', ')}.`);
    needsReview = true;
  }

  if (!needsReview && draft.priceCents > 0) {
    draft.active = options.activateIfComplete === true;
  }

  return { item: draft, warnings, needsReview };
}

function freezeDeep(value) {
  if (!value || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    freezeDeep(value[key]);
  }
  return value;
}

/**
 * Documentação executável dos 4 cenários canônicos de mapeamento (item simples,
 * pizza meio a meio, item com tamanhos/adicionais e campos ausentes).
 */
export const CANONICAL_MAPPING_EXAMPLES = freezeDeep({
  simpleItem: {
    scenario: 'Item simples com preço único e URL oficial de item (iFood)',
    canonical: {
      externalItemId: 'd880d043-6702-4bce-aafc-6a5aa7a265ff',
      name: 'Refrigerante Lata 350 ml',
      description: 'Bebida gelada em lata.',
      priceCents: 700,
      externalRef: {
        provider: 'ifood',
        merchantId: '0486d96f-e217-4e30-a70c-4553f386a142',
        externalCategoryId: 'cat-bebidas',
        externalItemId: 'd880d043-6702-4bce-aafc-6a5aa7a265ff',
        externalItemName: 'Refrigerante Lata 350 ml',
        externalItemUrl: 'https://www.ifood.com.br/delivery/belo-horizonte-mg/forno-de-minas/0486d96f-e217-4e30-a70c-4553f386a142?prato=d880d043-6702-4bce-aafc-6a5aa7a265ff',
        syncedAt: '2027-01-01T12:00:00.000Z'
      }
    },
    expectedDraftItem: {
      id: 'd880d043-6702-4bce-aafc-6a5aa7a265ff',
      name: 'Refrigerante Lata 350 ml',
      priceCents: 700,
      active: false,
      description: 'Bebida gelada em lata.',
      externalRef: {
        provider: 'ifood',
        merchantId: '0486d96f-e217-4e30-a70c-4553f386a142',
        externalCategoryId: 'cat-bebidas',
        externalItemId: 'd880d043-6702-4bce-aafc-6a5aa7a265ff',
        externalItemName: 'Refrigerante Lata 350 ml',
        externalItemUrl: 'https://www.ifood.com.br/delivery/belo-horizonte-mg/forno-de-minas/0486d96f-e217-4e30-a70c-4553f386a142?prato=d880d043-6702-4bce-aafc-6a5aa7a265ff',
        syncedAt: '2027-01-01T12:00:00.000Z'
      }
    },
    expectedPublicBridge: {
      ifood: {
        itemId: 'd880d043-6702-4bce-aafc-6a5aa7a265ff',
        itemUrl: 'https://www.ifood.com.br/delivery/belo-horizonte-mg/forno-de-minas/0486d96f-e217-4e30-a70c-4553f386a142?prato=d880d043-6702-4bce-aafc-6a5aa7a265ff'
      }
    }
  },
  halfAndHalfPizza: {
    scenario: 'Pizza meio a meio com tamanhos e borda por tamanho (grupos CRUST e frações 3/4 geram avisos)',
    canonical: {
      externalItemId: 'pizza-calabresa',
      name: 'Calabresa',
      description: 'Molho de tomate, mussarela, calabresa fatiada e cebola.',
      priceCents: 5490,
      halfAndHalf: true,
      unsupportedFractions: [3, 4],
      sizes: [
        { id: 'media', label: 'Média', priceCents: 4490 },
        { id: 'grande', label: 'Grande', priceCents: 5490 },
        { id: 'gigante', label: 'Gigante', priceCents: 6990 }
      ],
      extras: {
        label: 'Borda',
        choices: [
          {
            id: 'catupiry',
            label: 'Catupiry',
            priceCents: 1000,
            prices: { media: 800, grande: 1000, gigante: 1200 }
          },
          {
            id: 'cheddar',
            label: 'Cheddar',
            priceCents: 1000,
            prices: { media: 800, grande: 1000, gigante: 1200 }
          }
        ]
      },
      ignoredGroups: ['CRUST'],
      externalRef: {
        provider: 'ifood',
        merchantId: 'merchant-pizza-01',
        externalCategoryId: 'cat-pizzas',
        externalItemId: 'pizza-calabresa',
        externalItemName: 'Pizza Calabresa',
        syncedAt: '2027-01-01T12:00:00.000Z'
      }
    },
    expectedNeedsReview: true,
    expectedWarningFragments: ['Frações adicionais (3, 4)', 'CRUST']
  },
  sizedWithExtras: {
    scenario: 'Item com tamanhos e adicional opcional de escolha única (99Food, sem deep link por item)',
    canonical: {
      externalItemId: 'acai-tigela',
      name: 'Açaí na Tigela',
      description: 'Açaí tradicional acompanhado de granola.',
      priceCents: 2200,
      sizes: [
        { id: 'p300', label: '300 ml', priceCents: 1600 },
        { id: 'p500', label: '500 ml', priceCents: 2200 }
      ],
      extras: {
        label: 'Cobertura',
        choices: [
          { id: 'leite-condensado', label: 'Leite condensado', priceCents: 0 },
          { id: 'mel', label: 'Mel', priceCents: 200 }
        ]
      },
      externalRef: {
        provider: 'food99',
        merchantId: 'shop-99-001',
        externalCategoryId: 'cat-sobremesas',
        externalItemId: 'acai-tigela',
        externalItemName: 'Açaí na Tigela',
        syncedAt: '2027-01-01T12:00:00.000Z'
      }
    },
    expectedPublicBridge: {
      food99: {
        itemId: 'acai-tigela'
      }
    }
  },
  missingFields: {
    scenario: 'Item vindo com campos obrigatórios ausentes (sem nome, sem preço, sem categoria e sem URL)',
    canonical: {
      externalItemId: 'item-incompleto-01',
      name: '',
      priceCents: 0,
      externalRef: {
        provider: 'food99',
        externalItemId: 'item-incompleto-01'
      }
    },
    expectedDraftItem: {
      id: 'item-incompleto-01',
      name: 'Item importado sem nome',
      priceCents: 0,
      active: false,
      externalRef: {
        provider: 'food99',
        externalItemId: 'item-incompleto-01'
      }
    },
    expectedNeedsReview: true,
    expectedWarningFragments: ['Nome do item ausente', 'Preço ausente ou zerado']
  }
});
