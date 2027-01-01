// Adaptador oficial iFood Catalog API v2.0 (OAuth de App Distribuído via userCode).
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

export const DEFAULT_IFOOD_API_BASE = 'https://merchant-api.ifood.com.br';
export const DEFAULT_IFOOD_TIMEOUT_MS = 8000;
const MAX_NAME_LENGTH = 160;
const MAX_DESCRIPTION_LENGTH = 280;
const SAFE_SEGMENT_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const DANGEROUS_TEXT_PATTERN =
  /\b(?:javascript|vbscript)\s*:|(?:^|[\s"'=(])data\s*:|<\s*\/?\s*(?:script|iframe|object|embed|svg|img|style|link|meta)\b|\bon[a-z]+\s*=/i;

export class IfoodApiError extends Error {
  constructor(code, message, { status = 502, retryable = false } = {}) {
    super(message);
    this.name = 'IfoodApiError';
    this.provider = 'ifood';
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
    throw new IntegrationContractError('INVALID_API_BASE', 'URL base da API do iFood inválida.', {
      provider: 'ifood',
      status: 400
    });
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new IntegrationContractError(
      'INVALID_API_BASE',
      'A URL base da API do iFood deve usar HTTPS sem credenciais.',
      { provider: 'ifood', status: 400 }
    );
  }
  return parsed.href.replace(/\/+$/, '');
}

function classifyHttpError(status) {
  if (status === 401) {
    return new IfoodApiError(
      'IFOOD_UNAUTHORIZED',
      'Autorização do iFood expirada ou inválida. Reconecte a loja.',
      { status: 401, retryable: false }
    );
  }
  if (status === 403) {
    return new IfoodApiError(
      'IFOOD_FORBIDDEN',
      'O aplicativo não tem permissão para acessar este catálogo no iFood.',
      { status: 403, retryable: false }
    );
  }
  if (status === 404) {
    return new IfoodApiError(
      'IFOOD_NOT_FOUND',
      'Loja ou catálogo não encontrado no iFood.',
      { status: 404, retryable: false }
    );
  }
  if (status === 429) {
    return new IfoodApiError(
      'IFOOD_RATE_LIMITED',
      'Limite de requisições do iFood atingido. Aguarde antes de tentar novamente.',
      { status: 429, retryable: true }
    );
  }
  if (status >= 500) {
    return new IfoodApiError(
      'IFOOD_UNAVAILABLE',
      'Serviço do iFood temporariamente indisponível.',
      { status: 502, retryable: true }
    );
  }
  return new IfoodApiError(
    'IFOOD_REQUEST_FAILED',
    `A requisição ao iFood falhou (HTTP ${status}).`,
    { status: status >= 400 ? status : 502, retryable: false }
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

function toPriceCents(raw) {
  if (raw && typeof raw === 'object') {
    if (Number.isSafeInteger(raw.priceCents) && raw.priceCents >= 0) return raw.priceCents;
    return toPriceCents(raw.value ?? raw.price ?? raw.unitPrice ?? raw.originalValue);
  }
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
  const status = typeof rawItem?.status === 'string' ? rawItem.status.trim().toUpperCase() : '';
  if (status === 'AVAILABLE' || status === 'ACTIVE' || status === 'ENABLED') return true;
  if (status === 'UNAVAILABLE' || status === 'PAUSED' || status === 'INACTIVE' || status === 'DISABLED') {
    return false;
  }
  return true;
}

function buildIfoodItemUrl(storeUrl, dishId) {
  const validStore = isOfficialProviderUrl('ifood', storeUrl);
  if (!validStore || !dishId) return undefined;
  const url = new URL(validStore);
  url.searchParams.set('prato', String(dishId));
  return isOfficialProviderUrl('ifood', url.href) ?? undefined;
}

function assertSafeSegment(value, label) {
  const str = typeof value === 'string' ? value.trim() : '';
  if (!SAFE_SEGMENT_PATTERN.test(str) || str.includes('..')) {
    throw new IntegrationContractError('INVALID_IDENTIFIER', `Identificador ${label} inválido para o iFood.`, {
      provider: 'ifood',
      status: 400
    });
  }
  return str;
}

function normalizeSizes(rawItem, warnings, externalItemId) {
  const explicitSizes = Array.isArray(rawItem?.sizes)
    ? rawItem.sizes
    : Array.isArray(rawItem?.variants)
      ? rawItem.variants
      : null;

  let sourceList = explicitSizes;
  if (!sourceList && Array.isArray(rawItem?.optionGroups)) {
    const sizeGroup = rawItem.optionGroups.find((group) =>
      /^(size|tamanho|tamanhos)$/i.test(String(group?.type ?? group?.name ?? '').trim())
    );
    if (sizeGroup && Array.isArray(sizeGroup.options)) sourceList = sizeGroup.options;
  }
  if (!Array.isArray(sourceList) || sourceList.length === 0) return undefined;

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
    const label = sanitizeText(entry?.label ?? entry?.name ?? '', ITEM_OPTION_LIMITS.sizeLabel);
    const priceCents = Number.isSafeInteger(entry?.priceCents) && entry.priceCents > 0
      ? entry.priceCents
      : toPriceCents(entry?.price ?? entry?.unitPrice ?? entry);
    if (!label || !priceCents || priceCents <= 0) continue;
    let id = slugifyId(entry?.id ?? label, `tam-${idx + 1}`);
    if (seen.has(id)) id = `tam-${idx + 1}`;
    seen.add(id);
    sizes.push({ id, label, priceCents });
  }

  if (sizes.length === 1) {
    warnings.push({
      code: 'SINGLE_SIZE_PROMOTED',
      externalItemId,
      message: 'Apenas 1 tamanho válido foi encontrado; o preço será tratado como preço único.'
    });
    return { promotedPriceCents: sizes[0].priceCents };
  }
  return sizes.length >= ITEM_OPTION_LIMITS.minSizes ? { sizes } : undefined;
}

function normalizeExtrasAndHalf(rawItem, validSizeIds, warnings, externalItemId) {
  let halfAndHalf = rawItem?.halfAndHalf === true;
  let extras;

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
      const priceCents = Number.isSafeInteger(rawChoice?.priceCents) && rawChoice.priceCents >= 0
        ? rawChoice.priceCents
        : toPriceCents(rawChoice?.price ?? rawChoice?.unitPrice ?? 0);
      if (!choiceLabel || priceCents === null) continue;
      let id = slugifyId(rawChoice?.id ?? choiceLabel, `op-${idx + 1}`);
      if (seen.has(id)) id = `op-${idx + 1}`;
      seen.add(id);
      const choice = { id, label: choiceLabel, priceCents };
      if (rawChoice?.prices && typeof rawChoice.prices === 'object' && validSizeIds.size > 0) {
        const mappedPrices = {};
        for (const [sizeId, cents] of Object.entries(rawChoice.prices)) {
          if (validSizeIds.has(sizeId) && Number.isSafeInteger(cents) && cents >= 0) {
            mappedPrices[sizeId] = cents;
          }
        }
        if (Object.keys(mappedPrices).length > 0) choice.prices = mappedPrices;
      }
      choices.push(choice);
    }
    if (choices.length > 0) extras = { label, choices };
  }

  const groups = Array.isArray(rawItem?.optionGroups) ? rawItem.optionGroups : [];
  for (const group of groups) {
    const groupType = String(group?.type ?? '').trim().toUpperCase();
    const groupName = sanitizeText(group?.name ?? '', ITEM_OPTION_LIMITS.extrasLabel);
    if (/^(SIZE|TAMANHO|TAMANHOS)$/i.test(groupType || groupName)) continue;

    if (
      /^(TOPPING|FLAVOR|SABOR|SABORES)$/i.test(groupType || groupName) ||
      /meio\s*a\s*meio|sabores/i.test(groupName)
    ) {
      if (Number(group?.max ?? group?.maxQuantity ?? 0) >= 2 || /meio\s*a\s*meio/i.test(groupName)) {
        halfAndHalf = true;
        if (Number(group?.max ?? group?.maxQuantity ?? 0) > 2) {
          warnings.push({
            code: 'HALF_AND_HALF_LIMIT',
            externalItemId,
            message: 'A Vitrine suporta até 2 sabores (meio a meio); frações adicionais não foram importadas.'
          });
        }
      }
      continue;
    }

    if (!extras && Array.isArray(group?.options) && group.options.length > 0) {
      const label = groupName || 'Adicional';
      const seen = new Set();
      const choices = [];
      for (let idx = 0; idx < group.options.length; idx += 1) {
        if (choices.length >= ITEM_OPTION_LIMITS.maxExtraChoices) {
          warnings.push({
            code: 'EXTRAS_TRUNCATED',
            externalItemId,
            message: `Grupo "${label}" excede ${ITEM_OPTION_LIMITS.maxExtraChoices} opções; excedentes foram ignorados.`
          });
          break;
        }
        const opt = group.options[idx];
        const optLabel = sanitizeText(opt?.name ?? opt?.label ?? '', ITEM_OPTION_LIMITS.extraChoiceLabel);
        const optPrice = Number.isSafeInteger(opt?.priceCents) && opt.priceCents >= 0
          ? opt.priceCents
          : toPriceCents(opt?.price ?? opt?.unitPrice ?? 0);
        if (!optLabel || optPrice === null) continue;
        let id = slugifyId(opt?.id ?? optLabel, `op-${idx + 1}`);
        if (seen.has(id)) id = `op-${idx + 1}`;
        seen.add(id);
        choices.push({ id, label: optLabel, priceCents: optPrice });
      }
      if (choices.length > 0) extras = { label, choices };
    } else if (groupName) {
      warnings.push({
        code: 'OPTION_GROUP_IGNORED',
        externalItemId,
        message: `Grupo de opções "${groupName}" não foi mapeado automaticamente.`
      });
    }
  }

  return { halfAndHalf, extras };
}

function normalizeIsoTimestamp(value) {
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value.trim());
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return new Date().toISOString();
}

