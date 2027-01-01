// Adaptador oficial 99Food Open Platform (vínculo por app_shop_id + OAuth).
// Compatível com Cloudflare Workers: zero timers, fetch ou aleatórios no escopo global.
// Nunca expõe tokens, segredos ou corpos brutos em mensagens de erro.

import { ITEM_OPTION_LIMITS } from '../../../web/assets/item-options.mjs';
import {
  PROVIDER_CAPABILITIES,
  IntegrationContractError,
  isAllowedProviderImageUrl,
  isOfficialProviderUrl,
  normalizeExternalRef,
  validateNormalizedCatalog
} from '../contracts.mjs';

export const DEFAULT_FOOD99_API_BASE = 'https://openapi.food.99app.com';
export const DEFAULT_FOOD99_AUTH_URL = 'https://open.99app.com/oauth/authorize';
export const DEFAULT_FOOD99_TIMEOUT_MS = 8000;
const MAX_NAME_LENGTH = 160;
const MAX_DESCRIPTION_LENGTH = 280;
const SAFE_SHOP_ID_PATTERN = /^[A-Za-z0-9._-]{1,120}$/;
const DANGEROUS_TEXT_PATTERN =
  /\b(?:javascript|vbscript)\s*:|(?:^|[\s"'=(])data\s*:|<\s*\/?\s*(?:script|iframe|object|embed|svg|img|style|link|meta)\b|\bon[a-z]+\s*=/i;

export class Food99ApiError extends Error {
  constructor(code, message, { status = 502, retryable = false } = {}) {
    super(message);
    this.name = 'Food99ApiError';
    this.provider = 'food99';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function validateApiBase(apiBase) {
  let parsed;
  try {
    parsed = new URL(apiBase);
  } catch {
    throw new IntegrationContractError('INVALID_API_BASE', 'URL base da API da 99Food inválida.', {
      provider: 'food99',
      status: 400
    });
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new IntegrationContractError(
      'INVALID_API_BASE',
      'A URL base da API da 99Food deve usar HTTPS sem credenciais.',
      { provider: 'food99', status: 400 }
    );
  }
  return parsed.href.replace(/\/+$/, '');
}

function classifyHttpError(status) {
  if (status === 401) {
    return new Food99ApiError(
      'FOOD99_UNAUTHORIZED',
      'Autorização da 99Food expirada ou inválida. Reconecte a loja.',
      { status: 401, retryable: false }
    );
  }
  if (status === 403) {
    return new Food99ApiError(
      'FOOD99_FORBIDDEN',
      'O aplicativo não tem permissão para acessar este cardápio na 99Food.',
      { status: 403, retryable: false }
    );
  }
  if (status === 404) {
    return new Food99ApiError(
      'FOOD99_NOT_FOUND',
      'Loja ou cardápio não encontrado na 99Food.',
      { status: 404, retryable: false }
    );
  }
  if (status === 429) {
    return new Food99ApiError(
      'FOOD99_RATE_LIMITED',
      'Limite de requisições da 99Food atingido. Aguarde antes de tentar novamente.',
      { status: 429, retryable: true }
    );
  }
  if (status >= 500) {
    return new Food99ApiError(
      'FOOD99_UNAVAILABLE',
      'Serviço da 99Food temporariamente indisponível.',
      { status: 502, retryable: true }
    );
  }
  return new Food99ApiError(
    'FOOD99_REQUEST_FAILED',
    `A requisição à 99Food falhou (HTTP ${status}).`,
    { status: status >= 400 ? status : 502, retryable: false }
  );
}

function classifyErrno(errno) {
  if (errno === 401 || errno === 10001 || errno === 10002) {
    return new Food99ApiError(
      'FOOD99_UNAUTHORIZED',
      'Autorização da 99Food expirada ou inválida. Reconecte a loja.',
      { status: 401, retryable: false }
    );
  }
  if (errno === 403 || errno === 10003) {
    return new Food99ApiError(
      'FOOD99_FORBIDDEN',
      'Permissão insuficiente para a loja informada na 99Food.',
      { status: 403, retryable: false }
    );
  }
  if (errno === 429 || errno === 10029) {
    return new Food99ApiError(
      'FOOD99_RATE_LIMITED',
      'Limite de requisições da 99Food atingido. Tente novamente em instantes.',
      { status: 429, retryable: true }
    );
  }
  return new Food99ApiError(
    'FOOD99_API_ERROR',
    'A API da 99Food recusou a solicitação.',
    { status: 502, retryable: false }
  );
}

function sanitizeText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const truncated = Array.from(cleaned).slice(0, maxLength).join('').trim();
  if (DANGEROUS_TEXT_PATTERN.test(truncated)) return '';
  return truncated;
}

function slugifyId(value, fallback) {
  const cleaned = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return cleaned || fallback;
}

function assertShopId(raw) {
  const value = raw !== undefined && raw !== null ? String(raw).trim() : '';
  if (!SAFE_SHOP_ID_PATTERN.test(value) || value.includes('..')) {
    throw new IntegrationContractError('INVALID_SHOP_ID', 'Informe um app_shop_id válido da 99Food.', {
      provider: 'food99',
      status: 400
    });
  }
  return value;
}

function toPriceCents(rawItem) {
  if (Number.isSafeInteger(rawItem?.priceCents) && rawItem.priceCents >= 0) return rawItem.priceCents;
  if (Number.isSafeInteger(rawItem?.price_cents) && rawItem.price_cents >= 0) return rawItem.price_cents;
  const raw = rawItem?.price ?? rawItem?.unit_price ?? rawItem?.sale_price ?? rawItem;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    const cents = Math.round(raw * 100);
    return Number.isSafeInteger(cents) && cents <= ITEM_OPTION_LIMITS.maxPriceCents ? cents : null;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/R\$/gi, '').trim();
    if (!cleaned || cleaned.startsWith('-')) return null;
    const normalized = cleaned.includes(',')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned;
    const num = Number(normalized);
    if (!Number.isFinite(num) || num < 0) return null;
    const cents = Math.round(num * 100);
    return Number.isSafeInteger(cents) && cents <= ITEM_OPTION_LIMITS.maxPriceCents ? cents : null;
  }
  return null;
}

function resolveActiveStatus(rawItem) {
  if (typeof rawItem?.active === 'boolean') return rawItem.active;
  if (typeof rawItem?.available === 'boolean') return rawItem.available;
  const rawStatus = rawItem?.status;
  if (rawStatus === 1 || rawStatus === '1') return true;
  if (rawStatus === 0 || rawStatus === 2 || rawStatus === '0' || rawStatus === '2') return false;
  const status = typeof rawStatus === 'string' ? rawStatus.trim().toUpperCase() : '';
  if (status === 'AVAILABLE' || status === 'ACTIVE' || status === 'ONLINE') return true;
  if (status === 'UNAVAILABLE' || status === 'PAUSED' || status === 'OFFLINE' || status === 'SOLD_OUT' || status === 'INACTIVE') {
    return false;
  }
  return true;
}

function normalizeSizes(rawItem, warnings, externalItemId) {
  const sourceList = Array.isArray(rawItem?.sizes)
    ? rawItem.sizes
    : Array.isArray(rawItem?.sku_list)
      ? rawItem.sku_list
      : Array.isArray(rawItem?.specs)
        ? rawItem.specs
        : null;
  if (!sourceList || sourceList.length === 0) return undefined;

  const seen = new Set();
  const sizes = [];
  for (let idx = 0; idx < sourceList.length; idx += 1) {
    if (sizes.length >= ITEM_OPTION_LIMITS.maxSizes) {
      warnings.push({
        code: 'SIZES_TRUNCATED',
        externalItemId,
        message: `Item possui mais de ${ITEM_OPTION_LIMITS.maxSizes} tamanhos; excedentes foram ignorados.`
      });
      break;
    }
    const entry = sourceList[idx];
    const label = sanitizeText(entry?.label ?? entry?.name ?? entry?.spec ?? '', ITEM_OPTION_LIMITS.sizeLabel);
    const priceCents = toPriceCents(entry);
    if (!label || !priceCents || priceCents <= 0) continue;
    let id = slugifyId(entry?.id ?? entry?.sku_id ?? label, `tam-${idx + 1}`);
    if (seen.has(id)) id = `tam-${idx + 1}`;
    seen.add(id);
    sizes.push({ id, label, priceCents });
  }

  if (sizes.length === 1) {
    warnings.push({
      code: 'SINGLE_SIZE_PROMOTED',
      externalItemId,
      message: 'Apenas 1 tamanho válido foi encontrado; o preço foi tratado como preço único.'
    });
    return { promotedPriceCents: sizes[0].priceCents };
  }
  return sizes.length >= ITEM_OPTION_LIMITS.minSizes ? { sizes } : undefined;
}

function normalizeExtras(rawItem, validSizeIds, warnings, externalItemId) {
  if (rawItem?.extras && typeof rawItem.extras === 'object' && Array.isArray(rawItem.extras.choices)) {
    const label = sanitizeText(rawItem.extras.label ?? 'Adicional', ITEM_OPTION_LIMITS.extrasLabel) || 'Adicional';
    const seen = new Set();
    const choices = [];
    for (let idx = 0; idx < rawItem.extras.choices.length; idx += 1) {
      if (choices.length >= ITEM_OPTION_LIMITS.maxExtraChoices) {
        warnings.push({
          code: 'EXTRAS_TRUNCATED',
          externalItemId,
          message: `Grupo "${label}" excede ${ITEM_OPTION_LIMITS.maxExtraChoices} opções; excedentes foram ignorados.`
        });
        break;
      }
      const rawChoice = rawItem.extras.choices[idx];
      const choiceLabel = sanitizeText(rawChoice?.label ?? rawChoice?.name ?? '', ITEM_OPTION_LIMITS.extraChoiceLabel);
      const priceCents = toPriceCents(rawChoice) ?? 0;
      if (!choiceLabel) continue;
      let id = slugifyId(rawChoice?.id ?? choiceLabel, `op-${idx + 1}`);
      if (seen.has(id)) id = `op-${idx + 1}`;
      seen.add(id);
      const entry = { id, label: choiceLabel, priceCents };
      if (rawChoice?.prices && typeof rawChoice.prices === 'object' && validSizeIds.size > 0) {
        const mappedPrices = {};
        for (const [sizeId, cents] of Object.entries(rawChoice.prices)) {
          if (validSizeIds.has(sizeId) && Number.isSafeInteger(cents) && cents >= 0) {
            mappedPrices[sizeId] = cents;
          }
        }
        if (Object.keys(mappedPrices).length > 0) entry.prices = mappedPrices;
      }
      choices.push(entry);
    }
    return choices.length > 0 ? { label, choices } : undefined;
  }

  const groups = Array.isArray(rawItem?.modifier_groups)
    ? rawItem.modifier_groups
    : Array.isArray(rawItem?.addons)
      ? rawItem.addons
      : [];
  if (groups.length === 0) return undefined;

  let extras;
  for (const group of groups) {
    const label = sanitizeText(group?.name ?? group?.title ?? 'Adicional', ITEM_OPTION_LIMITS.extrasLabel) || 'Adicional';
    const rawChoices = Array.isArray(group?.modifiers)
      ? group.modifiers
      : Array.isArray(group?.options)
        ? group.options
        : Array.isArray(group?.items)
          ? group.items
          : [];
    if (rawChoices.length === 0) continue;
    if (extras) {
      warnings.push({
        code: 'MODIFIER_GROUP_IGNORED',
        externalItemId,
        message: `Grupo adicional "${label}" não foi mapeado automaticamente.`
      });
      continue;
    }
    const seen = new Set();
    const choices = [];
    for (let idx = 0; idx < rawChoices.length; idx += 1) {
      if (choices.length >= ITEM_OPTION_LIMITS.maxExtraChoices) {
        warnings.push({
          code: 'EXTRAS_TRUNCATED',
          externalItemId,
          message: `Grupo "${label}" excede ${ITEM_OPTION_LIMITS.maxExtraChoices} opções; excedentes foram ignorados.`
        });
        break;
      }
      const opt = rawChoices[idx];
      const optLabel = sanitizeText(opt?.name ?? opt?.label ?? '', ITEM_OPTION_LIMITS.extraChoiceLabel);
      const optPrice = toPriceCents(opt) ?? 0;
      if (!optLabel) continue;
      let id = slugifyId(opt?.id ?? opt?.modifier_id ?? optLabel, `op-${idx + 1}`);
      if (seen.has(id)) id = `op-${idx + 1}`;
      seen.add(id);
      choices.push({ id, label: optLabel, priceCents: optPrice });
    }
    if (choices.length > 0) extras = { label, choices };
  }
  return extras;
}

function normalizeIsoTimestamp(value) {
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value.trim());
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return new Date().toISOString();
}