function normalizeTokenResponse(body) {
  const accessToken = typeof (body?.accessToken ?? body?.access_token) === 'string'
    ? (body.accessToken ?? body.access_token).trim()
    : '';
  if (!accessToken) {
    throw new IfoodApiError('IFOOD_INVALID_TOKEN_RESPONSE', 'O iFood não retornou um token de acesso válido.', {
      status: 502
    });
  }
  const refreshRaw = body?.refreshToken ?? body?.refresh_token;
  const expiresRaw = Number(body?.expiresIn ?? body?.expires_in);
  const scopeRaw = body?.scope;
  const scopes = Array.isArray(scopeRaw)
    ? scopeRaw.filter((s) => typeof s === 'string')
    : typeof scopeRaw === 'string' && scopeRaw.trim()
      ? scopeRaw.trim().split(/\s+/)
      : [];

  return {
    accessToken,
    refreshToken: typeof refreshRaw === 'string' && refreshRaw.trim() ? refreshRaw.trim() : null,
    tokenType: typeof (body?.type ?? body?.tokenType ?? body?.token_type) === 'string'
      ? (body.type ?? body.tokenType ?? body.token_type)
      : 'bearer',
    expiresIn: Number.isFinite(expiresRaw) && expiresRaw > 0 ? Math.floor(expiresRaw) : null,
    scopes
  };
}

/**
 * Cria o adaptador de catálogo iFood v2.0 seguindo o contrato `CatalogImportAdapter`.
 */
export function createIfoodAdapter({
  env = {},
  fetchImpl = globalThis.fetch,
  apiBase = DEFAULT_IFOOD_API_BASE,
  timeoutMs = DEFAULT_IFOOD_TIMEOUT_MS
} = {}) {
  const base = validateApiBase(apiBase);

  async function requestJson(path, { method = 'GET', headers = {}, body } = {}) {
    if (typeof fetchImpl !== 'function') {
      throw new IfoodApiError('IFOOD_FETCH_UNAVAILABLE', 'Cliente HTTP indisponível para acessar o iFood.', {
        status: 503
      });
    }
    const controller = new AbortController();
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new IfoodApiError('IFOOD_TIMEOUT', 'O iFood demorou para responder. Tente novamente.', {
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
        throw new IfoodApiError('IFOOD_NETWORK_ERROR', 'Resposta inválida ao consultar o iFood.', {
          status: 502,
          retryable: true
        });
      }
      if (response.status >= 300 && response.status < 400) {
        throw new IfoodApiError('IFOOD_REDIRECT_REFUSED', 'Redirecionamento inesperado da API do iFood recusado.', {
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
      try {
        return JSON.parse(rawText);
      } catch {
        throw new IfoodApiError('IFOOD_INVALID_JSON', 'O iFood devolveu uma resposta fora do formato JSON.', {
          status: 502
        });
      }
    } catch (error) {
      if (error instanceof IfoodApiError) throw error;
      if (controller.signal.aborted || error?.name === 'AbortError') {
        throw new IfoodApiError('IFOOD_TIMEOUT', 'O iFood demorou para responder. Tente novamente.', {
          status: 504,
          retryable: true
        });
      }
      throw new IfoodApiError('IFOOD_NETWORK_ERROR', 'Não foi possível conectar à API do iFood.', {
        status: 502,
        retryable: true
      });
    } finally {
      clearTimeout(timer);
    }
  }

  function resolveClientCredentials(input = {}, requireSecret = false) {
    const clientId = typeof (input.clientId ?? env.IFOOD_CLIENT_ID) === 'string'
      ? (input.clientId ?? env.IFOOD_CLIENT_ID).trim()
      : '';
    const clientSecret = typeof (input.clientSecret ?? env.IFOOD_CLIENT_SECRET) === 'string'
      ? (input.clientSecret ?? env.IFOOD_CLIENT_SECRET).trim()
      : '';
    if (!clientId) {
      throw new IntegrationContractError('MISSING_CREDENTIALS', 'Informe o clientId do aplicativo iFood.', {
        provider: 'ifood',
        status: 400
      });
    }
    if (requireSecret && !clientSecret) {
      throw new IntegrationContractError('MISSING_CREDENTIALS', 'Informe o clientSecret do aplicativo iFood.', {
        provider: 'ifood',
        status: 400
      });
    }
    return { clientId, clientSecret };
  }

  return {
    provider: 'ifood',
    capabilities: PROVIDER_CAPABILITIES.ifood,

    async startAuth(ctx = {}) {
      const { clientId } = resolveClientCredentials(ctx, false);
      const form = new URLSearchParams({ clientId });
      const body = await requestJson('/authentication/v1.0/oauth/userCode', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString()
      });

      const userCode = typeof body?.userCode === 'string' ? body.userCode.trim() : '';
      const authorizationCodeVerifier = typeof body?.authorizationCodeVerifier === 'string'
        ? body.authorizationCodeVerifier.trim()
        : '';
      if (!userCode || !authorizationCodeVerifier) {
        throw new IfoodApiError('IFOOD_INVALID_AUTH_RESPONSE', 'O iFood não retornou os códigos de autorização.', {
          status: 502
        });
      }
      const verificationUrl = isOfficialProviderUrl('ifood', body?.verificationUrl) ?? null;
      const verificationUrlComplete = isOfficialProviderUrl('ifood', body?.verificationUrlComplete) ?? verificationUrl;
      const expiresRaw = Number(body?.expiresIn);

      return {
        userCode,
        authorizationCodeVerifier,
        verificationUrl,
        verificationUrlComplete,
        expiresIn: Number.isFinite(expiresRaw) && expiresRaw > 0 ? Math.floor(expiresRaw) : null
      };
    },

    async completeAuth(ctx = {}) {
      const { clientId, clientSecret } = resolveClientCredentials(ctx, true);
      const authorizationCode = typeof ctx.authorizationCode === 'string' ? ctx.authorizationCode.trim() : '';
      const authorizationCodeVerifier = typeof ctx.authorizationCodeVerifier === 'string'
        ? ctx.authorizationCodeVerifier.trim()
        : '';
      if (!authorizationCode || !authorizationCodeVerifier) {
        throw new IntegrationContractError(
          'INVALID_AUTH_CODE',
          'Informe o código de autorização e o verificador recebidos do iFood.',
          { provider: 'ifood', status: 400 }
        );
      }

      const form = new URLSearchParams({
        grantType: 'authorization_code',
        clientId,
        clientSecret,
        authorizationCode,
        authorizationCodeVerifier
      });
      const body = await requestJson('/authentication/v1.0/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString()
      });
      return normalizeTokenResponse(body);
    },

    async refreshAuth(ctx = {}) {
      const { clientId, clientSecret } = resolveClientCredentials(ctx, true);
      const refreshToken = typeof ctx.refreshToken === 'string' ? ctx.refreshToken.trim() : '';
      if (!refreshToken) {
        throw new IntegrationContractError(
          'MISSING_REFRESH_TOKEN',
          'Token de renovação do iFood ausente.',
          { provider: 'ifood', status: 400 }
        );
      }

      const form = new URLSearchParams({
        grantType: 'refresh_token',
        clientId,
        clientSecret,
        refreshToken
      });
      const body = await requestJson('/authentication/v1.0/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString()
      });
      return normalizeTokenResponse(body);
    },

    async fetchCatalog({ accessToken, merchantId, storeUrl, catalogId } = {}) {
      const token = typeof accessToken === 'string' ? accessToken.trim() : '';
      if (!token) {
        throw new IntegrationContractError('MISSING_ACCESS_TOKEN', 'Token de acesso do iFood ausente.', {
          provider: 'ifood',
          status: 401
        });
      }
      const safeMerchantId = assertSafeSegment(merchantId, 'merchantId');
      const authHeaders = { authorization: `Bearer ${token}` };

      const catalogsBody = await requestJson(
        `/catalog/v2.0/merchants/${encodeURIComponent(safeMerchantId)}/catalogs`,
        { headers: authHeaders }
      );
      const catalogs = Array.isArray(catalogsBody)
        ? catalogsBody
        : Array.isArray(catalogsBody?.catalogs)
          ? catalogsBody.catalogs
          : [];

      const selectedCatalog = catalogId
        ? catalogs.find((entry) => String(entry?.catalogId ?? entry?.id) === String(catalogId)) ?? { catalogId }
        : catalogs[0] ?? null;

      const resolvedCatalogId = selectedCatalog?.catalogId ?? selectedCatalog?.id ?? null;
      if (!resolvedCatalogId) {
        return {
          merchantId: safeMerchantId,
          storeUrl: storeUrl ?? null,
          catalogs,
          categories: Array.isArray(catalogsBody?.categories) ? catalogsBody.categories : [],
          items: Array.isArray(catalogsBody?.items) ? catalogsBody.items : []
        };
      }

      const safeCatalogId = assertSafeSegment(String(resolvedCatalogId), 'catalogId');
      const categoriesBody = await requestJson(
        `/catalog/v2.0/merchants/${encodeURIComponent(safeMerchantId)}/catalogs/${encodeURIComponent(safeCatalogId)}/categories?includeItems=true`,
        { headers: authHeaders }
      );
      const categories = Array.isArray(categoriesBody)
        ? categoriesBody
        : Array.isArray(categoriesBody?.categories)
          ? categoriesBody.categories
          : [];

      const hasNestedItems = categories.some((category) => Array.isArray(category?.items) && category.items.length > 0);
      let items = [];
      if (!hasNestedItems) {
        const itemsBody = await requestJson(
          `/catalog/v2.0/merchants/${encodeURIComponent(safeMerchantId)}/items`,
          { headers: authHeaders }
        );
        items = Array.isArray(itemsBody)
          ? itemsBody
          : Array.isArray(itemsBody?.items)
            ? itemsBody.items
            : [];
      }

      return {
        merchantId: safeMerchantId,
        catalogId: safeCatalogId,
        storeUrl: storeUrl ?? null,
        catalogs,
        categories,
        items
      };
    },

    normalizeCatalog(rawPayload, { merchantId, storeUrl, syncedAt } = {}) {
      const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
      const resolvedMerchantId = typeof (merchantId ?? payload.merchantId) === 'string' && (merchantId ?? payload.merchantId).trim()
        ? (merchantId ?? payload.merchantId).trim()
        : null;
      const resolvedStoreUrl = storeUrl ?? payload.storeUrl ?? null;
      const fetchedAt = normalizeIsoTimestamp(syncedAt ?? payload.fetchedAt);
      const warnings = [];

      const rawCategories = Array.isArray(payload.categories) ? payload.categories : [];
      const flatItems = Array.isArray(payload.items) ? payload.items : [];
      const itemsByCategory = new Map();

      for (const rawItem of flatItems) {
        const catId = String(rawItem?.categoryId ?? rawItem?.externalCategoryId ?? 'geral');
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
          const externalItemId = String(rawItem.id ?? rawItem.externalItemId ?? rawItem.productId ?? '').trim();
          const name = sanitizeText(rawItem.name ?? rawItem.title ?? '', MAX_NAME_LENGTH);
          if (!name) {
            warnings.push({
              code: 'ITEM_MISSING_NAME',
              externalItemId: externalItemId || null,
              message: 'Item sem nome foi ignorado na normalização do iFood.'
            });
            continue;
          }
          const description = sanitizeText(rawItem.description ?? '', MAX_DESCRIPTION_LENGTH);
          const sizeResult = normalizeSizes(rawItem, warnings, externalItemId || null);
          const validSizeIds = new Set((sizeResult?.sizes ?? []).map((size) => size.id));
          const { halfAndHalf, extras } = normalizeExtrasAndHalf(rawItem, validSizeIds, warnings, externalItemId || null);

          let priceCents = toPriceCents(rawItem.priceCents ?? rawItem.price ?? rawItem.unitPrice);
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
              message: `Item "${name}" está sem preço válido no iFood.`
            });
          }

          const active = priceCents > 0 ? resolveActiveStatus(rawItem) : false;

          const imageCandidate = rawItem.sourceImageUrl ?? rawItem.imagePath ?? rawItem.imageUrl ?? rawItem.image ?? null;
          let sourceImageUrl = null;
          if (typeof imageCandidate === 'string' && imageCandidate.trim()) {
            sourceImageUrl = isAllowedProviderImageUrl('ifood', imageCandidate);
            if (!sourceImageUrl) {
              warnings.push({
                code: 'IMAGE_URL_DISCARDED',
                externalItemId: externalItemId || null,
                message: `Imagem externa de "${name}" descartada por não pertencer a domínio oficial do iFood.`
              });
            }
          }

          const dishId = externalItemId || rawItem.productId || '';
          const externalItemUrl = isOfficialProviderUrl('ifood', rawItem.externalItemUrl)
            ?? buildIfoodItemUrl(resolvedStoreUrl, dishId);

          const externalRef = normalizeExternalRef({
            provider: 'ifood',
            ...(resolvedMerchantId ? { merchantId: resolvedMerchantId } : {}),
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
        const catId = String(category.id ?? category.externalCategoryId ?? `cat-${idx + 1}`).trim();
        handledCategoryIds.add(catId);
        const nestedItems = Array.isArray(category.items) ? category.items : [];
        const linkedItems = itemsByCategory.get(catId) ?? [];
        const merged = nestedItems.length > 0 ? nestedItems : linkedItems;
        processCategory(catId, category.name ?? `Categoria ${idx + 1}`, merged);
      }

      for (const [catId, orphanItems] of itemsByCategory.entries()) {
        if (handledCategoryIds.has(catId)) continue;
        processCategory(catId, catId === 'geral' ? 'Geral' : catId, orphanItems);
      }

      const normalized = {
        provider: 'ifood',
        ...(resolvedMerchantId ? { merchantId: resolvedMerchantId } : {}),
        fetchedAt,
        categories: normalizedCategories,
        warnings
      };
      return validateNormalizedCatalog(normalized, 'ifood');
    }
  };
}