function normalizeTokenResponse(body, fallbackShopId) {
  const data = body?.data && typeof body.data === 'object' ? body.data : body;
  const accessToken = typeof (data?.access_token ?? data?.accessToken) === 'string'
    ? (data.access_token ?? data.accessToken).trim()
    : '';
  if (!accessToken) {
    throw new Food99ApiError('FOOD99_INVALID_TOKEN_RESPONSE', 'A 99Food não retornou um token de acesso válido.', {
      status: 502
    });
  }
  const refreshRaw = data?.refresh_token ?? data?.refreshToken;
  const expiresRaw = Number(data?.expires_in ?? data?.expiresIn);
  const shopId = data?.app_shop_id ?? data?.appShopId ?? fallbackShopId ?? null;
  const scopeRaw = data?.scope;
  const scopes = Array.isArray(scopeRaw)
    ? scopeRaw.filter((s) => typeof s === 'string')
    : typeof scopeRaw === 'string' && scopeRaw.trim()
      ? scopeRaw.trim().split(/[\s,]+/)
      : [];

  return {
    accessToken,
    refreshToken: typeof refreshRaw === 'string' && refreshRaw.trim() ? refreshRaw.trim() : null,
    tokenType: typeof (data?.token_type ?? data?.tokenType) === 'string'
      ? (data.token_type ?? data.tokenType)
      : 'bearer',
    expiresIn: Number.isFinite(expiresRaw) && expiresRaw > 0 ? Math.floor(expiresRaw) : null,
    appShopId: shopId !== null && shopId !== undefined ? String(shopId) : null,
    merchantId: shopId !== null && shopId !== undefined ? String(shopId) : null,
    scopes
  };
}

/**
 * Cria o adaptador de catálogo da 99Food Open Platform seguindo `CatalogImportAdapter`.
 */
export function createFood99Adapter({
  env = {},
  fetchImpl = globalThis.fetch,
  apiBase = DEFAULT_FOOD99_API_BASE,
  authUrl = DEFAULT_FOOD99_AUTH_URL,
  timeoutMs = DEFAULT_FOOD99_TIMEOUT_MS
} = {}) {
  const base = validateApiBase(apiBase);

  async function requestJson(path, { method = 'GET', headers = {}, body } = {}) {
    if (typeof fetchImpl !== 'function') {
      throw new Food99ApiError('FOOD99_FETCH_UNAVAILABLE', 'Cliente HTTP indisponível para acessar a 99Food.', {
        status: 503
      });
    }
    const controller = new AbortController();
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Food99ApiError('FOOD99_TIMEOUT', 'A 99Food demorou para responder. Tente novamente.', {
          status: 504,
          retryable: true
        }));
      }, timeoutMs);
    });
    timeoutPromise.catch(() => {});

    try {
      const response = await Promise.race([
        fetchImpl(`${base}${path}`, {
          method,
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            accept: 'application/json',
            ...headers
          },
          ...(body !== undefined ? { body } : {})
        }),
        timeoutPromise
      ]);

      if (!response || typeof response.status !== 'number') {
        throw new Food99ApiError('FOOD99_NETWORK_ERROR', 'Resposta inválida ao consultar a 99Food.', {
          status: 502,
          retryable: true
        });
      }
      if (response.status >= 300 && response.status < 400) {
        throw new Food99ApiError('FOOD99_REDIRECT_REFUSED', 'Redirecionamento inesperado da API da 99Food recusado.', {
          status: 502
        });
      }
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        throw classifyHttpError(response.status);
      }
      const rawText = typeof response.text === 'function'
        ? await Promise.race([response.text(), timeoutPromise])
        : '';
      if (!rawText) return {};
      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new Food99ApiError('FOOD99_INVALID_JSON', 'A 99Food devolveu uma resposta fora do formato JSON.', {
          status: 502
        });
      }
      if (typeof parsed?.errno === 'number' && parsed.errno !== 0) {
        throw classifyErrno(parsed.errno);
      }
      return parsed;
    } catch (error) {
      if (error instanceof Food99ApiError) throw error;
      if (controller.signal.aborted || error?.name === 'AbortError') {
        throw new Food99ApiError('FOOD99_TIMEOUT', 'A 99Food demorou para responder. Tente novamente.', {
          status: 504,
          retryable: true
        });
      }
      throw new Food99ApiError('FOOD99_NETWORK_ERROR', 'Não foi possível conectar à API da 99Food.', {
        status: 502,
        retryable: true
      });
    } finally {
      clearTimeout(timer);
    }
  }

  function resolveAppCredentials(input = {}, requireSecret = false) {
    const appId = typeof (input.appId ?? env.FOOD99_APP_ID) === 'string'
      ? (input.appId ?? env.FOOD99_APP_ID).trim()
      : '';
    const appSecret = typeof (input.appSecret ?? env.FOOD99_APP_SECRET) === 'string'
      ? (input.appSecret ?? env.FOOD99_APP_SECRET).trim()
      : '';
    if (!appId) {
      throw new IntegrationContractError('MISSING_CREDENTIALS', 'Informe o app_id do aplicativo 99Food.', {
        provider: 'food99',
        status: 400
      });
    }
    if (requireSecret && !appSecret) {
      throw new IntegrationContractError('MISSING_CREDENTIALS', 'Informe o app_secret do aplicativo 99Food.', {
        provider: 'food99',
        status: 400
      });
    }
    return { appId, appSecret };
  }

  return {
    provider: 'food99',
    capabilities: PROVIDER_CAPABILITIES.food99,

    async startAuth(ctx = {}) {
      const { appId } = resolveAppCredentials(ctx, false);
      const appShopId = assertShopId(ctx.appShopId ?? ctx.merchantId ?? env.FOOD99_APP_SHOP_ID);
      const baseAuthUrl = isOfficialProviderUrl('food99', authUrl) ?? DEFAULT_FOOD99_AUTH_URL;
      const url = new URL(baseAuthUrl);
      url.searchParams.set('app_id', appId);
      url.searchParams.set('app_shop_id', appShopId);
      url.searchParams.set('response_type', 'code');
      if (typeof ctx.redirectUri === 'string' && ctx.redirectUri.trim()) {
        url.searchParams.set('redirect_uri', ctx.redirectUri.trim());
      }
      if (typeof ctx.state === 'string' && ctx.state.trim()) {
        url.searchParams.set('state', ctx.state.trim());
      }

      return {
        authorizationUrl: url.href,
        verificationUrl: url.href,
        appShopId,
        merchantId: appShopId,
        oauthMode: 'shop_binding_oauth'
      };
    },

    async completeAuth(ctx = {}) {
      const { appId, appSecret } = resolveAppCredentials(ctx, true);
      const appShopId = assertShopId(ctx.appShopId ?? ctx.merchantId);
      const code = typeof (ctx.authorizationCode ?? ctx.code) === 'string'
        ? (ctx.authorizationCode ?? ctx.code).trim()
        : '';
      if (!code) {
        throw new IntegrationContractError('INVALID_AUTH_CODE', 'Informe o código de autorização recebido da 99Food.', {
          provider: 'food99',
          status: 400
        });
      }

      const body = await requestJson('/v1/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'authorization_code',
          app_id: appId,
          app_secret: appSecret,
          code,
          app_shop_id: appShopId,
          ...(typeof ctx.redirectUri === 'string' && ctx.redirectUri.trim()
            ? { redirect_uri: ctx.redirectUri.trim() }
            : {})
        })
      });
      return normalizeTokenResponse(body, appShopId);
    },

    async refreshAuth(ctx = {}) {
      const { appId, appSecret } = resolveAppCredentials(ctx, true);
      const refreshToken = typeof ctx.refreshToken === 'string' ? ctx.refreshToken.trim() : '';
      if (!refreshToken) {
        throw new IntegrationContractError('MISSING_REFRESH_TOKEN', 'Token de renovação da 99Food ausente.', {
          provider: 'food99',
          status: 400
        });
      }
      const appShopId = ctx.appShopId ?? ctx.merchantId
        ? assertShopId(ctx.appShopId ?? ctx.merchantId)
        : null;

      const body = await requestJson('/v1/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          app_id: appId,
          app_secret: appSecret,
          refresh_token: refreshToken,
          ...(appShopId ? { app_shop_id: appShopId } : {})
        })
      });
      return normalizeTokenResponse(body, appShopId);
    },

    async fetchCatalog({ accessToken, appShopId, merchantId, storeUrl } = {}) {
      const token = typeof accessToken === 'string' ? accessToken.trim() : '';
      if (!token) {
        throw new IntegrationContractError('MISSING_ACCESS_TOKEN', 'Token de acesso da 99Food ausente.', {
          provider: 'food99',
          status: 401
        });
      }
      const resolvedShopId = assertShopId(appShopId ?? merchantId);
      const body = await requestJson(
        `/v1/shop/menu?app_shop_id=${encodeURIComponent(resolvedShopId)}`,
        { headers: { authorization: `Bearer ${token}` } }
      );
      const data = body?.data && typeof body.data === 'object' ? body.data : body;
      const categories = Array.isArray(data?.categories)
        ? data.categories
        : Array.isArray(data?.menus)
          ? data.menus
          : [];
      const items = Array.isArray(data?.items) ? data.items : [];

      return {
        appShopId: resolvedShopId,
        merchantId: resolvedShopId,
        storeUrl: storeUrl ?? null,
        categories,
        items
      };
    },

    normalizeCatalog(rawPayload, { appShopId, merchantId, syncedAt } = {}) {
      const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
      const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
      const resolvedShopIdRaw = appShopId ?? merchantId ?? payload.appShopId ?? payload.merchantId ?? data.app_shop_id ?? null;
      const resolvedShopId = resolvedShopIdRaw !== null && resolvedShopIdRaw !== undefined && String(resolvedShopIdRaw).trim()
        ? String(resolvedShopIdRaw).trim()
        : null;
      const fetchedAt = normalizeIsoTimestamp(syncedAt ?? payload.fetchedAt);
      const warnings = [];

      const rawCategories = Array.isArray(data.categories)
        ? data.categories
        : Array.isArray(data.menus)
          ? data.menus
          : [];
      const flatItems = Array.isArray(data.items) ? data.items : [];
      const itemsByCategory = new Map();

      for (const rawItem of flatItems) {
        const catId = String(rawItem?.category_id ?? rawItem?.categoryId ?? 'geral');
        if (!itemsByCategory.has(catId)) itemsByCategory.set(catId, []);
        itemsByCategory.get(catId).push(rawItem);
      }

      const normalizedCategories = [];
      const handledCategoryIds = new Set();

      const processCategory = (externalCategoryId, rawName, rawItems) => {
        const categoryName = sanitizeText(rawName ?? 'Cardápio', MAX_NAME_LENGTH) || 'Cardápio';
        const items = [];
        for (const rawItem of rawItems) {
          if (!rawItem || typeof rawItem !== 'object') continue;
          const externalItemId = String(
            rawItem.app_item_id ?? rawItem.item_id ?? rawItem.externalItemId ?? rawItem.id ?? ''
          ).trim();
          const name = sanitizeText(rawItem.name ?? rawItem.title ?? '', MAX_NAME_LENGTH);
          if (!name) {
            warnings.push({
              code: 'ITEM_MISSING_NAME',
              externalItemId: externalItemId || null,
              message: 'Item sem nome foi ignorado na normalização da 99Food.'
            });
            continue;
          }

          const description = sanitizeText(rawItem.description ?? rawItem.desc ?? '', MAX_DESCRIPTION_LENGTH);
          const sizeResult = normalizeSizes(rawItem, warnings, externalItemId || null);
          const validSizeIds = new Set((sizeResult?.sizes ?? []).map((size) => size.id));
          const extras = normalizeExtras(rawItem, validSizeIds, warnings, externalItemId || null);
          const halfAndHalf = rawItem.halfAndHalf === true || rawItem.half_and_half === true;

          let priceCents = toPriceCents(rawItem);
          if ((priceCents === null || priceCents === 0) && sizeResult?.promotedPriceCents) {
            priceCents = sizeResult.promotedPriceCents;
          } else if ((priceCents === null || priceCents === 0) && sizeResult?.sizes?.length) {
            priceCents = Math.min(...sizeResult.sizes.map((size) => size.priceCents));
          }
          if (priceCents === null) {
            priceCents = 0;
            warnings.push({
              code: 'ITEM_MISSING_PRICE',
              externalItemId: externalItemId || null,
              message: `Item "${name}" está sem preço válido na 99Food.`
            });
          }

          const active = priceCents > 0 ? resolveActiveStatus(rawItem) : false;

          const imageCandidate = rawItem.sourceImageUrl ?? rawItem.image_url ?? rawItem.pic_url ?? rawItem.imageUrl ?? null;
          let sourceImageUrl = null;
          if (typeof imageCandidate === 'string' && imageCandidate.trim()) {
            sourceImageUrl = isAllowedProviderImageUrl('food99', imageCandidate);
            if (!sourceImageUrl) {
              warnings.push({
                code: 'IMAGE_URL_DISCARDED',
                externalItemId: externalItemId || null,
                message: `Imagem externa de "${name}" descartada por não pertencer a domínio oficial da 99Food.`
              });
            }
          }

          const externalItemUrl = isOfficialProviderUrl('food99', rawItem.externalItemUrl ?? rawItem.item_url) ?? undefined;
          const externalRef = normalizeExternalRef({
            provider: 'food99',
            ...(resolvedShopId ? { merchantId: resolvedShopId } : {}),
            ...(externalCategoryId ? { externalCategoryId } : {}),
            ...(externalItemId ? { externalItemId } : {}),
            externalItemName: name,
            ...(externalItemUrl ? { externalItemUrl } : {}),
            syncedAt: fetchedAt
          });

          items.push({
            ...(externalItemId ? { id: externalItemId } : {}),
            name,
            description,
            priceCents,
            active,
            ...(sizeResult?.sizes ? { sizes: sizeResult.sizes } : {}),
            ...(extras ? { extras } : {}),
            ...(halfAndHalf ? { halfAndHalf: true } : {}),
            ...(sourceImageUrl ? { sourceImageUrl } : {}),
            externalRef
          });
        }
        normalizedCategories.push({ externalCategoryId, name: categoryName, items });
      };

      for (let idx = 0; idx < rawCategories.length; idx += 1) {
        const category = rawCategories[idx];
        if (!category || typeof category !== 'object') continue;
        const catId = String(category.category_id ?? category.app_category_id ?? category.externalCategoryId ?? category.id ?? `cat-${idx + 1}`).trim();
        handledCategoryIds.add(catId);
        const nestedItems = Array.isArray(category.items) ? category.items : [];
        const linkedItems = itemsByCategory.get(catId) ?? [];
        const merged = nestedItems.length > 0 ? nestedItems : linkedItems;
        processCategory(catId, category.name ?? category.title ?? `Categoria ${idx + 1}`, merged);
      }

      for (const [catId, orphanItems] of itemsByCategory.entries()) {
        if (handledCategoryIds.has(catId)) continue;
        processCategory(catId, catId === 'geral' ? 'Geral' : catId, orphanItems);
      }

      const normalized = {
        provider: 'food99',
        ...(resolvedShopId ? { merchantId: resolvedShopId } : {}),
        fetchedAt,
        categories: normalizedCategories,
        warnings
      };
      return validateNormalizedCatalog(normalized, 'food99');
    }
  };
}
