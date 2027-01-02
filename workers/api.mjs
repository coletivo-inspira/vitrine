import { CloudflareHostnames, createDomainChallenge, validateCustomHostname, verifyDomainDns } from '../src/custom-domains.mjs';
import { WEB_APP_MANIFEST_CONTENT_TYPE, buildStorefrontWebManifest, serializeWebManifest } from '../src/web-app-manifest.mjs';
import { handleGeoRequest } from '../src/geo-proxy.mjs';
import { assertPublishableSocialProof, resolveShowcaseManifest, extractShowcaseOverrides } from '../src/showcase-structure.mjs';
import { R2StorageProvider, SupabaseStorageProvider } from '../src/storage-adapter.mjs';
import { validateCmsSection } from '../src/platform-cms.mjs';
import { signPreviewToken, verifyPreviewToken } from '../src/preview-token.mjs';
import { createAuctionBook, teamAuctionViewsFromRows } from '../src/auction-engine.mjs';
import { handleLinktreeRoute, matchLinktreeRoute, purgeExpiredLinktreeDemos, resolveLinktreeRepository } from '../src/linktree-import.mjs';
import { handleSponsorRoute, matchSponsorRoute, resolveSponsorRepository, sponsorRouteNeedsGuard } from '../src/sponsor-impact.mjs';
import {
  adminRouteNeedsGuard, adminRouteNeedsJson, handleAdminHierarchyRoute, matchAdminHierarchyRoute,
  normalizePlatformAccess, resolveAdminRepository, resolvePlatformAccess
} from '../src/admin/routes.mjs';
import { AUCTION_RULES, AuctionError, validateBidPayload } from '../web/assets/auction-rules.mjs';
import {
  ALLOWED_TEMPLATES,
  CATALOG_IMAGES_BUCKET,
  DEFAULT_STOREFRONT_TYPE,
  DEFAULT_TEMPLATE,
  ITEM_LIKE_LIMITS,
  MAX_DRAFT_BYTES,
  MAX_EVENTS_BATCH_BYTES,
  MAX_LIKE_REQUEST_BYTES,
  PortalValidationError,
  RESERVED_SLUGS,
  assertNoDangerousTextPayload,
  assertProfileComplete,
  computeStorefrontInsights,
  createInitialDraftContent,
  extractDraftItems,
  formatProfileRecord,
  isBotUserAgent,
  isValidSlug,
   isValidWhatsapp,
  measureDraftBytes,
  migrateLegacyDraftContent,
  validateCatalogImagePath,
  validateCustomizationRequestInput,
  validateDraftContent,
  resolveInsightsPeriodStart,
  validateEventsBatchPayload,
  validateInsightsPeriod,
  validateItemLikePayload,
  validateProfileInput,
  validateRevision,
  validateSiteInput,
  validateSiteName
} from '../src/portal-validation.mjs';
import {
  compilePublicStorefront,
  computeSha256Hex,
  renderStorefrontHtml,
  renderStorefrontItemHtml
} from '../src/publication-engine.mjs';
import { ORDER_RELAY_MILA, normalizeMilaRelayCode } from '../web/assets/mila-relay.mjs';
import {
  customDomainPath, customDomainPublicPaths, itemPageUsesStorageImages, matchItemPagePath
} from '../src/item-page.mjs';
import {
  assertItemBlocksAllowed, draftLimits, loadSiteEntitlements, planGateSummary, requirePlanFeature
} from '../src/entitlements.mjs';
import { applyOriginEntitlement, metricRowKey, withOriginInsights } from '../src/insights-by-origin.mjs';
import { canonicalUrlFor, publicationSeoOptions } from '../src/local-seo.mjs';
import { publicationFooterOptions } from '../src/storefront-footer.mjs';
import {
  LEADS_PATH, QUOTE_WEBHOOK_PATH, createMemoryQuoteWebhooks, createRestQuoteWebhooks, handleLeadRequest,
  handleQuoteWebhookRequest, quoteLeadPublicationOptions
} from '../src/quote-webhook.mjs';
import {
  DELETION_STATUS_PATHS, handleAutoReplyRoute, handleDeletionStatusPage, matchAutoReplyRoute, runAutoReplyMaintenance
} from '../src/auto-reply/routes.mjs';
import { createMemoryAutoReply, createRestAutoReply } from '../src/auto-reply/store.mjs';
import { createIfoodAdapter } from '../src/integrations/adapters/ifood.mjs';
import { createFood99Adapter } from '../src/integrations/adapters/food99.mjs';
import { createIntegrationRegistry } from '../src/integrations/registry.mjs';
import { handleIntegrationRoute, matchIntegrationRoute } from '../src/integrations/routes.mjs';
import { createMemorySiteIntegrations, createRestSiteIntegrations } from '../src/integrations/store.mjs';
import { CHANNELS_PATH, handleChannelsRequest } from '../src/channels.mjs';
import { TECHNICAL_MAX_ACTIVE_ITEMS } from '../src/plans.mjs';
import { handleBillingRoute, isBillingRoute } from '../src/billing/routes.mjs';
import {
  fetchShowcaseRoute, nonCanonicalDomainResponse, resolveShowcaseRoute, runSubscriptionLifecycle
} from '../src/billing/lifecycle.mjs';
import {
  CITY_PAGE_SIZE,
  cityFromSummaryRow,
  finalizeCityListingPage,
  isValidCitySlug,
  paginateCityListings,
  parseCityListingQuery,
  projectCityListings,
  sortCities,
  summarizeCities,
  toPublicListing
} from '../src/city-listings.mjs';
import {
  renderCityIndexHtml,
  renderCityNotFoundHtml,
  renderCityPageHtml,
  renderCityUnavailableHtml
} from '../src/city-page.mjs';
import {
  SITE_LIFECYCLE_PATH,
  assertSiteAcceptsPublication,
  createMemorySiteLifecycle,
  createRestSiteLifecycle,
  handleSiteLifecycleRequest,
  hostnameQuarantinedError,
  recordDomainDisconnect,
  respondIfShowcasePaused,
  siteLifecycleFields
} from '../src/site-lifecycle.mjs';
import {
  handleVitrineJsonRequest, matchVitrineJsonPath, vitrineJsonGone, vitrineJsonPublicationOptions
} from '../src/vitrine-json.mjs';
import {
  INVITATION_PAGE_PATH, createMemoryTeamInvitations, createRestTeamInvitations, handleInvitationPage,
  handleInvitationRoutes, purgeExpiredInvitations
} from '../src/team-invitations.mjs';
import { buildSiteCardSummary } from '../src/site-card-summary.mjs';

const TEMPLATE_CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{1,63}$/;
const MEMBER_ROLES = ['admin', 'editor', 'viewer'];
const TEAM_ROLES = ['owner', 'admin'];
const DRAFT_EDITOR_ROLES = ['owner', 'admin', 'editor'];
const UUID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

const SESSION_COOKIE_NAME = '__Host-vitrine_session';
const DEFAULT_SESSION_MAX_AGE_SECONDS = 3600;
const MAX_SESSION_MAX_AGE_SECONDS = 86400;
const LOGOUT_COOKIE_HEADER = `${SESSION_COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`;
export const LIKE_VISITOR_COOKIE_NAME = 'vitrine_curtidas';
const LIKE_VISITOR_COOKIE_MAX_AGE_SECONDS = 31536000;
const LIKE_VISITOR_TOKEN_PATTERN = /^[a-f0-9]{32}$/;
const LIKE_VISITOR_HASH_PATTERN = /^[a-f0-9]{64}$/;
export const SUPABASE_PUBLIC_PROJECT_URL = 'https://qawlpsrfewosxsfgmmpm.supabase.co';
export const PUBLIC_SITE_ORIGIN = 'https://vitrine.inspira.dev.br';
export const PORTAL_ORIGIN = 'https://painel.inspira.dev.br';
export const STRICT_CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
export const COMPLIANCE_CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const PORTAL_CSP_HEADER =
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https://lh3.googleusercontent.com ${SUPABASE_PUBLIC_PROJECT_URL} https://storage.googleapis.com/prod-cardapio-web/uploads/item/image/ https://static.ifood-static.com.br/image/upload/; font-src 'self'; connect-src 'self' ${SUPABASE_PUBLIC_PROJECT_URL} https://storage.googleapis.com/prod-cardapio-web/uploads/item/image/ https://static.ifood-static.com.br/image/upload/; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`;
export const PORTAL_STORAGE_CSP_HEADER =
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' ${SUPABASE_PUBLIC_PROJECT_URL} data: blob: https://storage.googleapis.com/prod-cardapio-web/uploads/item/image/ https://static.ifood-static.com.br/image/upload/; font-src 'self'; connect-src 'self' ${SUPABASE_PUBLIC_PROJECT_URL} https://storage.googleapis.com/prod-cardapio-web/uploads/item/image/ https://static.ifood-static.com.br/image/upload/; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`;
export const STOREFRONT_STORAGE_CSP_HEADER =
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' ${SUPABASE_PUBLIC_PROJECT_URL}; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`;
const SANDBOX_HOST = 'sandbox.inspira.dev.br';
const SANDBOX_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors https:; sandbox allow-scripts";
const WIDGET_FRAME_CSP = `; frame-src https://${SANDBOX_HOST}`;

export const STOREFRONT_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=86400';
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

// A vitrine pede a localização só quando a pessoa toca em "Usar minha localização" no endereço com mapa.
export const STOREFRONT_PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(self)';
const PUBLIC_SECURITY_HEADERS = Object.freeze({
  'content-security-policy': STRICT_CSP_HEADER,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'x-frame-options': 'DENY'
});

const JSON_HEADERS = Object.freeze({
  ...PUBLIC_SECURITY_HEADERS,
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store'
});

const ESCAPE_RULE_REGEX_CHARS = /[-/\\^$*+?.()|[\]{}]/g;

function compileHeaderRuleRegex(rulePath) {
  const escaped = rulePath
    .split('*')
    .map((segment) => segment.replace(ESCAPE_RULE_REGEX_CHARS, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}$`);
}

export function parseHeadersRules(headersText) {
  if (typeof headersText !== 'string') {
    return [];
  }
  const rules = [];
  let currentRule = null;

  for (const rawLine of headersText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('/')) {
      if (currentRule && (currentRule.set.length > 0 || currentRule.unset.length > 0)) {
        rules.push(currentRule);
      }
      currentRule = {
        path: line,
        regex: compileHeaderRuleRegex(line),
        unset: [],
        set: []
      };
      continue;
    }
    if (!currentRule) {
      continue;
    }
    if (line.startsWith('!')) {
      const unsetName = line.slice(1).trim();
      if (unsetName) {
        currentRule.unset.push(unsetName);
      }
      continue;
    }
    const sepIdx = line.indexOf(':');
    if (sepIdx > 0) {
      const name = line.slice(0, sepIdx).trim();
      const value = line.slice(sepIdx + 1).trim();
      if (name && value) {
        currentRule.set.push({ name, value });
      }
    }
  }

  if (currentRule && (currentRule.set.length > 0 || currentRule.unset.length > 0)) {
    rules.push(currentRule);
  }
  return rules;
}

export function evaluateHeadersForPath(rulesOrText, pathname) {
  const rules = Array.isArray(rulesOrText) ? rulesOrText : parseHeadersRules(rulesOrText);
  const valuesByHeader = new Map();

  for (const rule of rules) {
    if (!rule.regex.test(pathname)) {
      continue;
    }
    for (const unsetName of rule.unset) {
      valuesByHeader.delete(unsetName.toLowerCase());
    }
    for (const { name, value } of rule.set) {
      const lower = name.toLowerCase();
      if (!valuesByHeader.has(lower)) {
        valuesByHeader.set(lower, [value]);
      } else {
        valuesByHeader.get(lower).push(value);
      }
    }
  }

  const multiHeaders = Object.fromEntries(valuesByHeader.entries());
  const headers = new Headers();
  for (const [lower, values] of valuesByHeader.entries()) {
    for (const val of values) {
      headers.append(lower, val);
    }
  }

  return {
    headers,
    multiHeaders,
    cspValues: valuesByHeader.get('content-security-policy') ?? []
  };
}

const PILOT_LOJA1_DRAFT = Object.freeze({
  schemaVersion: 1,
  template: 'pizzeria-v1',
  slug: 'loja1',
  businessName: 'Forno & Praça Pizzaria Artesanal',
  whatsapp: '5511999999999',
  categories: [
    {
      id: 'pizzas-classicas',
      name: 'Pizzas Clássicas de Fermentação Natural',
      items: [
        {
          id: 'margherita-verace',
          name: 'Margherita Verace',
          description:
            'Molho de tomate San Marzano, muçarela fresca, folhas de manjericão e azeite extravirgem.',
          priceCents: 4800,
          active: true
        },
        {
          id: 'calabresa-artesanal',
          name: 'Calabresa Curada & Cebola Roxa',
          description:
            'Muçarela, calabresa artesanal fatiada fina, cebola roxa marinada e orégano fresco.',
          priceCents: 5200,
          active: true
        },
        {
          id: 'quatro-queijos',
          name: 'Quatro Queijos da Serra',
          description:
            'Muçarela, parmesão maturado, gorgonzola suave e catupiry artesanal na lenha.',
          priceCents: 5600,
          active: true
        }
      ]
    },
    {
      id: 'pizzas-autorais',
      name: 'Especiais da Casa',
      items: [
        {
          id: 'cogumelos-trufados',
          name: 'Bosque de Cogumelos',
          description:
            'Mix de paris e shimeji salteados no alho, muçarela flor de leite e toque de salsa.',
          priceCents: 6200,
          active: true
        },
        {
          id: 'rascunho-inverno-oculto',
          name: 'Pizza Sazonal de Inverno (Oculta)',
          description: 'Item em elaboração que jamais deve aparecer no cardápio público.',
          priceCents: 6900,
          active: false
        }
      ]
    },
    {
      id: 'bebidas',
      name: 'Bebidas & Sodas Artesanais',
      items: [
        {
          id: 'soda-limao-siciliano',
          name: 'Soda Italiana de Limão Siciliano 350ml',
          description: 'Xarope artesanal de limão siciliano fresco com água com gás gelada.',
          priceCents: 1400,
          active: true
        },
        {
          id: 'agua-mineral',
          name: 'Água Mineral sem Gás 500ml',
          description: 'Garrafa 500ml refrigerada.',
          priceCents: 600,
          active: true
        }
      ]
    }
  ]
});

let cachedPilotLoja1PublicationPromise = null;
function getPilotLoja1Publication() {
  if (!cachedPilotLoja1PublicationPromise) {
    cachedPilotLoja1PublicationPromise = compilePublicStorefront(
      PILOT_LOJA1_DRAFT,
      {
        id: '00000000-0000-0000-0000-000000000101',
        slug: 'loja1',
        name: 'Forno & Praça Pizzaria Artesanal',
        template: 'pizzeria-v1'
      },
      {
        siteId: '00000000-0000-0000-0000-000000000101',
        revision: 1,
        publishedAt: '2026-11-11T00:00:00.000Z'
      }
    ).then((res) => res.publication);
  }
  return cachedPilotLoja1PublicationPromise;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...JSON_HEADERS,
      ...extraHeaders
    }
  });
}

function errorResponse(status, code, message, extra = {}) {
  return jsonResponse(status, {
    error: {
      code,
      message,
      ...extra
    }
  });
}

function base64UrlToUint8Array(base64Url) {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64Url.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const jwksIsolateCache = new Map();

export function clearJwksCache() {
  jwksIsolateCache.clear();
}

function parseJwtHeader(token) {
  if (typeof token !== 'string' || !token) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  try {
    const header = JSON.parse(utf8Decoder.decode(base64UrlToUint8Array(parts[0])));
    if (!header || typeof header !== 'object' || Array.isArray(header)) {
      return null;
    }
    return { header, parts };
  } catch {
    return null;
  }
}

function resolveTokenMaxAgeSeconds(token, nowSeconds = Math.floor(Date.now() / 1000)) {
  const parsed = parseJwtHeader(token);
  if (!parsed) {
    return DEFAULT_SESSION_MAX_AGE_SECONDS;
  }
  try {
    const payload = JSON.parse(utf8Decoder.decode(base64UrlToUint8Array(parsed.parts[1])));
    if (payload && typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
      const remaining = Math.floor(payload.exp - nowSeconds);
      if (remaining > 0) {
        return Math.min(remaining, MAX_SESSION_MAX_AGE_SECONDS);
      }
    }
  } catch {
    // Fallback to default session max-age
  }
  return DEFAULT_SESSION_MAX_AGE_SECONDS;
}

export function buildSessionCookieHeader(token, maxAgeSeconds = DEFAULT_SESSION_MAX_AGE_SECONDS) {
  const safeMaxAge =
    Number.isFinite(maxAgeSeconds) && maxAgeSeconds > 0
      ? Math.min(Math.floor(maxAgeSeconds), MAX_SESSION_MAX_AGE_SECONDS)
      : DEFAULT_SESSION_MAX_AGE_SECONDS;
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Max-Age=${safeMaxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

function isAudienceAuthenticated(aud) {
  if (aud === 'authenticated') {
    return true;
  }
  if (Array.isArray(aud)) {
    return aud.includes('authenticated');
  }
  return false;
}

function resolveVerificationContext(nowSeconds, options, jwks) {
  const resolvedOptions =
    typeof nowSeconds === 'object' && nowSeconds !== null
      ? nowSeconds
      : typeof options === 'string'
        ? { expectedIssuer: options }
        : (options ?? {});
  const effectiveNow =
    typeof nowSeconds === 'number'
      ? nowSeconds
      : (resolvedOptions.nowSeconds ?? Math.floor(Date.now() / 1000));
  const rawBaseUrl =
    resolvedOptions.supabaseUrl ?? jwks?.supabaseUrl ?? SUPABASE_PUBLIC_PROJECT_URL;
  const baseUrl = String(rawBaseUrl).replace(/\/+$/, '');
  const expectedIssuer =
    resolvedOptions.expectedIssuer ??
    resolvedOptions.issuer ??
    jwks?.issuer ??
    `${baseUrl}/auth/v1`;
  return { effectiveNow, baseUrl, expectedIssuer };
}

function extractJwkList(jwks) {
  if (Array.isArray(jwks)) {
    return jwks;
  }
  if (jwks && typeof jwks === 'object' && Array.isArray(jwks.keys)) {
    return jwks.keys;
  }
  return [];
}

export async function verifyJwtEs256(
  token,
  jwks,
  nowSeconds = Math.floor(Date.now() / 1000),
  options = {}
) {
  const parsed = parseJwtHeader(token);
  if (!parsed) {
    return null;
  }
  const { header, parts } = parsed;
  if (header.alg !== 'ES256') {
    return null;
  }
  const kid = typeof header.kid === 'string' && header.kid.trim() ? header.kid.trim() : null;
  if (!kid) {
    return null;
  }

  const keys = extractJwkList(jwks);
  const matchedJwk = keys.find(
    (entry) => entry && typeof entry === 'object' && entry.kid === kid
  );
  if (!matchedJwk) {
    return null;
  }
  if (
    matchedJwk.kty !== 'EC' ||
    matchedJwk.crv !== 'P-256' ||
    typeof matchedJwk.x !== 'string' ||
    !matchedJwk.x ||
    typeof matchedJwk.y !== 'string' ||
    !matchedJwk.y
  ) {
    return null;
  }
  if (matchedJwk.alg !== undefined && matchedJwk.alg !== 'ES256') {
    return null;
  }
  if (matchedJwk.use !== undefined && matchedJwk.use !== 'sig') {
    return null;
  }

  try {
    const signature = base64UrlToUint8Array(parts[2]);
    if (signature.byteLength !== 64) {
      return null;
    }

    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      {
        kty: 'EC',
        crv: 'P-256',
        x: matchedJwk.x,
        y: matchedJwk.y,
        ext: true
      },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );

    const data = utf8Encoder.encode(`${parts[0]}.${parts[1]}`);
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      cryptoKey,
      signature,
      data
    );
    if (!valid) {
      return null;
    }

    const payload = JSON.parse(utf8Decoder.decode(base64UrlToUint8Array(parts[1])));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }

    const { effectiveNow, expectedIssuer } = resolveVerificationContext(
      nowSeconds,
      options,
      jwks
    );

    if (
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= effectiveNow
    ) {
      return null;
    }
    if (typeof payload.nbf === 'number' && payload.nbf > effectiveNow) {
      return null;
    }
    if (typeof payload.iss !== 'string' || payload.iss !== expectedIssuer) {
      return null;
    }
    if (!isAudienceAuthenticated(payload.aud)) {
      return null;
    }
    if (payload.role !== 'authenticated') {
      return null;
    }

    const userId =
      typeof payload.sub === 'string' && payload.sub.trim() ? payload.sub.trim() : null;
    if (!userId) {
      return null;
    }

    const verified = {
      id: userId,
      role: payload.role,
      iss: payload.iss,
      aud: payload.aud
    };
    if (Array.isArray(payload.app_metadata?.providers) && payload.app_metadata.providers.includes('custom:coletivo')) verified.coletivoLinked = true;
    if (typeof payload.email === 'string' && payload.email.trim()) {
      verified.email = payload.email.trim();
    }
    const meta = sanitizeVerifiedUserMetadata(payload.user_metadata);
    if (meta) {
      verified.user_metadata = meta;
    }
    return verified;
  } catch {
    return null;
  }
}

export async function verifyJwtHs256(
  token,
  secret,
  nowSeconds = Math.floor(Date.now() / 1000),
  options = {}
) {
  if (typeof token !== 'string' || typeof secret !== 'string' || !secret) {
    return null;
  }
  const parsed = parseJwtHeader(token);
  if (!parsed) {
    return null;
  }
  const { header, parts } = parsed;
  if (header.alg !== 'HS256') {
    return null;
  }
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      utf8Encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const data = utf8Encoder.encode(`${parts[0]}.${parts[1]}`);
    const signature = base64UrlToUint8Array(parts[2]);
    const valid = await crypto.subtle.verify('HMAC', key, signature, data);
    if (!valid) {
      return null;
    }
    const payload = JSON.parse(utf8Decoder.decode(base64UrlToUint8Array(parts[1])));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }
    const { effectiveNow, expectedIssuer } = resolveVerificationContext(
      nowSeconds,
      options,
      null
    );
    if (typeof payload.exp === 'number' && payload.exp <= effectiveNow) {
      return null;
    }
    if (typeof payload.nbf === 'number' && payload.nbf > effectiveNow) {
      return null;
    }
    if (payload.iss !== undefined && payload.iss !== expectedIssuer) {
      return null;
    }
    if (payload.aud !== undefined && !isAudienceAuthenticated(payload.aud)) {
      return null;
    }
    if (payload.role !== undefined && payload.role !== 'authenticated') {
      return null;
    }
    const userId = typeof payload.sub === 'string' && payload.sub.trim() ? payload.sub.trim() : null;
    if (!userId) {
      return null;
    }
    const verified = { id: userId };
    if (Array.isArray(payload.app_metadata?.providers) && payload.app_metadata.providers.includes('custom:coletivo')) verified.coletivoLinked = true;
    if (typeof payload.email === 'string' && payload.email.trim()) {
      verified.email = payload.email.trim();
    }
    const meta = sanitizeVerifiedUserMetadata(payload.user_metadata);
    if (meta) {
      verified.user_metadata = meta;
    }
    return verified;
  } catch {
    return null;
  }
}

async function fetchJwksForProject(baseUrl, fetchImpl, { forceRefresh = false, nowMs = Date.now() } = {}) {
  const normalizedBaseUrl = String(baseUrl || SUPABASE_PUBLIC_PROJECT_URL).replace(/\/+$/, '');
  const jwksUrl = `${normalizedBaseUrl}/auth/v1/.well-known/jwks.json`;
  const cached = jwksIsolateCache.get(jwksUrl);
  if (!forceRefresh && cached && nowMs - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
    return { jwks: cached.jwks, fromCache: true };
  }
  if (typeof fetchImpl !== 'function') {
    return { jwks: null, fromCache: false };
  }
  try {
    const response = await fetchImpl(jwksUrl, {
      method: 'GET',
      headers: { accept: 'application/json' }
    });
    if (!response || !response.ok) {
      return { jwks: null, fromCache: false };
    }
    const data = await response.json();
    if (!data || typeof data !== 'object' || !Array.isArray(data.keys)) {
      return { jwks: null, fromCache: false };
    }
    jwksIsolateCache.set(jwksUrl, { jwks: data, fetchedAt: nowMs });
    return { jwks: data, fromCache: false };
  } catch {
    return { jwks: null, fromCache: false };
  }
}

export async function resolveJwtSession(token, env = {}, deps = {}) {
  const parsed = parseJwtHeader(token);
  if (!parsed) {
    return null;
  }
  const { header } = parsed;
  const alg = header.alg;
  if (!alg || alg === 'none') {
    return null;
  }

  const nowSeconds =
    typeof deps?.nowSeconds === 'function'
      ? deps.nowSeconds()
      : (deps?.nowSeconds ?? Math.floor(Date.now() / 1000));
  const nowMs = nowSeconds * 1000;
  const baseUrl = String(
    env?.SUPABASE_URL ?? deps?.supabaseUrl ?? SUPABASE_PUBLIC_PROJECT_URL
  ).replace(/\/+$/, '');

  if (alg === 'ES256') {
    const kid = typeof header.kid === 'string' && header.kid.trim() ? header.kid.trim() : null;
    if (!kid) {
      return null;
    }

    const injectedJwks = deps?.jwks ?? env?.SUPABASE_JWKS ?? null;
    if (injectedJwks) {
      let resolvedJwks =
        typeof injectedJwks === 'function'
          ? await injectedJwks({ kid, forceRefresh: false })
          : injectedJwks;
      const keys = extractJwkList(resolvedJwks);
      if (
        typeof injectedJwks === 'function' &&
        !keys.some((k) => k && k.kid === kid)
      ) {
        resolvedJwks = await injectedJwks({ kid, forceRefresh: true });
      }
      return verifyJwtEs256(token, resolvedJwks, nowSeconds, { supabaseUrl: baseUrl });
    }

    const fetchImpl = deps?.fetch ?? env?.fetch ?? globalThis.fetch;
    const initial = await fetchJwksForProject(baseUrl, fetchImpl, {
      forceRefresh: false,
      nowMs
    });
    if (!initial.jwks) {
      return null;
    }

    let activeJwks = initial.jwks;
    const hasKid = extractJwkList(activeJwks).some((k) => k && k.kid === kid);
    if (!hasKid && initial.fromCache) {
      const refreshed = await fetchJwksForProject(baseUrl, fetchImpl, {
        forceRefresh: true,
        nowMs
      });
      if (!refreshed.jwks) {
        return null;
      }
      activeJwks = refreshed.jwks;
    }

    return verifyJwtEs256(token, activeJwks, nowSeconds, { supabaseUrl: baseUrl });
  }

  if (alg === 'HS256') {
    if (typeof env?.SUPABASE_JWT_SECRET !== 'string' || !env.SUPABASE_JWT_SECRET.trim()) {
      return null;
    }
    return verifyJwtHs256(token, env.SUPABASE_JWT_SECRET, nowSeconds, {
      supabaseUrl: baseUrl
    });
  }

  return null;
}

export function isPublishableAnonKey(rawKey, env = {}) {
  if (typeof rawKey !== 'string') {
    return false;
  }
  const key = rawKey.trim();
  if (!key || /\s/.test(key)) {
    return false;
  }
  if (/^(?:sb_secret_|sbp_)/i.test(key) || /sb_secret_|service_role/i.test(key)) {
    return false;
  }
  if (
    (typeof env?.SUPABASE_SERVICE_ROLE_KEY === 'string' &&
      env.SUPABASE_SERVICE_ROLE_KEY.trim() &&
      key === env.SUPABASE_SERVICE_ROLE_KEY.trim()) ||
    (typeof env?.SUPABASE_JWT_SECRET === 'string' &&
      env.SUPABASE_JWT_SECRET.trim() &&
      key === env.SUPABASE_JWT_SECRET.trim())
  ) {
    return false;
  }
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(utf8Decoder.decode(base64UrlToUint8Array(parts[1])));
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return false;
      }
      if (payload.role !== 'anon') {
        return false;
      }
    } catch {
      return false;
    }
  } else if (parts.length !== 1) {
    return false;
  }
  return true;
}

export function extractSessionToken(request) {
  const authHeader = request.headers.get('authorization');
  if (typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }
  const cookieHeader = request.headers.get('cookie');
  if (typeof cookieHeader === 'string' && cookieHeader.trim()) {
    const cookies = cookieHeader.split(';');
    for (const part of cookies) {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) continue;
      const name = part.slice(0, eqIdx).trim();
      if (name === SESSION_COOKIE_NAME) {
        const rawValue = part.slice(eqIdx + 1).trim();
        if (!rawValue) return null;
        try {
          return decodeURIComponent(rawValue);
        } catch {
          return rawValue;
        }
      }
    }
  }
  return null;
}

export function extractLikeVisitorToken(request) {
  const cookieHeader = request.headers.get('cookie');
  if (typeof cookieHeader !== 'string' || !cookieHeader.trim()) return null;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    if (part.slice(0, eqIdx).trim() !== LIKE_VISITOR_COOKIE_NAME) continue;
    const value = part.slice(eqIdx + 1).trim().toLowerCase();
    return LIKE_VISITOR_TOKEN_PATTERN.test(value) ? value : null;
  }
  return null;
}

function createLikeVisitorToken() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function buildLikeVisitorCookieHeader(token) {
  return `${LIKE_VISITOR_COOKIE_NAME}=${token}; Path=/api/likes; Max-Age=${LIKE_VISITOR_COOKIE_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

export async function hashLikeVisitorToken(token) {
  return computeSha256Hex(`vitrine-curtidas:v1:${token}`);
}

function sanitizeVerifiedUserMetadata(rawMeta) {
  if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
    return undefined;
  }
  const clean = {};
  for (const key of ['full_name', 'name', 'avatar_url', 'picture']) {
    if (typeof rawMeta[key] === 'string' && rawMeta[key].trim()) {
      clean[key] = rawMeta[key].trim();
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

function serializeSessionUser(user) {
  const out = { id: user.id };
  if (typeof user.email === 'string' && user.email) {
    out.email = user.email;
  }
  if (user.user_metadata && typeof user.user_metadata === 'object' && Object.keys(user.user_metadata).length > 0) {
    out.user_metadata = user.user_metadata;
  }
  return out;
}

function normalizeVerifiedUser(result, token) {
  if (!result) return null;
  if (typeof result === 'string' && result.trim()) {
    return { id: result.trim(), token };
  }
  if (typeof result === 'object') {
    const id =
      (typeof result.id === 'string' && result.id.trim()) ||
      (typeof result.sub === 'string' && result.sub.trim()) ||
      (typeof result.userId === 'string' && result.userId.trim()) ||
      (typeof result.user?.id === 'string' && result.user.id.trim()) ||
      null;
    if (id) {
      const normalized = { id, token };
      const rawEmail =
        (typeof result.email === 'string' && result.email.trim()) ||
        (typeof result.user?.email === 'string' && result.user.email.trim()) ||
        null;
      if (rawEmail) {
        normalized.email = rawEmail;
      }
      const meta = sanitizeVerifiedUserMetadata(result.user_metadata ?? result.user?.user_metadata);
      if (meta) {
        normalized.user_metadata = meta;
      }
      return normalized;
    }
  }
  return null;
}

const HARNESS_TOKENS = Object.freeze({
  'token-owner': '10000000-0000-0000-0000-000000000001',
  'token-member': '10000000-0000-0000-0000-000000000002',
  'token-stranger': '10000000-0000-0000-0000-000000000003'
});

const DEFAULT_MEMORY_SEED = Object.freeze({
  sites: [
    {
      id: '20000000-0000-0000-0000-000000000001',
      owner_user_id: '10000000-0000-0000-0000-000000000001',
      slug: 'pizza-a',
      name: 'Pizza A',
      template: 'pizzeria-v1',
      updatedAt: '2026-11-11T00:00:00.000Z'
    },
    {
      id: '20000000-0000-0000-0000-000000000002',
      owner_user_id: '10000000-0000-0000-0000-000000000001',
      slug: 'pizza-b',
      name: 'Pizza B',
      template: 'pizzeria-v1',
      updatedAt: '2026-11-11T00:00:00.000Z'
    }
  ],
  memberships: [
    {
      site_id: '20000000-0000-0000-0000-000000000001',
      user_id: '10000000-0000-0000-0000-000000000002',
      role: 'collaborator'
    }
  ],
  drafts: [
    {
      siteId: '20000000-0000-0000-0000-000000000001',
      revision: 1,
      updatedAt: '2026-11-11T00:00:00.000Z',
      content: {
        schemaVersion: 1,
        template: 'pizzeria-v1',
        slug: 'pizza-a',
        businessName: 'Pizza A',
        whatsapp: '5511999999999',
        categories: [],
        items: [
          {
            id: 'margherita',
            name: 'Margherita',
            description: 'Molho de tomate artesanal, muçarela e manjericão fresco.',
            priceCents: 4500,
            active: true,
            available: true
          }
        ]
      }
    },
    {
      siteId: '20000000-0000-0000-0000-000000000002',
      revision: 1,
      updatedAt: '2026-11-11T00:00:00.000Z',
      content: {
        schemaVersion: 1,
        template: 'pizzeria-v1',
        slug: 'pizza-b',
        businessName: 'Pizza B',
        whatsapp: '5511999999999',
        categories: [],
        items: []
      }
    }
  ]
});

async function resolveSessionUser(request, env, deps) {
  const token = extractSessionToken(request);
  if (!token) {
    return null;
  }

  const verifier = deps.authVerifier;
  if (verifier) {
    try {
      const fn = typeof verifier === 'function' ? verifier : verifier.verify?.bind(verifier);
      if (typeof fn !== 'function') {
        return null;
      }
      let result;
      try {
        result = await fn(token, request, env);
      } catch (err) {
        if (err instanceof TypeError && /headers|url|method/i.test(String(err.message))) {
          result = await fn(request, token, env);
        } else {
          throw err;
        }
      }
      return normalizeVerifiedUser(result, token);
    } catch {
      return null;
    }
  }

  const hasSupabaseAuthConfig = Boolean(
    env?.SUPABASE_URL ||
    env?.SUPABASE_JWT_SECRET ||
    env?.SUPABASE_JWKS ||
    deps?.jwks ||
    deps?.supabaseUrl
  );

  if (!hasSupabaseAuthConfig && Object.hasOwn(HARNESS_TOKENS, token)) {
    return { id: HARNESS_TOKENS[token], token };
  }

  const verified = await resolveJwtSession(token, env, deps);
  if (env.COLETIVO_REQUIRED === 'true' && !verified?.coletivoLinked) return null;
  return normalizeVerifiedUser(verified, token);
}

export function createMemoryStore(initial = DEFAULT_MEMORY_SEED) {
  const sites = new Map();
  const drafts = new Map();
  const memberships = [];
  const auditLogs = [];
  const profiles = new Map();
  const customizationRequests = [];
  const publicationsBySlug = new Map();
  const publicationsByHash = new Map();
  const metricsDaily = new Map();
  const itemLikes = new Map();
  const auctionBook = createAuctionBook();

  if (initial.sites instanceof Map) {
    for (const [key, value] of initial.sites.entries()) {
      sites.set(key, structuredClone(value));
    }
  } else if (Array.isArray(initial.sites)) {
    for (const site of initial.sites) {
      if (site?.id) {
        sites.set(site.id, structuredClone(site));
      }
    }
  }

  if (initial.drafts instanceof Map) {
    for (const [key, value] of initial.drafts.entries()) {
      drafts.set(key, structuredClone(value));
    }
  } else if (Array.isArray(initial.drafts)) {
    for (const draft of initial.drafts) {
      const siteId = draft?.siteId ?? draft?.site_id;
      if (siteId) {
        drafts.set(siteId, {
          siteId,
          revision: draft.revision ?? 1,
          updatedAt: draft.updatedAt ?? draft.updated_at ?? new Date().toISOString(),
          content: structuredClone(draft.content ?? {})
        });
      }
    }
  }

  const rawMemberships = initial.memberships ?? initial.siteMemberships ?? [];
  if (Array.isArray(rawMemberships)) {
    for (const entry of rawMemberships) {
      const siteId = entry?.siteId ?? entry?.site_id;
      const userId = entry?.userId ?? entry?.user_id;
      if (siteId && userId) {
        memberships.push({
          siteId,
          userId,
          role: entry.role ?? 'collaborator'
        });
      }
    }
  }

  if (Array.isArray(initial.profiles)) {
    for (const profile of initial.profiles) {
      const userId = profile?.userId ?? profile?.user_id;
      if (userId) {
        profiles.set(
          userId,
          formatProfileRecord(userId, profile, profile.interests ?? [])
        );
      }
    }
  }

  if (Array.isArray(initial.customizationRequests)) {
    for (const reqRecord of initial.customizationRequests) {
      if (reqRecord?.id && (reqRecord.userId ?? reqRecord.user_id)) {
        customizationRequests.push(structuredClone(reqRecord));
      }
    }
  }

  if (Array.isArray(initial.metricsDaily)) {
    for (const row of initial.metricsDaily) {
      const siteId = row?.siteId ?? row?.site_id;
      const metricDate = row?.metricDate ?? row?.metric_date;
      const metricHour = Number(row?.metricHour ?? row?.metric_hour ?? 0);
      const itemKey = String(row?.itemKey ?? row?.item_key ?? '');
      const metricName = String(row?.metricName ?? row?.metric_name ?? '');
      if (siteId && metricDate && metricName) {
        const seeded = {
          site_id: siteId,
          metric_date: metricDate,
          metric_hour: metricHour,
          item_key: itemKey,
          metric_name: metricName,
          source: String(row.source ?? ''),
          campaign: String(row.campaign ?? ''),
          count_value: Number(row.countValue ?? row.count_value ?? 0),
          estimated_cents: Number(row.estimatedCents ?? row.estimated_cents ?? 0),
          updated_at: row.updatedAt ?? row.updated_at ?? new Date().toISOString()
        };
        metricsDaily.set(metricRowKey(seeded), seeded);
      }
    }
  }

  if (Array.isArray(initial.itemLikes)) {
    for (const row of initial.itemLikes) {
      const siteId = row?.siteId ?? row?.site_id;
      const itemKey = String(row?.itemKey ?? row?.item_key ?? '');
      const visitorHash = String(row?.visitorHash ?? row?.visitor_hash ?? '');
      if (siteId && itemKey && LIKE_VISITOR_HASH_PATTERN.test(visitorHash)) {
        itemLikes.set(`${siteId}:${itemKey}:${visitorHash}`, {
          site_id: siteId,
          item_key: itemKey,
          visitor_hash: visitorHash,
          created_at: row.createdAt ?? row.created_at ?? new Date().toISOString()
        });
      }
    }
  }

  async function resolveLikeTarget(storeApi, slug) {
    const pub =
      (await storeApi.getPublicationBySlug(slug)) ??
      (await sharedPublicPublications.getPublicationBySlug(slug));
    if (!pub || !pub.menu) {
      throw new PortalValidationError(404, 'PUBLICATION_NOT_FOUND', 'Vitrine publicada não encontrada.');
    }
    let siteId = pub.siteId ?? null;
    if (!siteId) {
      for (const site of sites.values()) {
        if (site.slug === slug) {
          siteId = site.id;
          break;
        }
      }
    }
    const itemIds = new Set(
      Array.isArray(pub.menu.items)
        ? pub.menu.items.map((item) => (typeof item?.id === 'string' ? item.id.trim() : '')).filter(Boolean)
        : []
    );
    return { siteId: siteId ?? `pub-${slug}`, itemIds };
  }

  function getRoleForSite(site, userId) {
    if (!site || !userId) return null;
    const ownerId = site.ownerUserId ?? site.owner_user_id;
    if (ownerId === userId) {
      return 'owner';
    }
    const membership = memberships.find(m => m.siteId === site.id && m.userId === userId);
    return membership ? (membership.role ?? 'collaborator') : null;
  }

  function formatSiteSummary(site, role) {
    return {
      id: site.id,
      slug: site.slug,
      name: site.name,
      storefrontType:
        site.storefrontType ?? site.storefront_type ?? DEFAULT_STOREFRONT_TYPE,
      template: site.template ?? DEFAULT_TEMPLATE,
      role,
      updatedAt: site.updatedAt ?? site.updated_at ?? site.createdAt ?? site.created_at,
      ...siteLifecycleFields(site)
    };
  }

  function memoryPublishedAt(site) {
    const publication = publicationsBySlug.get(site.slug);
    if (!publication || (publication.siteId && publication.siteId !== site.id)) return null;
    return typeof publication.publishedAt === 'string' ? publication.publishedAt : null;
  }

  return {
    sites,
    drafts,
    memberships,
    profiles,
    customizationRequests,
    publicationsBySlug,
    publicationsByHash,
    metricsDaily,
    itemLikes,
    ...createMemorySiteLifecycle({ sites, drafts, memberships, auditLogs, publicationsBySlug, publicationsByHash }),
    ...createMemoryQuoteWebhooks({ sites }),
    ...createMemoryTeamInvitations({ sites, memberships, profiles, auditLogs, roleFor: getRoleForSite }),
    ...createMemoryAutoReply({ sites, publicationsBySlug, memberships }),
    ...createMemorySiteIntegrations({ sites, memberships, auditLogs }),

    async getItemLikes(slug, visitorHash = null) {
      const { siteId, itemIds } = await resolveLikeTarget(this, slug);
      const counts = {};
      const liked = [];
      for (const row of itemLikes.values()) {
        if (row.site_id !== siteId || !itemIds.has(row.item_key)) continue;
        counts[row.item_key] = (counts[row.item_key] ?? 0) + 1;
        if (visitorHash && row.visitor_hash === visitorHash) {
          liked.push(row.item_key);
        }
      }
      liked.sort();
      return { counts, liked };
    },

    async setItemLike(slug, itemId, visitorHash, liked, { now = new Date() } = {}) {
      if (!LIKE_VISITOR_HASH_PATTERN.test(String(visitorHash ?? '')) || typeof liked !== 'boolean') {
        throw new PortalValidationError(400, 'INVALID_LIKE_REQUEST', 'Curtida inválida.');
      }
      const { siteId, itemIds } = await resolveLikeTarget(this, slug);
      if (!itemIds.has(itemId)) {
        throw new PortalValidationError(422, 'INVALID_LIKE_ITEM', 'Item inexistente na vitrine publicada.');
      }

      const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
      const key = `${siteId}:${itemId}:${visitorHash}`;
      if (liked && !itemLikes.has(key)) {
        const windowStartMs = nowMs - 3600 * 1000;
        let siteRecent = 0;
        let itemRecent = 0;
        for (const row of itemLikes.values()) {
          if (row.site_id !== siteId || Date.parse(row.created_at) <= windowStartMs) continue;
          siteRecent += 1;
          if (row.item_key === itemId) itemRecent += 1;
        }
        if (
          itemRecent >= ITEM_LIKE_LIMITS.perItemPerHour ||
          siteRecent >= ITEM_LIKE_LIMITS.perSitePerHour
        ) {
          throw new PortalValidationError(
            429,
            'LIKE_RATE_LIMITED',
            'Muitas curtidas nesta vitrine agora. Tente novamente em alguns minutos.'
          );
        }
        itemLikes.set(key, {
          site_id: siteId,
          item_key: itemId,
          visitor_hash: visitorHash,
          created_at: new Date(nowMs).toISOString()
        });
      } else if (!liked) {
        itemLikes.delete(key);
      }

      let count = 0;
      for (const row of itemLikes.values()) {
        if (row.site_id === siteId && row.item_key === itemId) count += 1;
      }
      return { itemId, liked, count };
    },

    async getSiteItemLikeStats(siteId, userId, sinceIso) {
      if (!getRoleForSite(sites.get(siteId), userId)) {
        return [];
      }
      const sinceMs = Date.parse(sinceIso);
      const byItem = new Map();
      for (const row of itemLikes.values()) {
        if (row.site_id !== siteId) continue;
        const stat = byItem.get(row.item_key) ?? {
          item_key: row.item_key,
          total_likes: 0,
          period_likes: 0
        };
        stat.total_likes += 1;
        if (Date.parse(row.created_at) >= sinceMs) stat.period_likes += 1;
        byItem.set(row.item_key, stat);
      }
      return [...byItem.values()];
    },

    addMembership(siteId, userId, role = 'collaborator') {
      const exists = memberships.some(m => m.siteId === siteId && m.userId === userId);
      if (!exists) {
        memberships.push({ siteId, userId, role });
      }
    },

    async listReleases(siteId) {
      return [...publicationsByHash.values()].filter(entry => entry.siteId === siteId)
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.revision - a.revision)
        .slice(0, 5);
    },

    async rollbackRelease(siteId, revision, actorId) {
      const publication = (await this.listReleases(siteId)).find(entry => entry.revision === revision);
      if (!publication) return null;
      publicationsBySlug.set(publication.slug, publication);
      auditLogs.push({
        siteId, actorUserId: actorId, action: 'rollback', entityType: 'publication',
        entityId: String(revision), summary: { artifactHash: publication.hash },
        createdAt: new Date().toISOString()
      });
      return publication;
    },

    async listAuditLogs(siteId) {
      return structuredClone(auditLogs.filter(entry => entry.siteId === siteId).slice(-50).reverse());
    },

    async listMembers(siteId) {
      return memberships.filter(entry => entry.siteId === siteId)
        .map(({ userId, role }) => ({ userId, role }));
    },

    async changeMember(siteId, userId, role, actorId) {
      const index = memberships.findIndex(entry => entry.siteId === siteId && entry.userId === userId);
      const site = sites.get(siteId);
      const currentRole = getRoleForSite(site, userId);
      const actorRole = getRoleForSite(site, actorId);
      if (currentRole === 'owner' || ((role === 'admin' || currentRole === 'admin') && actorRole !== 'owner')) {
        return false;
      }
      if (index !== -1) memberships.splice(index, 1);
      if (role) memberships.push({ siteId, userId, role });
      if (!role && index === -1) return false;
      auditLogs.push({
        siteId, actorUserId: actorId, entityType: 'membership', entityId: userId,
        action: role ? (index === -1 ? 'insert' : 'update') : 'delete',
        summary: { role: role ?? currentRole }, createdAt: new Date().toISOString()
      });
      return true;
    },

    async getProfile(userId) {
      if (profiles.has(userId)) {
        return structuredClone(profiles.get(userId));
      }
      return formatProfileRecord(userId, {}, []);
    },

    async upsertProfile(userId, input) {
      const now = new Date().toISOString();
      const record = formatProfileRecord(
        userId,
        {
          ...input,
          updatedAt: now
        },
        input.interests ?? []
      );
      profiles.set(userId, record);
      return structuredClone(record);
    },

    async listCustomizationRequests(userId) {
      return customizationRequests
        .filter((item) => (item.userId ?? item.user_id) === userId)
        .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
        .map((item) => structuredClone(item));
    },

    async createCustomizationRequest(userId, input) {
      if (input.siteId) {
        const site = sites.get(input.siteId);
        const role = getRoleForSite(site, userId);
        if (!role) {
          throw new PortalValidationError(404, 'SITE_NOT_FOUND', 'Vitrine associada não encontrada.');
        }
      }
      const now = new Date().toISOString();
      const record = {
        id: crypto.randomUUID(),
        userId,
        siteId: input.siteId ?? null,
        storefrontType: input.storefrontType,
        templateInterest: input.templateInterest,
        goal: input.goal,
        referenceUrls: [...(input.referenceUrls ?? [])],
        desiredDeadline: input.desiredDeadline ?? '',
        status: 'novo',
        createdAt: now,
        updatedAt: now
      };
      customizationRequests.unshift(record);
      return structuredClone(record);
    },

    async getSite(siteId, userId) {
      const site = sites.get(siteId);
      const role = getRoleForSite(site, userId);
      if (!role) {
        return null;
      }
      return formatSiteSummary(site, role);
    },

    async savePublication(publication) {
      if (!publication || !publication.slug || !publication.hash) {
        throw new Error('Invalid publication record');
      }
      publicationsBySlug.set(publication.slug, publication);
      publicationsByHash.set(`${publication.slug}:${publication.hash}`, publication);
      return publication;
    },

    async getPublicationBySlug(slug) {
      if (publicationsBySlug.has(slug)) {
        return publicationsBySlug.get(slug);
      }
      if (slug === 'loja1') {
        return getPilotLoja1Publication();
      }
      return null;
    },

    listCityListingRows() {
      return [...publicationsBySlug.values()].flatMap((publication) =>
        projectCityListings(publication.menu, publication.publishedAt)
      );
    },

    async listCityIndex() {
      return summarizeCities(this.listCityListingRows());
    },

    async listCityListings({ citySlug, priceMode = null, cursor = null, limit = CITY_PAGE_SIZE }) {
      return paginateCityListings(this.listCityListingRows(), { citySlug, priceMode, cursor, limit });
    },

    async getPublicationByHash(slug, hash) {
      const key = `${slug}:${hash}`;
      if (publicationsByHash.has(key)) {
        return publicationsByHash.get(key);
      }
      if (slug === 'loja1') {
        const pilot = await getPilotLoja1Publication();
        if (pilot.hash === hash) {
          return pilot;
        }
      }
      return null;
    },

    async listSites(userId) {
      const result = [];
      for (const site of sites.values()) {
        const role = getRoleForSite(site, userId);
        if (role) {
          const publication = publicationsBySlug.get(site.slug);
          const ownPublication =
            publication && (!publication.siteId || publication.siteId === site.id)
              ? publication
              : null;
          const draft = drafts.get(site.id);
          result.push({
            ...formatSiteSummary(site, role),
            publishedAt: memoryPublishedAt(site),
            ...buildSiteCardSummary({
              site,
              draftContent: draft?.content,
              publicationMenu: ownPublication?.menu
            })
          });
        }
      }
      return result;
    },

    async getSitePublishedAt(siteId) {
      const site = sites.get(siteId);
      return site ? memoryPublishedAt(site) : null;
    },

    async renameSite(siteId, userId, name) {
      const site = sites.get(siteId);
      const role = getRoleForSite(site, userId);
      if (!role) return null;
      site.name = name;
      site.updatedAt = new Date().toISOString();
      return formatSiteSummary(site, role);
    },

    async lookupMilaRelay(code) {
      const matches = [];
      for (const publication of publicationsBySlug.values()) {
        if (publication.menu?.orderRelay?.code !== code) continue;
        const site = [...sites.values()].find((entry) => entry.slug === publication.slug);
        const whatsapp = site ? drafts.get(site.id)?.content?.whatsapp : null;
        if (!isValidWhatsapp(whatsapp)) continue;
        matches.push({ slug: publication.slug, name: publication.menu.name, whatsapp: whatsapp.trim() });
      }
      return matches;
    },

    async createSite({
      userId,
      name,
      slug,
      storefrontType = DEFAULT_STOREFRONT_TYPE,
      template = DEFAULT_TEMPLATE,
      catalogType,
      content
    }) {
      for (const existing of sites.values()) {
        if (existing.slug === slug) {
          throw new PortalValidationError(
            409,
            'SLUG_TAKEN',
            'Este identificador (slug) já está em uso por outra vitrine.'
          );
        }
      }
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const siteRecord = {
        id,
        ownerUserId: userId,
        slug,
        name,
        storefrontType,
        template,
        createdAt: now,
        updatedAt: now
      };
      const draftRecord = {
        siteId: id,
        revision: 1,
        updatedAt: now,
        content: structuredClone(
          content ??
            createInitialDraftContent({
              slug,
              name,
              storefrontType,
              template,
              catalogType
            })
        )
      };
      sites.set(id, siteRecord);
      drafts.set(id, draftRecord);
      return {
        site: formatSiteSummary(siteRecord, 'owner'),
        draft: structuredClone(draftRecord)
      };
    },

    async getDraft(siteId, userId) {
      const site = sites.get(siteId);
      const role = getRoleForSite(site, userId);
      if (!role) {
        return null;
      }
      const draft = drafts.get(siteId);
      if (!draft) {
        return null;
      }
      const cloned = structuredClone(draft);
      cloned.content = migrateLegacyDraftContent(cloned.content, site);
      return cloned;
    },

    async updateDraft({ siteId, userId, revision, content }) {
      const site = sites.get(siteId);
      const role = getRoleForSite(site, userId);
      if (!DRAFT_EDITOR_ROLES.includes(role)) {
        return { status: 'not_found' };
      }
      const current = drafts.get(siteId);
      if (!current) {
        return { status: 'not_found' };
      }
      if (current.revision !== revision) {
        return {
          status: 'conflict',
          currentRevision: current.revision
        };
      }
      const now = new Date().toISOString();
      const nextDraft = {
        siteId,
        revision: current.revision + 1,
        updatedAt: now,
        content: migrateLegacyDraftContent(structuredClone(content), site)
      };
      drafts.set(siteId, nextDraft);
      site.updatedAt = now;
      return {
        status: 'ok',
        draft: structuredClone(nextDraft)
      };
    },

    async recordSiteMetricBatch(slug, events, { now = new Date() } = {}) {
      const pub =
        (await this.getPublicationBySlug(slug)) ??
        (await sharedPublicPublications.getPublicationBySlug(slug));
      if (!pub || !pub.menu) {
        throw new PortalValidationError(404, 'PUBLICATION_NOT_FOUND', 'Vitrine publicada não encontrada.');
      }

      let siteId = pub.siteId ?? null;
      if (!siteId) {
        for (const site of sites.values()) {
          if (site.slug === slug) {
            siteId = site.id;
            break;
          }
        }
      }
      if (!siteId) {
        siteId = `pub-${slug}`;
      }

      const validItemIds = new Set(
        Array.isArray(pub.menu.items)
          ? pub.menu.items.map((item) => item?.id).filter(Boolean)
          : []
      );

      for (const ev of events) {
        if (ev.type === 'item_view' || ev.type === 'item_select') {
          if (!ev.itemId || !validItemIds.has(ev.itemId)) {
            throw new PortalValidationError(
              422,
              'INVALID_EVENT_ITEM',
              `Item inexistente na vitrine publicada: ${String(ev.itemId || '')}.`
            );
          }
        }
      }

      // 13-month retention purge
      const nowDate = now instanceof Date ? now : new Date(now);
      const retentionCutoff = new Date(
        Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - 13, nowDate.getUTCDate())
      )
        .toISOString()
        .slice(0, 10);
      const tomorrowIso = new Date(
        Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate() + 1)
      )
        .toISOString()
        .slice(0, 10);

      for (const [k, row] of metricsDaily.entries()) {
        if (row.site_id === siteId && row.metric_date < retentionCutoff) {
          metricsDaily.delete(k);
        }
      }

      let accepted = 0;
      for (const ev of events) {
        if (ev.date < retentionCutoff || ev.date > tomorrowIso) {
          continue;
        }
        const itemKey = ev.type === 'item_view' || ev.type === 'item_select' ? ev.itemId : '';
        const cents = ev.type === 'whatsapp_order' ? ev.estimatedCents ?? 0 : 0;
        const key = metricRowKey({
          site_id: siteId,
          metric_date: ev.date,
          metric_hour: ev.hour,
          item_key: itemKey,
          metric_name: ev.type,
          source: ev.source,
          campaign: ev.campaign
        });
        const existing = metricsDaily.get(key);
        if (existing) {
          existing.count_value += ev.count ?? 1;
          existing.estimated_cents += cents;
          existing.updated_at = nowDate.toISOString();
        } else {
          metricsDaily.set(key, {
            site_id: siteId,
            metric_date: ev.date,
            metric_hour: ev.hour,
            item_key: itemKey,
            metric_name: ev.type,
            source: ev.source ?? '',
            campaign: ev.campaign ?? '',
            count_value: ev.count ?? 1,
            estimated_cents: cents,
            updated_at: nowDate.toISOString()
          });
        }
        accepted += 1;
      }

      return { accepted };
    },

    async resolveAuctionPublication(slug) {
      const pub =
        (await this.getPublicationBySlug(slug)) ??
        (await sharedPublicPublications.getPublicationBySlug(slug));
      if (!pub || !pub.menu) throw new AuctionError('PUBLICATION_NOT_FOUND');
      let siteId = pub.siteId ?? null;
      if (!siteId) {
        for (const site of sites.values()) {
          if (site.slug === slug) {
            siteId = site.id;
            break;
          }
        }
      }
      const ownerWhatsapp = siteId ? drafts.get(siteId)?.content?.whatsapp : null;
      return { siteId: siteId ?? `pub-${slug}`, menu: pub.menu, ownerWhatsapps: ownerWhatsapp ? [ownerWhatsapp] : [] };
    },

    async readAuctionBoard(slug, { now = Date.now() } = {}) {
      const { siteId, menu } = await this.resolveAuctionPublication(slug);
      return auctionBook.readBoard({ siteId, menu, now });
    },

    async placeAuctionBid(slug, bid, { visitorKey, now = Date.now() } = {}) {
      const { siteId, menu, ownerWhatsapps } = await this.resolveAuctionPublication(slug);
      return auctionBook.placeBid({ siteId, menu, ...bid, visitorKey, ownerWhatsapps, now });
    },

    async listSiteAuctions(siteId, userId, { now = Date.now() } = {}) {
      if (!TEAM_ROLES.includes(getRoleForSite(sites.get(siteId), userId))) return null;
      return auctionBook.listSiteAuctions({ siteId, now });
    },

    async voidAuctionBid(siteId, userId, bidId, { reason, block = false, now = Date.now() } = {}) {
      if (!TEAM_ROLES.includes(getRoleForSite(sites.get(siteId), userId))) return { status: 'site_not_found' };
      const result = auctionBook.voidBid({ siteId, bidId, reason, block, now });
      if (result.status === 'ok') {
        auditLogs.push({
          siteId,
          actorUserId: userId,
          action: 'auction.bid_void',
          entityType: 'auction_bid',
          entityId: bidId,
          summary: { itemId: result.auction.itemId, blocked: Boolean(block) },
          createdAt: new Date(now).toISOString()
        });
      }
      return result;
    },

    async getSiteInsights(siteId, userId, period = '7d', { referenceDate = new Date() } = {}) {
      const site = sites.get(siteId);
      const role = getRoleForSite(site, userId);
      if (!role) {
        return null;
      }
      const validPeriod = validateInsightsPeriod(period);
      const rows = [];
      for (const row of metricsDaily.values()) {
        if (row.site_id === siteId) {
          rows.push(structuredClone(row));
        }
      }

      const pub =
        (await this.getPublicationBySlug(site.slug)) ??
        (await sharedPublicPublications.getPublicationBySlug(site.slug));
      const draft = drafts.get(siteId);
      const catalogSource = pub?.menu ?? draft?.content ?? {};
      const likeRows = await this.getSiteItemLikeStats(
        siteId,
        userId,
        `${resolveInsightsPeriodStart(validPeriod, referenceDate)}T00:00:00.000Z`
      );

      return withOriginInsights(computeStorefrontInsights({
        siteId,
        period: validPeriod,
        rows,
        likeRows,
        catalogSource,
        referenceDate
      }), rows, { period: validPeriod, referenceDate });
    }
  };
}

export const PUBLICATION_CACHE_TTL_MS = 30 * 1000;
const publicationFetchedAtBySlug = new Map();
const CITY_INDEX_CACHE_TTL_MS = 60 * 1000;
const CITY_INDEX_MAX_ROWS = 1000;
const CITY_LISTING_COLUMNS =
  'city_slug,city,uf,site_slug,site_name,item_id,item_position,item_name,price_mode,price_cents,description,conditions,trade_for,image_url,published_at,sort_key';
const cityIndexCache = { value: null, fetchedAt: 0 };

export function clearPublicationsCache() {
  cityIndexCache.value = null;
  cityIndexCache.fetchedAt = 0;
  sharedPublicPublications.publicationsBySlug.clear();
  sharedPublicPublications.publicationsByHash.clear();
  publicationFetchedAtBySlug.clear();
}

export async function hydratePublicationRecord(row) {
  if (!row || typeof row !== 'object' || !row.menu || typeof row.menu !== 'object') {
    return null;
  }
  const rawMenu = row.menu;
  const hasCategories = Array.isArray(rawMenu.categories) && rawMenu.categories.length > 0;
  const draftLike = {
    schemaVersion: 1,
    template: rawMenu.template ?? DEFAULT_TEMPLATE,
    ...(rawMenu.storefrontType ? { storefrontType: rawMenu.storefrontType } : {}),
    ...(rawMenu.catalogType ? { catalogType: rawMenu.catalogType } : {}),
    slug: row.slug ?? rawMenu.slug,
    businessName: rawMenu.name ?? rawMenu.businessName,
    whatsapp: rawMenu.whatsapp,
    ...(rawMenu.orderRelay?.via === ORDER_RELAY_MILA ? { orderRelay: ORDER_RELAY_MILA } : {}),
    ...(rawMenu.components ? { components: rawMenu.components } : {}),
    ...(rawMenu.orderFields ? { orderFields: rawMenu.orderFields } : {}),
    ...(rawMenu.messages ? { messages: rawMenu.messages } : {}),
    ...(rawMenu.locality ? { locality: { listed: true, city: rawMenu.locality.city, uf: rawMenu.locality.uf } } : {}),
    ...(rawMenu.businessHours ? { businessHours: rawMenu.businessHours } : {}),
    ...(rawMenu.publicAddress ? { publicAddress: rawMenu.publicAddress } : {}),
    ...(rawMenu.quoteLead ? { quoteLead: rawMenu.quoteLead } : {}),
    ...(rawMenu.instagramUrl ? { instagramUrl: rawMenu.instagramUrl } : {}),
    ...(rawMenu.publicEmail ? { publicEmail: rawMenu.publicEmail } : {}),
    ...(rawMenu.localBusiness ? { localSeo: {
      businessType: rawMenu.localBusiness.type,
      ...(rawMenu.localBusiness.areaServed ? { areaServed: rawMenu.localBusiness.areaServed } : {})
    } } : {}),
    ...(rawMenu.structure ? { structure: {
      themeOverrides: rawMenu.structure.theme, navigationMenus: rawMenu.structure.navigation, pages: rawMenu.structure.pages
    } } : {}),
    ...(hasCategories
      ? { categories: rawMenu.categories }
      : { items: Array.isArray(rawMenu.items) ? rawMenu.items : [] })
  };
  const compiled = await compilePublicStorefront(
    draftLike,
    {
      id: row.site_id ?? undefined,
      slug: row.slug ?? rawMenu.slug,
      name: rawMenu.name ?? rawMenu.businessName,
      storefrontType: rawMenu.storefrontType ?? DEFAULT_STOREFRONT_TYPE,
      template: rawMenu.template ?? DEFAULT_TEMPLATE
    },
    {
      siteId: row.site_id ?? undefined,
      maxActiveItems: TECHNICAL_MAX_ACTIVE_ITEMS,
      publicJson: rawMenu.features?.publicJson === true,
      ...(rawMenu.supportBadge === false ? { supportBadge: false } : {}),
      localSeo: Boolean(rawMenu.localBusiness),
      quoteLead: Boolean(rawMenu.quoteLead),
      ...(typeof rawMenu.canonicalUrl === 'string' ? { canonicalUrl: rawMenu.canonicalUrl } : {}),
      revision: Number.isSafeInteger(row.revision) && row.revision >= 1 ? row.revision : 1,
      publishedAt:
        typeof row.published_at === 'string' && row.published_at
          ? row.published_at
          : new Date().toISOString()
    }
  );
  return compiled.publication;
}

function sanitizeDiagnosticText(value) {
  if (typeof value !== 'string' || !value) return '';
  return value
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[REDACTED_KEY]')
    .replace(/\bsbp_[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
    .slice(0, 300);
}

async function readUpstreamErrorDetails(response) {
  if (!response) {
    return { status: 0, code: null, message: null, details: null, hint: null };
  }
  let body = null;
  try {
    const target = typeof response.clone === 'function' ? response.clone() : response;
    body = await target.json();
  } catch {
    body = null;
  }
  return {
    status: Number(response.status) || 0,
    code: body?.code ? sanitizeDiagnosticText(String(body.code)) : null,
    message: body?.message ? sanitizeDiagnosticText(String(body.message)) : null,
    details: body?.details ? sanitizeDiagnosticText(String(body.details)) : null,
    hint: body?.hint ? sanitizeDiagnosticText(String(body.hint)) : null
  };
}

function logUpstreamError(operation, errInfo) {
  console.error(
    JSON.stringify({
      event: 'supabase_upstream_error',
      operation,
      status: errInfo.status,
      code: errInfo.code,
      message: errInfo.message,
      details: errInfo.details,
      hint: errInfo.hint
    })
  );
}

function createUpstreamStoreError(operation, errInfo) {
  const err = new Error(`Supabase ${operation} error: ${errInfo.status}`);
  err.upstream = errInfo;
  return err;
}

function likesUnavailableError() {
  return new PortalValidationError(
    503,
    'LIKES_UNAVAILABLE',
    'As curtidas estão indisponíveis no momento.'
  );
}

async function mapItemLikeRpcError(operation, response) {
  const errInfo = await readUpstreamErrorDetails(response);
  const code = errInfo.code ?? '';
  const message = errInfo.message ?? '';
  if (code === 'P0002' || message.includes('PUBLICATION_NOT_FOUND')) {
    return new PortalValidationError(404, 'PUBLICATION_NOT_FOUND', 'Vitrine publicada não encontrada.');
  }
  if (code === '23514' || message.includes('INVALID_LIKE_ITEM')) {
    return new PortalValidationError(422, 'INVALID_LIKE_ITEM', 'Item inexistente na vitrine publicada.');
  }
  if (code === '22023' || message.includes('INVALID_LIKE_REQUEST')) {
    return new PortalValidationError(400, 'INVALID_LIKE_REQUEST', 'Curtida inválida.');
  }
  if (errInfo.status === 429 || code === 'PT429' || message.includes('LIKE_RATE_LIMITED')) {
    return new PortalValidationError(
      429,
      'LIKE_RATE_LIMITED',
      'Muitas curtidas nesta vitrine agora. Tente novamente em alguns minutos.'
    );
  }
  logUpstreamError(operation, errInfo);
  return likesUnavailableError();
}

const AUCTION_RPC_ERROR_CODES = new Set([
  'INVALID_BID',
  'BIDDER_BLOCKED',
  'BIDDER_IS_OWNER',
  'PUBLICATION_NOT_FOUND',
  'AUCTION_NOT_FOUND',
  'AUCTION_CLOSED',
  'ALREADY_LEADING',
  'AUCTION_BID_LIMIT',
  'BID_TOO_LOW',
  'BID_TOO_HIGH',
  'BID_RATE_LIMITED',
  'TOO_MANY_IDENTITIES'
]);

async function mapAuctionRpcError(operation, response) {
  if (!response) return new AuctionError('AUCTIONS_UNAVAILABLE');
  const errInfo = await readUpstreamErrorDetails(response);
  const code = String(errInfo.message ?? '').trim();
  if (AUCTION_RPC_ERROR_CODES.has(code)) {
    const requiredCents = Number.parseInt(String(errInfo.details ?? ''), 10);
    return new AuctionError(code, Number.isSafeInteger(requiredCents) ? { requiredCents } : {});
  }
  logUpstreamError(operation, errInfo);
  return new AuctionError('AUCTIONS_UNAVAILABLE');
}

export function createSupabaseRestStore({ supabaseUrl, supabaseAnonKey, fetch: customFetch } = {}) {
  const fetchImpl = customFetch ?? globalThis.fetch;
  const baseUrl = String(supabaseUrl ?? '').replace(/\/+$/, '');

  function authHeaders(token, extra = {}) {
    return {
      apikey: String(supabaseAnonKey),
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...extra
    };
  }

  function anonHeaders(extra = {}) {
    return {
      apikey: String(supabaseAnonKey),
      authorization: `Bearer ${supabaseAnonKey}`,
      accept: 'application/json',
      ...extra
    };
  }

  return {
    ...createRestSiteLifecycle({ baseUrl, fetchImpl, authHeaders, anonHeaders }),
    ...createRestQuoteWebhooks({ baseUrl, fetchImpl, authHeaders }),
    ...createRestTeamInvitations({ baseUrl, fetchImpl, authHeaders }),
    ...createRestAutoReply({ baseUrl, fetchImpl, authHeaders }),
    ...createRestSiteIntegrations({ baseUrl, fetchImpl, authHeaders }),

    async getProfile(userId, { token } = {}) {
      const [profileRes, interestsRes] = await Promise.all([
        fetchImpl(
          `${baseUrl}/rest/v1/profiles?user_id=eq.${encodeURIComponent(userId)}&select=user_id,display_name,business_name,city,whatsapp,created_at,updated_at&limit=1`,
          {
            method: 'GET',
            headers: authHeaders(token)
          }
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/profile_interests?user_id=eq.${encodeURIComponent(userId)}&select=interest&order=created_at.asc`,
          {
            method: 'GET',
            headers: authHeaders(token)
          }
        )
      ]);

      const profileRows = profileRes && profileRes.ok ? await profileRes.json() : [];
      const interestRows = interestsRes && interestsRes.ok ? await interestsRes.json() : [];
      const row = Array.isArray(profileRows) && profileRows.length > 0 ? profileRows[0] : {};
      const interests = Array.isArray(interestRows)
        ? interestRows.map((entry) => entry.interest).filter(Boolean)
        : [];
      return formatProfileRecord(userId, row, interests);
    },

    async upsertProfile(userId, input, { token } = {}) {
      const mutableFields = {
        display_name: input.displayName ?? '',
        business_name: input.businessName ?? '',
        city: input.city ?? '',
        whatsapp: input.whatsapp ?? ''
      };
      let profileRes = await fetchImpl(`${baseUrl}/rest/v1/profiles?on_conflict=user_id`, {
        method: 'POST',
        headers: authHeaders(token, {
          prefer: 'resolution=merge-duplicates,return=representation'
        }),
        body: JSON.stringify({
          user_id: userId,
          ...mutableFields
        })
      });

      if (profileRes && profileRes.status === 403) {
        const patchRes = await fetchImpl(
          `${baseUrl}/rest/v1/profiles?user_id=eq.${encodeURIComponent(userId)}`,
          {
            method: 'PATCH',
            headers: authHeaders(token, { prefer: 'return=representation' }),
            body: JSON.stringify(mutableFields)
          }
        );
        if (patchRes && patchRes.ok) {
          const patchedRows = await patchRes.clone().json().catch(() => []);
          if (Array.isArray(patchedRows) && patchedRows.length > 0) {
            profileRes = patchRes;
          } else {
            profileRes = await fetchImpl(`${baseUrl}/rest/v1/profiles`, {
              method: 'POST',
              headers: authHeaders(token, { prefer: 'return=representation' }),
              body: JSON.stringify({
                user_id: userId,
                ...mutableFields
              })
            });
          }
        } else if (patchRes) {
          profileRes = patchRes;
        }
      }

      if (!profileRes.ok) {
        const errInfo = await readUpstreamErrorDetails(profileRes);
        logUpstreamError('upsertProfile', errInfo);
        if (errInfo.code === '23514') {
          throw new PortalValidationError(422, 'INVALID_PROFILE', 'Dados de perfil inválidos.');
        }
        throw createUpstreamStoreError('upsertProfile', errInfo);
      }

      const [savedRow] = await profileRes.json();

      await fetchImpl(
        `${baseUrl}/rest/v1/profile_interests?user_id=eq.${encodeURIComponent(userId)}`,
        {
          method: 'DELETE',
          headers: authHeaders(token)
        }
      );

      const interests = Array.isArray(input.interests) ? input.interests : [];
      if (interests.length > 0) {
        const insInterestsRes = await fetchImpl(`${baseUrl}/rest/v1/profile_interests`, {
          method: 'POST',
          headers: authHeaders(token, { prefer: 'return=representation' }),
          body: JSON.stringify(
            interests.map((interest) => ({
              user_id: userId,
              interest
            }))
          )
        });
        if (!insInterestsRes.ok) {
          const errInfo = await readUpstreamErrorDetails(insInterestsRes);
          logUpstreamError('upsertProfile.interests', errInfo);
          if (errInfo.code === '23514') {
            throw new PortalValidationError(
              422,
              'INVALID_INTERESTS',
              'Não foi possível salvar a área personalizada no banco de dados. Selecione apenas as opções prontas da lista ou aplique a atualização do banco.'
            );
          }
          throw createUpstreamStoreError('upsertProfile.interests', errInfo);
        }
      }

      return formatProfileRecord(userId, savedRow ?? input, interests);
    },

    async listCustomizationRequests(userId, { token } = {}) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/customization_requests?user_id=eq.${encodeURIComponent(userId)}&select=id,user_id,site_id,storefront_type,template_interest,goal,reference_urls,desired_deadline,status,created_at,updated_at&order=created_at.desc`,
        {
          method: 'GET',
          headers: authHeaders(token)
        }
      );
      if (!response.ok) {
        throw new Error(`Supabase listCustomizationRequests error: ${response.status}`);
      }
      const rows = await response.json();
      return (Array.isArray(rows) ? rows : []).map((row) => ({
        id: row.id,
        siteId: row.site_id ?? null,
        storefrontType: row.storefront_type,
        templateInterest: row.template_interest,
        goal: row.goal,
        referenceUrls: Array.isArray(row.reference_urls) ? row.reference_urls : [],
        desiredDeadline: row.desired_deadline ?? '',
        status: row.status ?? 'novo',
        createdAt: row.created_at,
        updatedAt: row.updated_at ?? row.created_at
      }));
    },

    async createCustomizationRequest(userId, input, { token } = {}) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/customization_requests`, {
        method: 'POST',
        headers: authHeaders(token, { prefer: 'return=representation' }),
        body: JSON.stringify({
          user_id: userId,
          site_id: input.siteId ?? null,
          storefront_type: input.storefrontType,
          template_interest: input.templateInterest,
          goal: input.goal,
          reference_urls: input.referenceUrls ?? [],
          desired_deadline: input.desiredDeadline ?? ''
        })
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        if (response.status === 403 || errBody?.code === '42501') {
          throw new PortalValidationError(404, 'SITE_NOT_FOUND', 'Vitrine associada não encontrada.');
        }
        if (errBody?.code === '23514') {
          throw new PortalValidationError(422, 'INVALID_PAYLOAD', 'Dados do pedido de customização inválidos.');
        }
        throw new Error(`Supabase createCustomizationRequest error: ${response.status}`);
      }

      const [row] = await response.json();
      return {
        id: row.id,
        siteId: row.site_id ?? null,
        storefrontType: row.storefront_type,
        templateInterest: row.template_interest,
        goal: row.goal,
        referenceUrls: Array.isArray(row.reference_urls) ? row.reference_urls : [],
        desiredDeadline: row.desired_deadline ?? '',
        status: row.status ?? 'novo',
        createdAt: row.created_at,
        updatedAt: row.updated_at ?? row.created_at
      };
    },

    async readPlatformOperations(resource, { token }) {
      const queries = {
        overview: 'rpc/read_platform_overview',
        'audit-logs': 'audit_logs?select=id,action,entity_type,entity_id,created_at,summary&order=created_at.desc,id.desc&limit=50',
        'customization-requests': 'customization_requests?select=id,status,goal,storefront_type,created_at&order=created_at.desc,id.desc&limit=50'
      };
      const response = await fetchImpl(`${baseUrl}/rest/v1/${queries[resource]}`, { headers: authHeaders(token) });
      if (!response.ok) throw new Error('Falha ao consultar a administração da plataforma.');
      return response.json();
    },

    async updateCustomizationStatus(id, status, { token }) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/customization_requests?id=eq.${encodeURIComponent(id)}&select=id,status`,
        {
          method: 'PATCH', headers: authHeaders(token, { prefer: 'return=representation' }),
          body: JSON.stringify({ status })
        }
      );
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        if (error?.message === 'INVALID_CUSTOMIZATION_TRANSITION') {
          throw new PortalValidationError(409, 'INVALID_CUSTOMIZATION_TRANSITION', 'A solicitação mudou. Confira a etapa atual.');
        }
        throw new Error('Falha ao atualizar a solicitação.');
      }
      return (await response.json())[0] ?? null;
    },

    async isPlatformAdmin(userId, { token }) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/platform_operators?user_id=eq.${encodeURIComponent(userId)}&role=in.(platform_owner,platform_admin)&select=role`,
        { headers: authHeaders(token) }
      );
      if (!response.ok) throw new Error('Falha ao consultar a autorização da plataforma.');
      return (await response.json()).length > 0;
    },

    async lookupMilaRelay(code, { token }) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/lookup_mila_relay`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ target_code: code })
      });
      if (!response.ok) throw new Error('Falha ao localizar a vitrine pelo código da Mila.');
      const rows = await response.json();
      return (Array.isArray(rows) ? rows : [])
        .filter((row) => isValidWhatsapp(row?.whatsapp))
        .map((row) => ({ slug: row.slug, name: row.name, whatsapp: row.whatsapp.trim() }));
    },

    async listCms({ token }) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/platform_cms?select=section_key,draft_content,draft_visible,draft_order,published_at&order=draft_order.asc,section_key.asc`,
        { headers: authHeaders(token) }
      );
      if (!response.ok) throw new Error('Falha ao consultar o CMS.');
      return (await response.json()).map(row => ({
        sectionKey: row.section_key, content: row.draft_content,
        visible: row.draft_visible, displayOrder: row.draft_order, publishedAt: row.published_at
      }));
    },

    async readPublicCms() {
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/read_platform_cms`, {
        headers: anonHeaders()
      });
      if (!response.ok) throw new Error('Falha ao consultar o conteúdo institucional.');
      return (await response.json()).map(row => ({
        sectionKey: row.section_key,
        ...validateCmsSection(row.section_key, { content: row.content, visible: row.visible, displayOrder: row.display_order })
      }));
    },

    async updateCms(sectionKey, input, { token }) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/platform_cms?section_key=eq.${encodeURIComponent(sectionKey)}&select=section_key`,
        {
          method: 'PATCH',
          headers: authHeaders(token, { prefer: 'return=representation' }),
          body: JSON.stringify({
            draft_content: input.content, draft_visible: input.visible, draft_order: input.displayOrder
          })
        }
      );
      if (!response.ok) throw new Error('Falha ao salvar a seção institucional.');
      return (await response.json()).length > 0;
    },

    async publishCms(expectedSections, { token }) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/publish_platform_cms`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ expected_sections: expectedSections })
      });
      if (!response.ok) throw new Error('Falha ao publicar o conteúdo institucional.');
      return response.json();
    },

    async listWidgets(siteId, { token }) {
      const query = new URLSearchParams({
        site_id: 'eq.' + siteId, active: 'eq.true', select: 'id,name,version_tag,bundle_hash_sha256'
      });
      const response = await fetchImpl(`${baseUrl}/rest/v1/custom_components?${query}`, { headers: authHeaders(token) });
      if (!response.ok) throw new Error('Falha ao consultar os componentes aprovados.');
      return (await response.json()).map(widget => ({
        id: widget.id, name: widget.name, version: widget.version_tag, hash: widget.bundle_hash_sha256
      }));
    },

    async approveWidget(widget, { token }) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/custom_components`, {
        method: 'POST', headers: authHeaders(token, { prefer: 'return=minimal' }),
        body: JSON.stringify(widget)
      });
      if (response.status === 409) {
        throw new PortalValidationError(409, 'WIDGET_VERSION_EXISTS', 'Esta versão do componente já existe.');
      }
      if (!response.ok) throw new Error('Falha ao aprovar o componente.');
    },

    async readSandboxBundle(id, hash) {
      const query = new URLSearchParams({ widget_id: id, bundle_hash: hash });
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/read_sandbox_bundle?${query}`, { headers: anonHeaders() });
      if (!response.ok) throw new Error('Falha ao carregar o componente.');
      return response.json();
    },

    async getSiteEntitlements(siteId, { token, env } = {}) {
      // Sem sessão (rotas públicas), só o service_role lê os direitos da vitrine.
      const serviceKey = !token && env?.SUPABASE_SERVICE_ROLE_KEY;
      if (!token && !serviceKey) return null;
      const rpc = serviceKey ? 'service_site_entitlements' : 'read_site_entitlements';
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/${rpc}`, {
        method: 'POST',
        headers: serviceKey
          ? { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' }
          : authHeaders(token),
        body: JSON.stringify({ target_site: siteId })
      });
      // 404: função ainda não migrada; vale o plano free, que é o mais restritivo.
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Falha ao consultar os recursos do plano.');
      const rows = await response.json();
      return Array.isArray(rows) ? rows[0] ?? null : null;
    },

    async listDomains(siteId, { token }) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/custom_domains?site_id=eq.${encodeURIComponent(siteId)}&order=created_at.desc`,
        { headers: authHeaders(token) }
      );
      if (!response.ok) throw new Error('Falha ao consultar domínios.');
      return response.json();
    },

    async addDomain(siteId, challenge, { token }) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/custom_domains`, {
        method: 'POST', headers: authHeaders(token, { prefer: 'return=representation' }),
        body: JSON.stringify({
          site_id: siteId, hostname: challenge.hostname,
          is_apex: challenge.is_apex, cname_target: challenge.cname_target
        })
      });
      if (response.status === 409) {
        throw new PortalValidationError(409, 'HOSTNAME_TAKEN', 'Este endereço já está vinculado.');
      }
      if (!response.ok) throw await hostnameQuarantinedError(response) ?? new Error('Falha ao cadastrar o domínio.');
      return (await response.json())[0];
    },

    async pendingDomains(env) {
      const url = new URL(`${baseUrl}/rest/v1/custom_domains`);
      url.search = new URLSearchParams({
        status: 'eq.verifying', cf_hostname_id: 'not.is.null', order: 'lease_until.asc', limit: '8'
      });
      const token = env.SUPABASE_SERVICE_ROLE_KEY;
      const response = await fetchImpl(url, { headers: { apikey: token, authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error('Falha ao consultar domínios pendentes.');
      return response.json();
    },

    async changeDomain(domain, change, { env, claim = false, remove = false }) {
      const endpoint = new URL(`${baseUrl}/rest/v1/custom_domains`);
      endpoint.search = new URLSearchParams({
        id: 'eq.' + domain.id, site_id: 'eq.' + domain.site_id,
        lease_until: claim ? 'lt.' + new Date().toISOString() : 'eq.' + domain.lease_until,
        ...(claim ? { status: 'eq.' + domain.status } : {})
      });
      const token = env.SUPABASE_SERVICE_ROLE_KEY;
      const response = await fetchImpl(endpoint, {
        method: remove ? 'DELETE' : 'PATCH',
        headers: {
          apikey: token, authorization: `Bearer ${token}`, 'content-type': 'application/json',
          prefer: 'return=representation'
        },
        ...(remove ? {} : { body: JSON.stringify(change) })
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        if (error?.message?.includes('DOMAIN_QUOTA_REACHED')) {
          throw new PortalValidationError(403, 'DOMAIN_QUOTA_REACHED', 'A cota de domínios da plataforma foi atingida.');
        }
        throw new Error('Falha ao atualizar o estado do domínio.');
      }
      return (await response.json())[0] ?? null;
    },

    async resolveDomain(hostname) {
      const endpoint = new URL(`${baseUrl}/rest/v1/rpc/resolve_showcase_hostname`);
      endpoint.searchParams.set('requested_hostname', hostname);
      const response = await fetchImpl(endpoint, { headers: anonHeaders() });
      if (!response.ok) throw new Error('Falha ao resolver o domínio.');
      return response.json();
    },

    async resolveDomainRoute(hostname) {
      return fetchShowcaseRoute({ baseUrl, headers: anonHeaders(), fetch: fetchImpl }, hostname);
    },

    async isPublicJsonEnabled(slug) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/public_json_enabled`, {
        method: 'POST',
        headers: { ...anonHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ target_slug: slug })
      });
      // 404: migração ainda não aplicada; vale como desligado.
      if (response.status === 404) return false;
      if (!response.ok) throw new Error('Falha ao consultar o vitrine.json.');
      return (await response.json()) === true;
    },

    async listAssets(siteId, { token }) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/assets?site_id=eq.${encodeURIComponent(siteId)}&upload_state=eq.ready&order=created_at.desc`,
        { headers: authHeaders(token) }
      );
      if (!response.ok) throw new Error('Falha ao consultar a biblioteca.');
      return (await response.json()).map(row => ({
        id: row.id, key: row.object_key, url: row.public_url,
        bytes: row.byte_size, provider: row.storage_provider
      }));
    },

    async reserveAsset(asset, { token }) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/assets`, {
        method: 'POST',
        headers: authHeaders(token, { prefer: 'return=minimal' }),
        body: JSON.stringify(asset)
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        if (error?.message?.includes('ASSET_QUOTA_EXCEEDED')) {
          throw new PortalValidationError(409, 'ASSET_QUOTA_EXCEEDED', 'Limite de arquivos da vitrine atingido.');
        }
        throw new Error('Falha ao reservar espaço para o arquivo.');
      }
    },

    async completeAsset(id, { token }) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/assets?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: authHeaders(token, { prefer: 'return=representation' }),
        body: JSON.stringify({ upload_state: 'ready' })
      });
      if (!response.ok || !(await response.json()).length) throw new Error('Falha ao registrar o arquivo.');
    },

    async removeAsset(id, { token }) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/assets?id=eq.${encodeURIComponent(id)}`, {
        method: 'DELETE', headers: authHeaders(token)
      });
      if (!response.ok) throw new Error('Falha ao remover o arquivo da biblioteca.');
    },

    async listPlatformTemplates({ token }) {
      const fields = 'code,name,storefront_type,catalog_type,default_tokens,default_sections';
      const query = new URLSearchParams({
        select: fields, order: 'name.asc', limit: '100'
      });
      const response = await fetchImpl(`${baseUrl}/rest/v1/templates?${query}`, { headers: authHeaders(token) });
      if (!response.ok) throw new Error('Falha ao consultar os modelos.');
      return response.json();
    },

    async createPlatformTemplate(code, baseCode, template, { token }) {
      const query = new URLSearchParams({
        code: 'eq.' + baseCode, select: 'storefront_type,catalog_type,schema_version'
      });
      const baseResponse = await fetchImpl(`${baseUrl}/rest/v1/templates?${query}`, { headers: authHeaders(token) });
      if (!baseResponse.ok) throw new Error('Falha ao consultar o modelo-base.');
      const [base] = await baseResponse.json();
      if (!base) return null;
      const response = await fetchImpl(`${baseUrl}/rest/v1/templates`, {
        method: 'POST', headers: authHeaders(token, { prefer: 'return=representation' }),
        body: JSON.stringify({ ...base, ...template, code })
      });
      if (response.status === 409) throw new PortalValidationError(409, 'TEMPLATE_EXISTS', 'Já existe um modelo com esse identificador.');
      if (!response.ok) throw new Error('Falha ao cadastrar o modelo.');
      return (await response.json())[0] ?? null;
    },

    async listStructureTemplates(catalogType, { token }) {
      const query = new URLSearchParams({
        catalog_type: 'eq.' + catalogType, active: 'eq.true', is_custom_only: 'eq.false',
        select: 'code,name', order: 'name.asc', limit: '100'
      });
      const response = await fetchImpl(`${baseUrl}/rest/v1/templates?${query}`, { headers: authHeaders(token) });
      if (!response.ok) throw new Error('Falha ao consultar modelos compatíveis.');
      return response.json();
    },

    async updatePlatformTemplate(code, template, { token }) {
      const response = await fetchImpl(`${baseUrl}/rest/v1/templates?code=eq.${encodeURIComponent(code)}`, {
        method: 'PATCH', headers: authHeaders(token, { prefer: 'return=representation' }),
        body: JSON.stringify(template)
      });
      if (!response.ok) throw new Error('Falha ao salvar o modelo.');
      return (await response.json())[0] ?? null;
    },

    async getStructureDefaults(template, { token }) {
      const [templateResult, moduleResult] = await Promise.all([
        fetchImpl(`${baseUrl}/rest/v1/templates?code=eq.${encodeURIComponent(template)}&active=eq.true&is_custom_only=eq.false&select=default_tokens,default_sections,default_pages,catalog_type`,
          { headers: authHeaders(token) }),
        fetchImpl(`${baseUrl}/rest/v1/modules?active=eq.true&select=code,default_config`,
          { headers: authHeaders(token) })
      ]);
      if (!templateResult.ok || !moduleResult.ok) throw new Error('Falha ao consultar os modelos da vitrine.');
      const [row] = await templateResult.json();
      return {
        catalogType: row?.catalog_type,
        template: { defaultTokens: row?.default_tokens, defaultSections: row?.default_sections, defaultPages: row?.default_pages },
        modules: Object.fromEntries((await moduleResult.json()).map(entry => [entry.code, entry.default_config]))
      };
    },

    async listReleases(siteId, { token }) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/publication_releases?site_id=eq.${encodeURIComponent(siteId)}&order=published_at.desc,revision.desc&limit=5`,
        { headers: authHeaders(token) }
      );
      if (!response.ok) throw new Error('Falha ao consultar as versões publicadas.');
      return Promise.all((await response.json()).map(async row => ({
        ...await hydratePublicationRecord(row),
        storedHash: row.artifact_hash
      })));
    },

    async rollbackRelease(siteId, revision, _actorId, { token }) {
      const release = (await this.listReleases(siteId, { token })).find(entry => entry.revision === revision);
      if (!release || release.hash !== release.storedHash) return null;
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/rollback_showcase`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ target_site: siteId, target_revision: revision, target_hash: release.hash })
      });
      if (!response.ok) throw new Error('Falha ao restaurar a versão publicada.');
      return hydratePublicationRecord(await response.json());
    },

    async listAuditLogs(siteId, { token }) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/audit_logs?site_id=eq.${encodeURIComponent(siteId)}&order=created_at.desc,id.desc&limit=50`,
        { headers: authHeaders(token) }
      );
      if (!response.ok) throw new Error('Falha ao consultar o histórico da vitrine.');
      return (await response.json()).map(row => ({
        siteId: row.site_id, actorUserId: row.actor_user_id, action: row.action,
        entityType: row.entity_type, entityId: row.entity_id,
        summary: row.summary, createdAt: row.created_at
      }));
    },

    async listMembers(siteId, { token }) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/site_memberships?site_id=eq.${encodeURIComponent(siteId)}&select=user_id,role&order=user_id.asc`,
        { headers: authHeaders(token) }
      );
      if (!response.ok) throw new Error('Falha ao consultar a equipe da vitrine.');
      return (await response.json()).map(row => ({ userId: row.user_id, role: row.role }));
    },

    async changeMember(siteId, userId, role, _actorId, { token }) {
      const endpoint = `${baseUrl}/rest/v1/site_memberships`;
      const response = role
        ? await fetchImpl(`${baseUrl}/rest/v1/rpc/set_showcase_member`, {
          method: 'POST',
          headers: authHeaders(token),
          body: JSON.stringify({ target_site: siteId, target_user: userId, target_role: role })
        })
        : await fetchImpl(`${endpoint}?site_id=eq.${encodeURIComponent(siteId)}&user_id=eq.${encodeURIComponent(userId)}`, {
          method: 'DELETE',
          headers: authHeaders(token, { prefer: 'return=representation' })
        });
      if ([400, 401, 403, 409].includes(response.status)) return false;
      if (!response.ok) throw new Error('Falha ao atualizar a equipe da vitrine.');
      return Boolean(role) || (await response.json()).length > 0;
    },

    async listSites(userId, { token } = {}) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/sites?select=id,owner_user_id,slug,name,storefront_type,template,created_at,updated_at,paused_at,archived_at,site_memberships(user_id,role),drafts(content),publications(published_at,menu)&order=created_at.asc`,
        {
          method: 'GET',
          headers: authHeaders(token)
        }
      );
      if (!response.ok) {
        throw new Error(`Supabase listSites error: ${response.status}`);
      }
      const rows = await response.json();
      return rows.map(row => {
        // publications.site_id e drafts.site_id são chaves primárias: o PostgREST embute objeto (ou array em versões antigas).
        const publication = Array.isArray(row.publications) ? row.publications[0] : row.publications;
        const draft = Array.isArray(row.drafts) ? row.drafts[0] : row.drafts;
        return {
          id: row.id,
          slug: row.slug,
          name: row.name,
          storefrontType: row.storefront_type ?? DEFAULT_STOREFRONT_TYPE,
          template: row.template ?? DEFAULT_TEMPLATE,
          role: row.owner_user_id === userId ? 'owner' :
            row.site_memberships?.find(member => member.user_id === userId)?.role ?? 'collaborator',
          updatedAt: row.updated_at ?? row.created_at,
          ...siteLifecycleFields(row),
          publishedAt: typeof publication?.published_at === 'string' ? publication.published_at : null,
          ...buildSiteCardSummary({
            site: row,
            draftContent: draft?.content,
            publicationMenu: publication?.menu
          })
        };
      });
    },

    async getSitePublishedAt(siteId, { token } = {}) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/publications?site_id=eq.${encodeURIComponent(siteId)}&select=published_at&limit=1`,
        { headers: authHeaders(token) }
      );
      if (!response.ok) throw new Error('Falha ao consultar a publicação da vitrine.');
      const [row] = await response.json();
      return typeof row?.published_at === 'string' ? row.published_at : null;
    },

    async renameSite(siteId, userId, name, { token } = {}) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/sites?id=eq.${encodeURIComponent(siteId)}&select=id,owner_user_id,slug,name,storefront_type,template,created_at,updated_at,paused_at,archived_at,site_memberships(user_id,role)`,
        {
          method: 'PATCH',
          headers: authHeaders(token, { prefer: 'return=representation' }),
          body: JSON.stringify({ name })
        }
      );
      if (!response.ok) {
        const errInfo = await readUpstreamErrorDetails(response);
        if (errInfo.code === '23514') {
          throw new PortalValidationError(400, 'INVALID_NAME', 'O nome da vitrine deve ter entre 1 e 160 caracteres.');
        }
        logUpstreamError('renameSite', errInfo);
        throw createUpstreamStoreError('renameSite', errInfo);
      }
      const [row] = await response.json().catch(() => []);
      if (!row) return null;
      return {
        id: row.id,
        slug: row.slug,
        name: row.name,
        storefrontType: row.storefront_type ?? DEFAULT_STOREFRONT_TYPE,
        template: row.template ?? DEFAULT_TEMPLATE,
        role: row.owner_user_id === userId ? 'owner' :
          row.site_memberships?.find(member => member.user_id === userId)?.role ?? 'collaborator',
        updatedAt: row.updated_at ?? row.created_at,
        ...siteLifecycleFields(row)
      };
    },

    async getSite(siteId, userId, { token } = {}) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/sites?id=eq.${encodeURIComponent(siteId)}&select=id,owner_user_id,slug,name,storefront_type,template,created_at,updated_at,paused_at,archived_at,site_memberships(user_id,role)`,
        {
          method: 'GET',
          headers: authHeaders(token)
        }
      );
      if (!response.ok) {
        return null;
      }
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length === 0) {
        return null;
      }
      const row = rows[0];
      return {
        id: row.id,
        slug: row.slug,
        name: row.name,
        storefrontType: row.storefront_type ?? DEFAULT_STOREFRONT_TYPE,
        template: row.template ?? DEFAULT_TEMPLATE,
        role: row.owner_user_id === userId ? 'owner' :
          row.site_memberships?.find(member => member.user_id === userId)?.role ?? 'collaborator',
        updatedAt: row.updated_at ?? row.created_at,
        ...siteLifecycleFields(row)
      };
    },

    async createSite(
      {
        userId,
        name,
        slug,
        storefrontType = DEFAULT_STOREFRONT_TYPE,
        template = DEFAULT_TEMPLATE,
        catalogType,
        content
      },
      { token } = {}
    ) {
      const siteRes = await fetchImpl(`${baseUrl}/rest/v1/sites`, {
        method: 'POST',
        headers: authHeaders(token, { prefer: 'return=representation' }),
        body: JSON.stringify({
          owner_user_id: userId,
          slug,
          name,
          storefront_type: storefrontType,
          template
        })
      });

      if (siteRes.status === 409) {
        throw new PortalValidationError(
          409,
          'SLUG_TAKEN',
          'Este identificador (slug) já está em uso por outra vitrine.'
        );
      }
      if (!siteRes.ok) {
        const errBody = await siteRes.json().catch(() => ({}));
        if (errBody?.code === '23505') {
          throw new PortalValidationError(
            409,
            'SLUG_TAKEN',
            'Este identificador (slug) já está em uso por outra vitrine.'
          );
        }
        if (errBody?.code === '23514') {
          throw new PortalValidationError(400, 'INVALID_SLUG', 'Identificador (slug) inválido.');
        }
        throw new Error(`Supabase createSite error: ${siteRes.status}`);
      }

      const [siteRow] = await siteRes.json();
      const draftContent =
        content ??
        createInitialDraftContent({
          slug,
          name,
          storefrontType,
          template,
          catalogType
        });

      const draftRes = await fetchImpl(`${baseUrl}/rest/v1/drafts`, {
        method: 'POST',
        headers: authHeaders(token, { prefer: 'return=representation' }),
        body: JSON.stringify({
          site_id: siteRow.id,
          content: draftContent
        })
      });

      if (!draftRes.ok) {
        throw new Error(`Supabase createDraft error: ${draftRes.status}`);
      }
      const [draftRow] = await draftRes.json();
      const updatedAt = siteRow.updated_at ?? siteRow.created_at ?? new Date().toISOString();

      return {
        site: {
          id: siteRow.id,
          slug: siteRow.slug,
          name: siteRow.name,
          storefrontType: siteRow.storefront_type ?? storefrontType,
          template: siteRow.template ?? DEFAULT_TEMPLATE,
          role: 'owner',
          updatedAt
        },
        draft: {
          siteId: draftRow.site_id,
          revision: draftRow.revision,
          updatedAt: draftRow.updated_at ?? updatedAt,
          content: migrateLegacyDraftContent(draftRow.content, siteRow)
        }
      };
    },

    async getDraft(siteId, _userId, { token } = {}) {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/drafts?site_id=eq.${encodeURIComponent(siteId)}&select=site_id,revision,updated_at,content`,
        {
          method: 'GET',
          headers: authHeaders(token)
        }
      );
      if (!response.ok) {
        const errInfo = await readUpstreamErrorDetails(response);
        logUpstreamError('getDraft', errInfo);
        return null;
      }
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length === 0) {
        return null;
      }
      const row = rows[0];
      return {
        siteId: row.site_id,
        revision: row.revision,
        updatedAt: row.updated_at,
        content: migrateLegacyDraftContent(row.content)
      };
    },

    async updateDraft({ siteId, userId, revision, content }, { token } = {}) {
      const current = await this.getDraft(siteId, userId, { token });
      if (!current) {
        return { status: 'not_found' };
      }
      if (current.revision !== revision) {
        return {
          status: 'conflict',
          currentRevision: current.revision
        };
      }
      const migratedContent = migrateLegacyDraftContent(content);
      const updateRes = await fetchImpl(
        `${baseUrl}/rest/v1/drafts?site_id=eq.${encodeURIComponent(siteId)}&revision=eq.${encodeURIComponent(String(revision))}`,
        {
          method: 'PATCH',
          headers: authHeaders(token, { prefer: 'return=representation' }),
          body: JSON.stringify({ content: migratedContent })
        }
      );
      if (!updateRes.ok) {
        const errInfo = await readUpstreamErrorDetails(updateRes);
        logUpstreamError('updateDraft', errInfo);
        return { status: 'not_found' };
      }
      const updatedRows = await updateRes.json();
      if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
        const latest = await this.getDraft(siteId, userId, { token });
        if (!latest || latest.revision === revision) {
          return { status: 'not_found' };
        }
        return {
          status: 'conflict',
          currentRevision: latest.revision
        };
      }
      const row = updatedRows[0];
      return {
        status: 'ok',
        draft: {
          siteId: row.site_id,
          revision: row.revision,
          updatedAt: row.updated_at,
          content: migrateLegacyDraftContent(row.content)
        }
      };
    },

    async savePublication(publication, { token } = {}) {
      if (token && publication?.siteId && baseUrl && supabaseAnonKey && typeof fetchImpl === 'function') {
        const mutablePublicationFields = {
          slug: publication.slug,
          revision: publication.revision,
          status: 'active',
          artifact_hash: publication.hash,
          menu: publication.menu,
          published_at: publication.publishedAt
        };
        let pubRes = await fetchImpl(`${baseUrl}/rest/v1/publications?on_conflict=site_id`, {
          method: 'POST',
          headers: authHeaders(token, {
            prefer: 'resolution=merge-duplicates,return=representation'
          }),
          body: JSON.stringify({
            site_id: publication.siteId,
            ...mutablePublicationFields
          })
        });
        if (pubRes && pubRes.status === 403) {
          const patchRes = await fetchImpl(
            `${baseUrl}/rest/v1/publications?site_id=eq.${encodeURIComponent(publication.siteId)}`,
            {
              method: 'PATCH',
              headers: authHeaders(token, { prefer: 'return=representation' }),
              body: JSON.stringify(mutablePublicationFields)
            }
          );
          if (patchRes && patchRes.ok) {
            const patchedRows = await patchRes.clone().json().catch(() => []);
            if (Array.isArray(patchedRows) && patchedRows.length > 0) {
              pubRes = patchRes;
            } else {
              pubRes = await fetchImpl(`${baseUrl}/rest/v1/publications`, {
                method: 'POST',
                headers: authHeaders(token, { prefer: 'return=representation' }),
                body: JSON.stringify({
                  site_id: publication.siteId,
                  ...mutablePublicationFields
                })
              });
            }
          } else if (patchRes && patchRes.status !== 404) {
            pubRes = patchRes;
          }
        }
        if (pubRes && !pubRes.ok && pubRes.status !== 404) {
          const errInfo = await readUpstreamErrorDetails(pubRes);
          logUpstreamError('savePublication', errInfo);
          throw createUpstreamStoreError('savePublication', errInfo);
        }
      }
      publicationFetchedAtBySlug.set(publication.slug, Date.now());
      return sharedPublicPublications.savePublication(publication);
    },

    async getPublicationBySlug(slug) {
      const nowMs = Date.now();
      const cachedAt = publicationFetchedAtBySlug.get(slug) ?? 0;
      if (
        sharedPublicPublications.publicationsBySlug.has(slug) &&
        nowMs - cachedAt < PUBLICATION_CACHE_TTL_MS
      ) {
        return sharedPublicPublications.publicationsBySlug.get(slug);
      }
      if (slug === 'loja1') {
        return getPilotLoja1Publication();
      }

      if (baseUrl && supabaseAnonKey && typeof fetchImpl === 'function') {
        try {
          const response = await fetchImpl(
            `${baseUrl}/rest/v1/publications?slug=eq.${encodeURIComponent(slug)}&status=eq.active&select=slug,revision,artifact_hash,menu,published_at&limit=1`,
            {
              method: 'GET',
              headers: anonHeaders()
            }
          );
          if (response && response.ok) {
            const rows = await response.json();
            if (Array.isArray(rows) && rows.length > 0) {
              const hydrated = await hydratePublicationRecord(rows[0]);
              if (hydrated) {
                publicationFetchedAtBySlug.set(hydrated.slug, nowMs);
                await sharedPublicPublications.savePublication(hydrated);
                if (
                  typeof rows[0].artifact_hash === 'string' &&
                  rows[0].artifact_hash !== hydrated.hash
                ) {
                  sharedPublicPublications.publicationsByHash.set(
                    `${hydrated.slug}:${rows[0].artifact_hash}`,
                    hydrated
                  );
                }
                return hydrated;
              }
            }
          }
        } catch {
          // Fall back to in-memory or pilot publication on transient fetch errors
        }
      }

      return sharedPublicPublications.getPublicationBySlug(slug);
    },

    async getPublicationByHash(slug, hash) {
      const key = `${slug}:${hash}`;
      if (sharedPublicPublications.publicationsByHash.has(key)) {
        return sharedPublicPublications.publicationsByHash.get(key);
      }
      if (slug === 'loja1') {
        const pilot = await getPilotLoja1Publication();
        if (pilot.hash === hash) {
          return pilot;
        }
      }

      if (baseUrl && supabaseAnonKey && typeof fetchImpl === 'function') {
        try {
          let row = null;
          const releaseRes = await fetchImpl(
            `${baseUrl}/rest/v1/publication_releases?slug=eq.${encodeURIComponent(slug)}&artifact_hash=eq.${encodeURIComponent(hash)}&select=slug,revision,artifact_hash,menu,published_at&limit=1`,
            {
              method: 'GET',
              headers: anonHeaders()
            }
          );
          if (releaseRes && releaseRes.ok) {
            const releaseRows = await releaseRes.json();
            if (Array.isArray(releaseRows) && releaseRows.length > 0) {
              row = releaseRows[0];
            }
          }

          if (!row) {
            const activeRes = await fetchImpl(
              `${baseUrl}/rest/v1/publications?slug=eq.${encodeURIComponent(slug)}&artifact_hash=eq.${encodeURIComponent(hash)}&select=slug,revision,artifact_hash,menu,published_at&limit=1`,
              {
                method: 'GET',
                headers: anonHeaders()
              }
            );
            if (activeRes && activeRes.ok) {
              const activeRows = await activeRes.json();
              if (Array.isArray(activeRows) && activeRows.length > 0) {
                row = activeRows[0];
              }
            }
          }

          if (row) {
            const hydrated = await hydratePublicationRecord(row);
            if (hydrated) {
              sharedPublicPublications.publicationsByHash.set(key, hydrated);
              sharedPublicPublications.publicationsByHash.set(
                `${hydrated.slug}:${hydrated.hash}`,
                hydrated
              );
              return hydrated;
            }
          }
        } catch {
          // Fall back to in-memory or pilot publication
        }
      }

      return sharedPublicPublications.getPublicationByHash(slug, hash);
    },

    async listCityIndex() {
      if (!baseUrl || !supabaseAnonKey || typeof fetchImpl !== 'function') {
        return sharedPublicPublications.listCityIndex();
      }
      const nowMs = Date.now();
      if (cityIndexCache.value && nowMs - cityIndexCache.fetchedAt < CITY_INDEX_CACHE_TTL_MS) {
        return cityIndexCache.value;
      }
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/city_listing_cities?select=city_slug,city,uf,offer_count,donation_count,trade_count,total_count&order=uf.asc,city.asc&limit=${CITY_INDEX_MAX_ROWS}`,
        { method: 'GET', headers: anonHeaders() }
      );
      if (!response?.ok) {
        const errInfo = await readUpstreamErrorDetails(response);
        logUpstreamError('listCityIndex', errInfo);
        throw createUpstreamStoreError('listCityIndex', errInfo);
      }
      const rows = await response.json();
      const cities = sortCities((Array.isArray(rows) ? rows : []).map(cityFromSummaryRow));
      cityIndexCache.value = cities;
      cityIndexCache.fetchedAt = nowMs;
      return cities;
    },

    async listCityListings({ citySlug, priceMode = null, cursor = null, limit = CITY_PAGE_SIZE }) {
      if (!baseUrl || !supabaseAnonKey || typeof fetchImpl !== 'function') {
        return sharedPublicPublications.listCityListings({ citySlug, priceMode, cursor, limit });
      }
      const params = new URLSearchParams({
        select: CITY_LISTING_COLUMNS,
        city_slug: `eq.${citySlug}`,
        order: 'sort_key.desc',
        limit: String(limit + 1)
      });
      if (priceMode) params.set('price_mode', `eq.${priceMode}`);
      if (cursor) params.set('sort_key', `lt.${cursor}`);
      const response = await fetchImpl(`${baseUrl}/rest/v1/city_listings?${params}`, {
        method: 'GET',
        headers: anonHeaders()
      });
      if (!response?.ok) {
        const errInfo = await readUpstreamErrorDetails(response);
        logUpstreamError('listCityListings', errInfo);
        throw createUpstreamStoreError('listCityListings', errInfo);
      }
      const rows = await response.json();
      return finalizeCityListingPage(Array.isArray(rows) ? rows : [], limit);
    },

    async recordSiteMetricBatch(slug, events, { now = new Date() } = {}) {
      if (baseUrl && supabaseAnonKey && typeof fetchImpl === 'function') {
        const rpcRes = await fetchImpl(`${baseUrl}/rest/v1/rpc/record_site_metric_batch`, {
          method: 'POST',
          headers: anonHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            target_slug: slug,
            events
          })
        });
        if (rpcRes && rpcRes.ok) {
          const acceptedCount = await rpcRes.json().catch(() => events.length);
          return {
            accepted:
              typeof acceptedCount === 'number' && Number.isFinite(acceptedCount)
                ? acceptedCount
                : events.length
          };
        }
        if (rpcRes && rpcRes.status !== 404) {
          const errBody = await rpcRes.json().catch(() => ({}));
          const msg = String(errBody?.message ?? '');
          if (rpcRes.status === 404 || errBody?.code === 'P0002' || msg.includes('PUBLICATION_NOT_FOUND')) {
            throw new PortalValidationError(
              404,
              'PUBLICATION_NOT_FOUND',
              'Vitrine publicada não encontrada.'
            );
          }
          if (errBody?.code === '23514' || msg.includes('INVALID_EVENT_ITEM')) {
            throw new PortalValidationError(
              422,
              'INVALID_EVENT_ITEM',
              'Item inexistente na vitrine publicada.'
            );
          }
          if (errBody?.code === '22023' || msg.includes('INVALID_EVENTS_BATCH')) {
            throw new PortalValidationError(
              400,
              'INVALID_EVENTS_BATCH',
              'Lote de eventos inválido.'
            );
          }
        }
      }

      return sharedPublicPublications.recordSiteMetricBatch(slug, events, { now });
    },

    async getItemLikes(slug, visitorHash = null) {
      if (!baseUrl || !supabaseAnonKey || typeof fetchImpl !== 'function') {
        return sharedPublicPublications.getItemLikes(slug, visitorHash);
      }
      let res;
      try {
        res = await fetchImpl(`${baseUrl}/rest/v1/rpc/get_item_likes`, {
          method: 'POST',
          headers: anonHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ target_slug: slug, visitor_key: visitorHash })
        });
      } catch {
        throw likesUnavailableError();
      }
      if (!res || !res.ok) {
        throw await mapItemLikeRpcError('get_item_likes', res);
      }
      const body = await res.json().catch(() => null);
      return {
        counts: body?.counts && typeof body.counts === 'object' && !Array.isArray(body.counts) ? body.counts : {},
        liked: Array.isArray(body?.liked) ? body.liked.filter((id) => typeof id === 'string') : []
      };
    },

    async setItemLike(slug, itemId, visitorHash, liked, { now = new Date() } = {}) {
      if (!baseUrl || !supabaseAnonKey || typeof fetchImpl !== 'function') {
        return sharedPublicPublications.setItemLike(slug, itemId, visitorHash, liked, { now });
      }
      let res;
      try {
        res = await fetchImpl(`${baseUrl}/rest/v1/rpc/set_item_like`, {
          method: 'POST',
          headers: anonHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            target_slug: slug,
            target_item: itemId,
            visitor_key: visitorHash,
            liked
          })
        });
      } catch {
        throw likesUnavailableError();
      }
      if (!res || !res.ok) {
        throw await mapItemLikeRpcError('set_item_like', res);
      }
      const body = await res.json().catch(() => null);
      const count = Number(body?.count);
      return {
        itemId,
        liked: typeof body?.liked === 'boolean' ? body.liked : liked,
        count: Number.isSafeInteger(count) && count >= 0 ? count : 0
      };
    },

    async getSiteItemLikeStats(siteId, _userId, sinceIso, { token } = {}) {
      if (!baseUrl || !supabaseAnonKey || typeof fetchImpl !== 'function') {
        return [];
      }
      try {
        const res = await fetchImpl(`${baseUrl}/rest/v1/rpc/site_item_like_stats`, {
          method: 'POST',
          headers: authHeaders(token),
          body: JSON.stringify({ target_site_id: siteId, since: sinceIso })
        });
        if (res && res.ok) {
          const rows = await res.json();
          return Array.isArray(rows) ? rows : [];
        }
        logUpstreamError('site_item_like_stats', await readUpstreamErrorDetails(res));
      } catch {
        // Insights continue without likes when the stats RPC is unavailable.
      }
      return [];
    },

    async readAuctionBoard(slug) {
      if (!baseUrl || !supabaseAnonKey || typeof fetchImpl !== 'function') {
        return sharedPublicPublications.readAuctionBoard(slug);
      }
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/read_auction_board`, {
        method: 'POST',
        headers: anonHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ target_slug: slug })
      }).catch(() => null);
      if (response?.ok) return response.json();
      throw await mapAuctionRpcError('readAuctionBoard', response);
    },

    async placeAuctionBid(slug, bid, { visitorKey, env = {} } = {}) {
      if (!baseUrl || !supabaseAnonKey || typeof fetchImpl !== 'function') {
        throw new AuctionError('AUCTIONS_UNAVAILABLE');
      }
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/place_auction_bid`, {
        method: 'POST',
        headers: anonHeaders({
          'content-type': 'application/json',
          'x-vitrine-bid-key': String(env.AUCTION_BID_SECRET ?? '')
        }),
        body: JSON.stringify({
          target_slug: slug,
          target_item_id: bid.itemId,
          bidder_name: bid.name,
          bidder_whatsapp: bid.whatsapp,
          amount_cents: bid.amountCents,
          visitor_key: visitorKey
        })
      }).catch(() => null);
      if (response?.ok) return response.json();
      throw await mapAuctionRpcError('placeAuctionBid', response);
    },

    async listSiteAuctions(siteId, userId, { token, now = Date.now() } = {}) {
      const site = await this.getSite(siteId, userId, { token });
      if (!site || !TEAM_ROLES.includes(site.role)) return null;
      const id = encodeURIComponent(siteId);
      const [lotsRes, bidsRes] = await Promise.all([
        fetchImpl(
          `${baseUrl}/rest/v1/auction_lots?site_id=eq.${id}&select=id,item_id,item_name,start_cents,increment_cents,scheduled_ends_at,ends_at,highest_bid_id,highest_cents,bid_count,personal_data_purged_at&order=ends_at.desc&limit=200`,
          { method: 'GET', headers: authHeaders(token) }
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/auction_bids?site_id=eq.${id}&select=id,lot_id,amount_cents,bidder_name,bidder_whatsapp,status,void_reason,voided_at,created_at&order=created_at.desc&limit=2000`,
          { method: 'GET', headers: authHeaders(token) }
        )
      ]);
      if (!lotsRes?.ok || !bidsRes?.ok) {
        const errInfo = await readUpstreamErrorDetails(lotsRes?.ok ? bidsRes : lotsRes);
        logUpstreamError('listSiteAuctions', errInfo);
        throw createUpstreamStoreError('listSiteAuctions', errInfo);
      }
      return teamAuctionViewsFromRows(await lotsRes.json(), await bidsRes.json(), now);
    },

    async voidAuctionBid(siteId, userId, bidId, { token, reason, block = false, now = Date.now() } = {}) {
      const site = await this.getSite(siteId, userId, { token });
      if (!site || !TEAM_ROLES.includes(site.role)) return { status: 'site_not_found' };
      const ownedRes = await fetchImpl(
        `${baseUrl}/rest/v1/auction_bids?id=eq.${encodeURIComponent(bidId)}&site_id=eq.${encodeURIComponent(siteId)}&select=id,lot_id,status&limit=1`,
        { method: 'GET', headers: authHeaders(token) }
      );
      const [owned] = ownedRes?.ok ? await ownedRes.json() : [];
      if (!owned) return { status: 'not_found' };
      if (owned.status === 'void') return { status: 'already_void' };
      const response = await fetchImpl(`${baseUrl}/rest/v1/rpc/void_auction_bid`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ target_bid: bidId, void_reason: reason, block_bidder: Boolean(block) })
      });
      if (!response.ok) {
        const errInfo = await readUpstreamErrorDetails(response);
        const message = String(errInfo.message ?? '');
        if (message.includes('BID_ALREADY_VOID')) return { status: 'already_void' };
        if (message.includes('BID_NOT_FOUND')) return { status: 'not_found' };
        if (message.includes('INVALID_VOID_REASON')) {
          throw new PortalValidationError(422, 'INVALID_VOID_REASON', 'Informe o motivo com 3 a 200 caracteres.');
        }
        logUpstreamError('voidAuctionBid', errInfo);
        throw createUpstreamStoreError('voidAuctionBid', errInfo);
      }
      const auctions = await this.listSiteAuctions(siteId, userId, { token, now });
      return { status: 'ok', auction: auctions?.find((entry) => entry.lotId === owned.lot_id) ?? null };
    },

    async getSiteInsights(
      siteId,
      userId,
      period = '7d',
      { token, referenceDate = new Date() } = {}
    ) {
      const site = await this.getSite(siteId, userId, { token });
      if (!site) {
        return null;
      }
      const validPeriod = validateInsightsPeriod(period);
      const daysCount = validPeriod === '90d' ? 90 : validPeriod === '30d' ? 30 : 7;
      const refIso =
        typeof referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
          ? referenceDate
          : (referenceDate instanceof Date ? referenceDate : new Date(referenceDate))
              .toISOString()
              .slice(0, 10);
      const [ry, rm, rd] = refIso.split('-').map(Number);
      const minDateIso = new Date(Date.UTC(ry, rm - 1, rd - (daysCount * 2)))
        .toISOString()
        .slice(0, 10);

      let rows = [];
      if (baseUrl && supabaseAnonKey && typeof fetchImpl === 'function') {
        const metricsRes = await fetchImpl(
          `${baseUrl}/rest/v1/site_metrics_daily?site_id=eq.${encodeURIComponent(siteId)}&metric_date=gte.${encodeURIComponent(minDateIso)}&select=site_id,metric_date,metric_hour,item_key,metric_name,source,campaign,count_value,estimated_cents&order=metric_date.asc`,
          {
            method: 'GET',
            headers: authHeaders(token)
          }
        );
        if (metricsRes && metricsRes.ok) {
          const data = await metricsRes.json();
          if (Array.isArray(data)) {
            rows = data;
          }
        }
      }

      const pub = await this.getPublicationBySlug(site.slug);
      const draft = !pub ? await this.getDraft(siteId, userId, { token }) : null;
      const catalogSource = pub?.menu ?? draft?.content ?? {};
      const likeRows = await this.getSiteItemLikeStats(
        siteId,
        userId,
        `${resolveInsightsPeriodStart(validPeriod, referenceDate)}T00:00:00.000Z`,
        { token }
      );

      return withOriginInsights(computeStorefrontInsights({
        siteId,
        period: validPeriod,
        rows,
        likeRows,
        catalogSource,
        referenceDate
      }), rows, { period: validPeriod, referenceDate });
    }
  };
}

const sharedPublicPublications = createMemoryStore({ sites: [], drafts: [], memberships: [] });

const DEFAULT_NOT_FOUND_HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Página não encontrada — Vitrine Inspira</title><link rel="stylesheet" href="/styles.css"><link rel="icon" href="/assets/brand/plus.svg"></head><body><main class="wrap section-space"><a class="brand" href="/"><img src="/assets/brand/plus.svg" width="36" height="36" alt="">Vitrine Inspira</a><h1 class="section-space">Essa página<br>não está aqui.</h1><p>O endereço pode ter mudado ou ainda não ter sido publicado.</p><p><a class="text-link" href="/">Voltar ao início →</a></p></main></body></html>
`;

const DEFAULT_PORTAL_HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Painel Administrativo — Vitrine Inspira</title><link rel="stylesheet" href="./portal.css"></head><body><main id="conteudo-portal"></main><script type="module" src="./portal.js"></script></body></html>
`;

const DEFAULT_MARKETING_HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vitrine Inspira — Seu negócio, em vitrine</title><link rel="stylesheet" href="/styles.css"></head><body><main class="wrap"><h1>Vitrine Inspira</h1></main><script type="module" src="/app.js"></script></body></html>
`;

const MARKETING_SUBPAGE_SLUGS = new Set([
  'como-funciona',
  'possibilidades',
  'planos',
  'orcamento',
  'privacidade',
  'termos'
]);

const PORTAL_SHARED_ROOT_ASSETS = new Set([
  '/theme.js',
  '/styles.css',
  '/favicon.ico'
]);

const MARKETING_ONLY_ROOT_ASSETS = new Set([
  '/app.js',
  '/categories.js',
  '/dot-trail.js'
]);

function resolvePublicOrigins(env = {}, deps = {}) {
  const publicSiteOrigin = String(
    env?.PUBLIC_SITE_ORIGIN ?? deps?.publicSiteOrigin ?? PUBLIC_SITE_ORIGIN
  )
    .trim()
    .replace(/\/+$/, '');
  const portalOrigin = String(
    env?.PORTAL_ORIGIN ?? deps?.portalOrigin ?? PORTAL_ORIGIN
  )
    .trim()
    .replace(/\/+$/, '');
  let publicSiteHost = 'vitrine.inspira.dev.br';
  let portalHost = 'painel.inspira.dev.br';
  try {
    publicSiteHost = new URL(publicSiteOrigin).hostname.toLowerCase();
  } catch {
    // keep default
  }
  try {
    portalHost = new URL(portalOrigin).hostname.toLowerCase();
  } catch {
    // keep default
  }
  return { publicSiteOrigin, portalOrigin, publicSiteHost, portalHost };
}

function resolveRequestHostname(request, url) {
  const rawHost = (request.headers.get('host') || '').trim();
  if (rawHost) {
    const cleaned = rawHost.split(',')[0].trim().replace(/:\d+$/, '').toLowerCase();
    if (cleaned) return cleaned;
  }
  return (url.hostname || '').toLowerCase();
}

function redirectResponse(targetUrl, status = 301) {
  return new Response(null, {
    status,
    headers: {
      ...PUBLIC_SECURITY_HEADERS,
      location: targetUrl,
      'cache-control': 'no-store'
    }
  });
}

async function renderPortalAssetResponse(request, assetPathname, method, assetsFetcher) {
  if (assetsFetcher && typeof assetsFetcher.fetch === 'function') {
    const assetUrl = new URL(assetPathname, request.url);
    const assetRes = await assetsFetcher.fetch(
      new Request(assetUrl, {
        method: method === 'HEAD' ? 'HEAD' : 'GET',
        headers: request.headers
      })
    );
    if (assetRes && assetRes.status !== 404) {
      const headers = new Headers(assetRes.headers);
      headers.set('content-security-policy', PORTAL_CSP_HEADER);
      if (assetPathname.endsWith('.webmanifest')) {
        headers.set('content-type', WEB_APP_MANIFEST_CONTENT_TYPE);
      }
      for (const [k, v] of Object.entries(PUBLIC_SECURITY_HEADERS)) {
        if (k !== 'content-security-policy' && !headers.has(k)) {
          headers.set(k, v);
        }
      }
      return new Response(method === 'HEAD' ? null : assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers
      });
    }
    if (assetPathname !== '/portal/index.html') {
      return renderNotFoundPageResponse(request, method, assetsFetcher);
    }
  }
  if (assetPathname === '/portal/index.html') {
    return new Response(method === 'HEAD' ? null : DEFAULT_PORTAL_HTML, {
      status: 200,
      headers: {
        ...PUBLIC_SECURITY_HEADERS,
        'content-security-policy': PORTAL_CSP_HEADER,
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'public, max-age=0, must-revalidate'
      }
    });
  }
  return renderNotFoundPageResponse(request, method, assetsFetcher);
}

async function renderNotFoundPageResponse(request, method, assetsFetcher) {
  let html = DEFAULT_NOT_FOUND_HTML;
  if (assetsFetcher && typeof assetsFetcher.fetch === 'function') {
    try {
      const notFoundUrl = new URL('/404.html', request.url);
      const assetRes = await assetsFetcher.fetch(new Request(notFoundUrl, { method: 'GET' }));
      if (assetRes && (assetRes.ok || assetRes.status === 404)) {
        const text = await assetRes.text();
        if (text && text.includes('Essa página')) {
          html = text;
        }
      }
    } catch {
      // Fallback to built-in 404 HTML
    }
  }
  return new Response(method === 'HEAD' ? null : html, {
    status: 404,
    headers: {
      ...PUBLIC_SECURITY_HEADERS,
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store'
    }
  });
}

const RESERVED_PUBLIC_PATHS = new Set([
  ...RESERVED_SLUGS,
  'vitrine',
  '404',
  '404.html',
  'index.html',
  'styles.css',
  'app.js',
  'theme.js',
  'dot-trail.js',
  'favicon.ico',
  'manifest.webmanifest'
]);

const CITY_INDEX_PATHS = new Set(['/por-cidade', '/por-cidade/', '/data/por-cidade/index.json']);
const CITY_PAGE_PATTERN = /^\/por-cidade\/([a-z0-9-]+)\/?$/;
const CITY_JSON_PATTERN = /^\/data\/por-cidade\/([a-z0-9-]+)\.json$/;
const CITY_EDGE_REFRESH_MS = 300_000;

function matchCityRoute(pathname) {
  if (CITY_INDEX_PATHS.has(pathname)) {
    return { kind: 'index', json: pathname.endsWith('.json') };
  }
  const page = pathname.match(CITY_PAGE_PATTERN);
  if (page) return { kind: 'city', json: false, citySlug: page[1] };
  const data = pathname.match(CITY_JSON_PATTERN);
  if (data && data[1] !== 'index') return { kind: 'city', json: true, citySlug: data[1] };
  return null;
}

function cityResponse(status, body, { json = false, hasImages = false, cacheable = true } = {}) {
  return new Response(body, {
    status,
    headers: {
      ...PUBLIC_SECURITY_HEADERS,
      'content-security-policy': hasImages ? STOREFRONT_STORAGE_CSP_HEADER : STRICT_CSP_HEADER,
      'content-type': json ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8',
      'cache-control': cacheable ? STOREFRONT_CACHE_CONTROL : 'no-store'
    }
  });
}

async function renderCityRoute(route, query, store) {
  const listCityIndex = store.listCityIndex
    ? (...args) => store.listCityIndex(...args)
    : (...args) => sharedPublicPublications.listCityIndex(...args);
  const listCityListings = store.listCityListings
    ? (...args) => store.listCityListings(...args)
    : (...args) => sharedPublicPublications.listCityListings(...args);
  try {
    const cities = await listCityIndex();
    if (route.kind === 'index') {
      return route.json
        ? cityResponse(200, JSON.stringify({ schemaVersion: 1, cities }), { json: true })
        : cityResponse(200, renderCityIndexHtml({ cities }));
    }
    const city = isValidCitySlug(route.citySlug)
      ? cities.find((entry) => entry.citySlug === route.citySlug)
      : null;
    if (!city) {
      return route.json
        ? cityResponse(404, JSON.stringify({ error: { code: 'CITY_NOT_FOUND', message: 'Cidade sem itens listados.' } }), { json: true, cacheable: false })
        : cityResponse(404, renderCityNotFoundHtml(), { cacheable: false });
    }
    const page = await listCityListings({
      citySlug: city.citySlug,
      priceMode: query.priceMode,
      cursor: query.cursor,
      limit: CITY_PAGE_SIZE
    });
    const listings = page.rows.map(toPublicListing);
    const hasImages = listings.some((listing) => listing.item.imageUrl);
    if (route.json) {
      return cityResponse(200, JSON.stringify({
        schemaVersion: 1,
        city,
        mode: query.modeKey,
        items: listings,
        nextCursor: page.nextCursor
      }), { json: true });
    }
    return cityResponse(200, renderCityPageHtml({
      city,
      listings,
      modeKey: query.modeKey,
      cursor: query.cursor,
      nextCursor: page.nextCursor
    }), { hasImages });
  } catch (error) {
    if (!error?.upstream) console.error(JSON.stringify({ event: 'city_page_error', message: sanitizeDiagnosticText(String(error?.message ?? '')) }));
    return route.json
      ? cityResponse(503, JSON.stringify({ error: { code: 'CITY_PAGE_UNAVAILABLE', message: 'Página por cidade indisponível.' } }), { json: true, cacheable: false })
      : cityResponse(503, renderCityUnavailableHtml(), { cacheable: false });
  }
}

async function handleCityRequest(request, url, method, store, context) {
  const route = matchCityRoute(url.pathname);
  if (!route) return null;
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { ...PUBLIC_SECURITY_HEADERS, allow: 'GET, HEAD' } });
  }
  const query = route.kind === 'city' ? parseCityListingQuery(url.searchParams) : { modeKey: 'todos', priceMode: null, cursor: null };
  const normalizedSearch = new URLSearchParams();
  if (query.priceMode) normalizedSearch.set('modo', query.modeKey);
  if (query.cursor) normalizedSearch.set('depois', query.cursor);
  const cacheKey = new Request(`${url.origin}${url.pathname}${normalizedSearch.size ? `?${normalizedSearch}` : ''}`);
  const cache = globalThis.caches?.default;
  const refresh = async () => {
    const response = await renderCityRoute(route, query, store);
    if (response.status === 200 && cache) {
      const headers = new Headers(response.headers);
      headers.set('x-vitrine-cached-at', String(Date.now()));
      await cache.put(cacheKey, new Response(response.clone().body, { status: 200, headers })).catch(() => {});
    }
    return response;
  };
  const cached = await cache?.match(cacheKey).catch(() => null);
  if (cached && Date.now() - Number(cached.headers.get('x-vitrine-cached-at')) > CITY_EDGE_REFRESH_MS && context?.waitUntil) {
    context.waitUntil(refresh().catch(() => {}));
  }
  const response = cached ?? await refresh();
  if (method === 'HEAD') return new Response(null, { status: response.status, headers: response.headers });
  return response;
}

async function handlePublicStorefrontOrMenuRequest(request, pathname, method, store, assetsFetcher, renderOptions = {}) {
  if (method !== 'GET' && method !== 'HEAD') {
    return null;
  }

  // 1. Immutable hashed menu release: /data/vitrines/<slug>/releases/<hash>.json
  const releaseMatch = pathname.match(/^\/data\/vitrines\/([a-z0-9]+(?:-[a-z0-9]+)*)\/releases\/([a-f0-9]{64})\.json$/);
  if (releaseMatch) {
    const [, slug, hash] = releaseMatch;
    const pausedResponse = await respondIfShowcasePaused(store, slug, method, { json: true });
    if (pausedResponse) return pausedResponse;
    const pub =
      (await store.getPublicationByHash?.(slug, hash)) ??
      (await sharedPublicPublications.getPublicationByHash(slug, hash));
    if (pub) {
      return new Response(method === 'HEAD' ? null : JSON.stringify(pub.menu), {
        status: 200,
        headers: {
          ...PUBLIC_SECURITY_HEADERS,
          'content-type': 'application/json; charset=utf-8',
          'cache-control': IMMUTABLE_CACHE_CONTROL,
          etag: `"${pub.hash}"`
        }
      });
    }
    if (assetsFetcher && typeof assetsFetcher.fetch === 'function') {
      const assetRes = await assetsFetcher.fetch(request);
      if (assetRes.ok) {
        const headers = new Headers(assetRes.headers);
        for (const [k, v] of Object.entries(PUBLIC_SECURITY_HEADERS)) headers.set(k, v);
        headers.set('content-type', 'application/json; charset=utf-8');
        headers.set('cache-control', IMMUTABLE_CACHE_CONTROL);
        return new Response(method === 'HEAD' ? null : assetRes.body, {
          status: assetRes.status,
          headers
        });
      }
    }
    return errorResponse(404, 'PUBLICATION_NOT_FOUND', 'Versão publicada não encontrada.', {});
  }

  // 2. Active public menu artifact: /data/vitrines/<slug>/menu.json
  const menuMatch = pathname.match(/^\/data\/vitrines\/([a-z0-9]+(?:-[a-z0-9]+)*)\/menu\.json$/);
  if (menuMatch) {
    const slug = menuMatch[1];
    const pausedResponse = await respondIfShowcasePaused(store, slug, method, { json: true });
    if (pausedResponse) return pausedResponse;
    const pub =
      (await store.getPublicationBySlug?.(slug)) ??
      (await sharedPublicPublications.getPublicationBySlug(slug));
    if (pub) {
      return new Response(method === 'HEAD' ? null : JSON.stringify(pub.menu), {
        status: 200,
        headers: {
          ...PUBLIC_SECURITY_HEADERS,
          'content-type': 'application/json; charset=utf-8',
          'cache-control': STOREFRONT_CACHE_CONTROL,
          etag: `"${pub.hash}"`
        }
      });
    }
    if (assetsFetcher && typeof assetsFetcher.fetch === 'function') {
      const assetRes = await assetsFetcher.fetch(request);
      if (assetRes.ok) {
        const headers = new Headers(assetRes.headers);
        for (const [k, v] of Object.entries(PUBLIC_SECURITY_HEADERS)) headers.set(k, v);
        headers.set('content-type', 'application/json; charset=utf-8');
        headers.set('cache-control', STOREFRONT_CACHE_CONTROL);
        return new Response(method === 'HEAD' ? null : assetRes.body, {
          status: assetRes.status,
          headers
        });
      }
    }
    return errorResponse(404, 'PUBLICATION_NOT_FOUND', 'Cardápio público não encontrado.');
  }

  // 2.5 Storefront web app manifest: /<slug>/manifest.webmanifest
  const manifestMatch = pathname.match(/^\/([a-z0-9]+(?:-[a-z0-9]+)*)\/manifest\.webmanifest$/);
  if (manifestMatch) {
    const slug = manifestMatch[1];
    if (RESERVED_PUBLIC_PATHS.has(slug) || !isValidSlug(slug)) {
      return null;
    }
    const pausedResponse = await respondIfShowcasePaused(store, slug, method, { json: true });
    if (pausedResponse) return pausedResponse;
    const pub =
      (await store.getPublicationBySlug?.(slug)) ??
      (await sharedPublicPublications.getPublicationBySlug(slug));
    if (pub) {
      return new Response(method === 'HEAD' ? null : serializeWebManifest(buildStorefrontWebManifest(pub.menu, { basePath: renderOptions.basePath })), {
        status: 200,
        headers: {
          ...PUBLIC_SECURITY_HEADERS,
          'content-type': WEB_APP_MANIFEST_CONTENT_TYPE,
          'cache-control': STOREFRONT_CACHE_CONTROL
        }
      });
    }
    if (assetsFetcher && typeof assetsFetcher.fetch === 'function') {
      const menuProbeUrl = new URL(`/data/vitrines/${slug}/menu.json`, request.url);
      const menuProbe = await assetsFetcher.fetch(new Request(menuProbeUrl));
      if (menuProbe.ok) {
        const menuData = await menuProbe.json();
        return new Response(method === 'HEAD' ? null : serializeWebManifest(buildStorefrontWebManifest(menuData, { basePath: renderOptions.basePath })), {
          status: 200,
          headers: {
            ...PUBLIC_SECURITY_HEADERS,
            'content-type': WEB_APP_MANIFEST_CONTENT_TYPE,
            'cache-control': STOREFRONT_CACHE_CONTROL
          }
        });
      }
    }
    return errorResponse(404, 'PUBLICATION_NOT_FOUND', 'Manifesto público não encontrado.');
  }

  // 3. Public storefront page: /<slug> or /<slug>/ or /<slug>/index.html
  const storefrontMatch = pathname.match(/^\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/|\/index\.html)?$/);
  if (storefrontMatch) {
    const slug = storefrontMatch[1];
    if (RESERVED_PUBLIC_PATHS.has(slug) || !isValidSlug(slug)) {
      return null;
    }
    const pausedResponse = await respondIfShowcasePaused(store, slug, method);
    if (pausedResponse) return pausedResponse;

    const pub =
      (await store.getPublicationBySlug?.(slug)) ??
      (await sharedPublicPublications.getPublicationBySlug(slug));
    if (pub) {
      const html = renderStorefrontHtml(pub.menu, undefined, renderOptions);
      const hasExternalStorageImages = Boolean(
        pub.menu?.categories?.some(category => category.imageUrl) ||
        (Array.isArray(pub.menu?.items) &&
          pub.menu.items.some((item) => typeof item?.imageUrl === 'string' && item.imageUrl.trim())) ||
          pub.menu?.structure?.pages?.some((page) => page.sections?.some((section) =>
            (section.moduleCode === 'hero' && /^https:/.test(section.config?.imageUrl ?? '')) ||
            (section.moduleCode === 'testimonials' &&
              section.config?.items?.some((item) => /^https:/.test(item?.photoUrl ?? '')))))
      );
      return new Response(method === 'HEAD' ? null : html, {
        status: 200,
        headers: {
          ...PUBLIC_SECURITY_HEADERS,
          'permissions-policy': STOREFRONT_PERMISSIONS_POLICY,
          'content-security-policy': (hasExternalStorageImages ? STOREFRONT_STORAGE_CSP_HEADER : STRICT_CSP_HEADER) +
            (pub.menu.structure ? WIDGET_FRAME_CSP : ''),
          'content-type': 'text/html; charset=utf-8',
          'cache-control': STOREFRONT_CACHE_CONTROL,
          etag: `"${pub.hash}"`
        }
      });
    }

    if (assetsFetcher && typeof assetsFetcher.fetch === 'function') {
      const menuProbeUrl = new URL(`/data/vitrines/${slug}/menu.json`, request.url);
      const menuProbe = await assetsFetcher.fetch(new Request(menuProbeUrl));
      if (menuProbe.ok) {
        const menuData = await menuProbe.json();
        const html = renderStorefrontHtml(menuData, undefined, renderOptions);
        return new Response(method === 'HEAD' ? null : html, {
          status: 200,
          headers: {
            ...PUBLIC_SECURITY_HEADERS,
            'permissions-policy': STOREFRONT_PERMISSIONS_POLICY,
            'content-type': 'text/html; charset=utf-8',
            'cache-control': STOREFRONT_CACHE_CONTROL
          }
        });
      }
    }

    return renderNotFoundPageResponse(request, method, assetsFetcher);
  }

  // 4. Página do item: /<slug>/item/<item>, só a partir do snapshot publicado (ADR 0008).
  const itemRoute = matchItemPagePath(pathname);
  if (itemRoute && !RESERVED_PUBLIC_PATHS.has(itemRoute.slug)) {
    const pausedResponse = await respondIfShowcasePaused(store, itemRoute.slug, method);
    if (pausedResponse) return pausedResponse;
    const pub =
      (await store.getPublicationBySlug?.(itemRoute.slug)) ??
      (await sharedPublicPublications.getPublicationBySlug(itemRoute.slug));
    const html = pub
      ? renderStorefrontItemHtml(pub.menu, itemRoute.itemSlug, { ...renderOptions, bySlugOnly: true })
      : null;
    if (!html) return renderNotFoundPageResponse(request, method, assetsFetcher);
    return new Response(method === 'HEAD' ? null : html, {
      status: 200,
      headers: {
        ...PUBLIC_SECURITY_HEADERS,
        'content-security-policy': (itemPageUsesStorageImages(pub.menu, itemRoute.itemSlug)
          ? STOREFRONT_STORAGE_CSP_HEADER : STRICT_CSP_HEADER) + (pub.menu.structure ? WIDGET_FRAME_CSP : ''),
        'content-type': 'text/html; charset=utf-8',
        'cache-control': STOREFRONT_CACHE_CONTROL,
        etag: `"${pub.hash}"`
      }
    });
  }

  return null;
}

function normalizeStore(providedStore) {
  if (!providedStore) {
    return createMemoryStore();
  }
  if (
    typeof providedStore.listSites === 'function' &&
    typeof providedStore.createSite === 'function' &&
    typeof providedStore.getDraft === 'function' &&
    typeof providedStore.updateDraft === 'function'
  ) {
    return providedStore;
  }
  return createMemoryStore(providedStore);
}

async function parseJsonRequest(request) {
  let rawText;
  try {
    rawText = await request.text();
  } catch {
    throw new PortalValidationError(400, 'INVALID_JSON', 'Não foi possível ler o corpo da requisição.');
  }
  if (!rawText || !rawText.trim()) {
    throw new PortalValidationError(400, 'INVALID_JSON', 'O corpo da requisição JSON está vazio.');
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new PortalValidationError(400, 'INVALID_JSON', 'O corpo da requisição não contém JSON válido.');
  }
  return { rawText, parsed };
}

function validateMutationOriginAndJson(
  request,
  url,
  { requireOrigin = false, requireJson = true } = {}
) {
  const requestOrigin = (request.headers.get('origin') || '').trim();
  if (requireOrigin) {
    if (!requestOrigin || requestOrigin !== url.origin) {
      return errorResponse(
        403,
        'FORBIDDEN_ORIGIN',
        'Origem da requisição inválida para esta operação.'
      );
    }
  } else if (requestOrigin && requestOrigin !== url.origin) {
    return errorResponse(
      403,
      'FORBIDDEN_ORIGIN',
      'Origem da requisição inválida para esta operação.'
    );
  }

  if (requireJson) {
    const contentType = (request.headers.get('content-type') || '').trim();
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return errorResponse(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'O cabeçalho Content-Type deve ser application/json.'
      );
    }
  }
  return null;
}

async function loadStructureDefaults(store, site, draft, options, code = draft.content.structure?.templateCode) {
  if (code != null && (typeof code !== 'string' || !TEMPLATE_CODE_PATTERN.test(code))) {
    throw new PortalValidationError(422, 'INVALID_TEMPLATE', 'Identificador de modelo inválido.');
  }
  const defaults = await store.getStructureDefaults?.(code ?? site.template, options);
  if (code != null && (!defaults?.catalogType || defaults.catalogType !== draft.content.catalogType)) {
    throw new PortalValidationError(422, 'INCOMPATIBLE_TEMPLATE', 'Escolha um modelo ativo compatível com este catálogo.');
  }
  return defaults;
}

async function resolveDraftForPublication(store, site, draft, options) {
  if (!draft.content.structure) return draft.content;
  const defaults = await loadStructureDefaults(store, site, draft, options);
  const resolved = resolveShowcaseManifest(draft.content.structure, defaults?.template, {}, defaults?.modules);
  await assertApprovedWidgets(store, site.id, resolved.pages, options);
  return {
    ...draft.content,
    structure: { themeOverrides: resolved.theme, navigationMenus: resolved.navigation, pages: resolved.pages }
  };
}

async function assertApprovedWidgets(store, siteId, pages, options) {
  const widgets = (Array.isArray(pages) ? pages : []).flatMap(page => Array.isArray(page?.sections) ? page.sections : [])
    .filter(section => section?.moduleCode === 'custom_sandbox' && section.active !== false);
  if (!widgets.length) return;
  const approved = await store.listWidgets?.(siteId, options) ?? [];
  if (widgets.some(({ config }) => !approved.some(widget =>
    widget.id === config?.widgetId && widget.hash === config?.bundleHash
  ))) throw new PortalValidationError(422, 'UNAPPROVED_WIDGET', 'Há um componente sem aprovação para esta vitrine.');
}

async function handleSandboxPage(request, url, store) {
  const headers = {
    'content-security-policy': SANDBOX_CSP,
    'content-type': 'text/html; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()'
  };
  const match = url.pathname.match(/^\/embed\/([a-f0-9-]+)$/);
  const hash = url.searchParams.get('v');
  if (!match || !UUID_PATTERN.test(match[1]) || !/^[a-f0-9]{64}$/.test(hash ?? '') ||
      !['GET', 'HEAD'].includes(request.method) || !store.readSandboxBundle) {
    return new Response(null, { status: 404, headers });
  }
  try {
    const bundle = await store.readSandboxBundle(match[1], hash);
    if (typeof bundle !== 'string' || await computeSha256Hex(bundle) !== hash) {
      return new Response(null, { status: 404, headers });
    }
    return new Response(request.method === 'HEAD' ? null : bundle, { headers });
  } catch {
    return new Response(null, { status: 502, headers });
  }
}

function domainPresentation(row) {
  return {
    id: row.id, hostname: row.hostname, isApex: row.is_apex, status: row.status, sslStatus: row.ssl_status,
    txtName: row.verification_txt_name, txtValue: row.verification_txt_value, cnameTarget: row.cname_target
  };
}

function isExternalHostname(hostname) {
  return hostname.includes('.') && !hostname.endsWith('.inspira.dev.br') &&
    !hostname.endsWith('.workers.dev') && !hostname.endsWith('.pages.dev') &&
    hostname !== 'inspira.dev.br' && hostname !== '127.0.0.1';
}

const PUBLIC_AUCTION_PATH = /^\/api\/public\/auctions\/([a-z0-9-]{1,63})(\/bids)?\/?$/;
const MAX_AUCTION_BID_BYTES = 2048;
const utf8AuctionEncoder = new TextEncoder();

function resolveNowMs(deps = {}) {
  const raw = typeof deps.nowMs === 'function' ? deps.nowMs() : deps.nowMs;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : Date.now();
}

export async function deriveAuctionVisitorKey(secret, clientAddress) {
  const key = await crypto.subtle.importKey(
    'raw',
    utf8AuctionEncoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, utf8AuctionEncoder.encode(`visitor:${clientAddress}`));
  return [...new Uint8Array(signature)]
    .slice(0, 16)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function handlePublicAuctionRequest(request, url, env, store, deps, slug, isBidRoute) {
  const method = (request.method || 'GET').toUpperCase();
  if (!isValidSlug(slug)) {
    return errorResponse(404, 'PUBLICATION_NOT_FOUND', 'Vitrine publicada não encontrada.');
  }
  if (typeof store.readAuctionBoard !== 'function' || typeof store.placeAuctionBid !== 'function') {
    return errorResponse(503, 'AUCTIONS_UNAVAILABLE', 'Leilões indisponíveis no momento. Tente mais tarde.');
  }
  const now = resolveNowMs(deps);
  try {
    if (!isBidRoute) {
      if (method !== 'GET') {
        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para o quadro de leilões.');
      }
      return jsonResponse(200, await store.readAuctionBoard(slug, { now, env }));
    }
    if (method !== 'POST') {
      return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para lances.');
    }
    const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: true });
    if (guardError) return guardError;

    const declaredLength = Number(request.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AUCTION_BID_BYTES) {
      throw new AuctionError('INVALID_BID');
    }
    const rawText = await request.text().catch(() => '');
    if (!rawText || utf8AuctionEncoder.encode(rawText).byteLength > MAX_AUCTION_BID_BYTES) {
      throw new AuctionError('INVALID_BID');
    }
    if (isBotUserAgent(request.headers.get('user-agent') || '')) {
      return jsonResponse(202, { accepted: false });
    }
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new AuctionError('INVALID_BID');
    }
    if (typeof parsed?.website === 'string' && parsed.website.trim()) {
      return jsonResponse(202, { accepted: false });
    }

    const secret = typeof env?.AUCTION_BID_SECRET === 'string' ? env.AUCTION_BID_SECRET.trim() : '';
    if (secret.length < 16) throw new AuctionError('AUCTIONS_UNAVAILABLE');

    const bid = validateBidPayload(parsed);
    const clientAddress = (request.headers.get('cf-connecting-ip') || 'sem-endereco').trim();
    const visitorKey = await deriveAuctionVisitorKey(secret, clientAddress);
    const result = await store.placeAuctionBid(slug, bid, { visitorKey, now, env });
    return jsonResponse(201, result);
  } catch (error) {
    if (error instanceof AuctionError) {
      const extra = Number.isSafeInteger(error.details?.requiredCents)
        ? { requiredCents: error.details.requiredCents }
        : {};
      return errorResponse(error.status, error.code, error.message, extra);
    }
    throw error;
  }
}

function loadPublicPublication(store) {
  return async (slug) =>
    (await store.getPublicationBySlug?.(slug)) ?? (await sharedPublicPublications.getPublicationBySlug(slug));
}

async function handleCustomHostname(request, url, store, assets, context, env = {}, deps = {}) {
  const auctionMatch = url.pathname.match(PUBLIC_AUCTION_PATH);
  if (auctionMatch && typeof store.resolveDomain === 'function') {
    const domainSlug = await store.resolveDomain(url.hostname);
    if (!isValidSlug(domainSlug) || domainSlug !== auctionMatch[1]) return new Response(null, { status: 404 });
    return handlePublicAuctionRequest(request, url, env, store, deps, domainSlug, Boolean(auctionMatch[2]));
  }
  if (url.pathname === '/vitrine.json') {
    const route = await resolveShowcaseRoute(store, url.hostname);
    if (!isValidSlug(route?.slug)) return new Response(null, { status: 404 });
    if (!route.canonical) return vitrineJsonGone();
    return handleVitrineJsonRequest(request, {
      slug: route.slug, store, env, loadPublication: loadPublicPublication(store),
      cacheUrl: `${url.origin}/${route.slug}/vitrine.json`
    });
  }
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
  const route = await resolveShowcaseRoute(store, url.hostname);
  const slug = route?.slug;
  if (!isValidSlug(slug)) return new Response(null, { status: 404 });
  const path = customDomainPath(slug, url.pathname);
  const publicPaths = customDomainPublicPaths(slug, path);
  if (!publicPaths.has(path)) return new Response(null, { status: 404 });
  if (!route.canonical) return nonCanonicalDomainResponse(resolvePublicOrigins(env, deps).publicSiteOrigin, path);
  const cache = globalThis.caches?.default;
  const key = new Request(url.origin + path);
  const cached = await cache?.match(key);
  const refresh = async () => {
    const response = await handlePublicStorefrontOrMenuRequest(
      request, path, 'GET', store, assets,
      { basePath: '', canonicalUrl: canonicalUrlFor({ slug, domains: [{ hostname: url.hostname, status: 'active', ssl_status: 'active' }] }) }
    );
    if (response?.ok && cache) {
      const headers = new Headers(response.headers);
      headers.set('cache-control', STOREFRONT_CACHE_CONTROL);
      headers.set('x-vitrine-cached-at', String(Date.now()));
      await cache.put(key, new Response(response.clone().body, { headers }));
    } else if (cache) {
      await cache.delete(key).catch(() => false);
    }
    return response ?? new Response(null, { status: 404 });
  };
  if (cached && Date.now() - Number(cached.headers.get('x-vitrine-cached-at')) > 300_000 && context?.waitUntil) {
    context.waitUntil(refresh().catch(() => {}));
  }
  const response = cached ?? await refresh();
  if (request.method === 'HEAD') return new Response(null, { status: response.status, headers: response.headers });
  return response;
}

function createAssetStorage(env, deps, token, provider) {
  if (provider === 'r2') {
    return env.R2_BUCKET && env.R2_PUBLIC_BASE_URL
      ? new R2StorageProvider({ binding: env.R2_BUCKET, publicBaseUrl: env.R2_PUBLIC_BASE_URL })
      : null;
  }
  return new SupabaseStorageProvider({
    baseUrl: String(env.SUPABASE_URL ?? deps.supabaseUrl ?? SUPABASE_PUBLIC_PROJECT_URL).replace(/\/+$/, ''),
    bucket: CATALOG_IMAGES_BUCKET,
    anonKey: env.SUPABASE_ANON_KEY ?? deps.supabaseAnonKey ?? '',
    token,
    fetchImpl: deps.fetch
  });
}

export function createApiHandler(deps = {}) {
  const defaultStore = normalizeStore(deps.store);

  function resolveStore(env) {
    if (deps.store) {
      return defaultStore;
    }
    if (env?.SUPABASE_URL && env?.SUPABASE_ANON_KEY) {
      return createSupabaseRestStore({
        supabaseUrl: env.SUPABASE_URL,
        supabaseAnonKey: env.SUPABASE_ANON_KEY,
        fetch: deps.fetch
      });
    }
    return defaultStore;
  }

  const handler = async function apiHandler(request, env = {}, _ctx = {}) {
    const url = new URL(request.url, 'http://localhost');
    const pathname = url.pathname;
    const method = (request.method || 'GET').toUpperCase();
    const store = resolveStore(env);
    const assetsFetcher = env?.ASSETS ?? deps?.assets;

    if (url.hostname === SANDBOX_HOST) return handleSandboxPage(request, url, store);

    if (pathname.startsWith('/api/geo/')) {
      return handleGeoRequest(request, url, { fetchImpl: deps.geoFetch ?? globalThis.fetch, cache: deps.geoCache ?? globalThis.caches?.default });
    }

    const isItemLikesRoute = pathname === '/api/likes' || pathname === '/api/likes/';
    const isLeadsRoute = LEADS_PATH.test(pathname);
    if (env.CF_SAAS_CNAME_TARGET && isExternalHostname(url.hostname) && !isItemLikesRoute && !isLeadsRoute) {
      try {
        return await handleCustomHostname(request, url, store, assetsFetcher, _ctx, env, deps);
      } catch {
        return new Response(null, { status: 503 });
      }
    }

    if (DELETION_STATUS_PATHS.includes(pathname)) {
      return handleDeletionStatusPage({
        url, method, store, env,
        headers: { ...PUBLIC_SECURITY_HEADERS, 'content-security-policy': COMPLIANCE_CSP_HEADER }
      });
    }

    const previewMatch = pathname.match(/^\/__preview\/([^/]+)\/?$/);
    if (previewMatch) {
      const headers = {
        ...PUBLIC_SECURITY_HEADERS,
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex, nofollow',
        'referrer-policy': 'no-referrer',
        'content-security-policy': STOREFRONT_STORAGE_CSP_HEADER + WIDGET_FRAME_CSP,
        'content-type': 'text/html; charset=utf-8'
      };
      if (method !== 'GET') return new Response(null, { status: 405, headers });
      try {
        const siteId = previewMatch[1];
        const secret = env.PREVIEW_HMAC_SECRET;
        const user = await resolveSessionUser(request, env, deps);
        const revision = secret && user && await verifyPreviewToken(secret, url.searchParams.get('token'), siteId, user.id);
        if (!revision) return new Response(null, { status: 404, headers });
        const options = { token: user.token, env };
        const site = await store.getSite(siteId, user.id, options);
        const draft = site && await store.getDraft(siteId, user.id, options);
        if (draft?.revision !== revision) return new Response(null, { status: 404, headers });
        const content = await resolveDraftForPublication(store, site, draft, options);
        const entitlements = await loadSiteEntitlements(store, siteId, options);
        const { menu } = await compilePublicStorefront(content, site, {
          revision,
          ...(await quoteLeadPublicationOptions(store, siteId, { ...options, entitlements })),
          ...draftLimits(entitlements),
          ...publicationSeoOptions({ slug: site.slug, entitlements }),
          ...publicationFooterOptions({ entitlements })
        });
        return new Response(renderStorefrontHtml(menu, undefined, { interactive: false }), { headers });
      } catch (error) {
        const status = error instanceof PortalValidationError ? 422 : 500;
        return new Response(null, { status, headers });
      }
    }

    if (pathname !== '/api' && !pathname.startsWith('/api/')) {
      const { publicSiteOrigin, portalOrigin, publicSiteHost, portalHost } =
        resolvePublicOrigins(env, deps);
      const hostname = resolveRequestHostname(request, url);
      const isPortalHost = hostname === portalHost;
      const isPublicSiteHost = hostname === publicSiteHost;
      const isWorkersDevHost = hostname.endsWith('.workers.dev');

      const invitationPageMatch = pathname.match(INVITATION_PAGE_PATH);
      if (invitationPageMatch && isPublicSiteHost) {
        return new Response(null, {
          status: 302,
          headers: {
            ...PUBLIC_SECURITY_HEADERS,
            'cache-control': 'private, no-store',
            'x-robots-tag': 'noindex, nofollow',
            'referrer-policy': 'no-referrer',
            location: `${portalOrigin}${pathname}`
          }
        });
      }
      if (invitationPageMatch) {
        return handleInvitationPage({
          request, method, token: invitationPageMatch[1], store, env,
          portalBase: isPortalHost ? '/' : '/portal/',
          rateLimiter: deps.invitationRateLimiter
        });
      }

      if (isWorkersDevHost) {
        if (pathname === '/portal' || pathname.startsWith('/portal/')) {
          return redirectResponse(`${portalOrigin}/${url.search}`, 301);
        }
        if (
          pathname === '/vitrine' ||
          pathname === '/vitrine/' ||
          pathname === '/vitrine/index.html'
        ) {
          return redirectResponse(`${publicSiteOrigin}/${url.search}`, 301);
        }
        return redirectResponse(`${publicSiteOrigin}${pathname}${url.search}`, 301);
      }

      if (isPortalHost) {
        if (pathname === '/' || pathname === '/index.html') {
          return renderPortalAssetResponse(request, '/portal/index.html', method, assetsFetcher);
        }
        if (
          pathname === '/portal' ||
          pathname === '/portal/' ||
          pathname === '/portal/index.html'
        ) {
          return redirectResponse(`${portalOrigin}/${url.search}`, 301);
        }
        if (PORTAL_SHARED_ROOT_ASSETS.has(pathname) || pathname.startsWith('/assets/')) {
          if (assetsFetcher && typeof assetsFetcher.fetch === 'function') {
            const assetRes = await assetsFetcher.fetch(request);
            if (assetRes.status !== 404) {
              const headers = new Headers(assetRes.headers);
              if (!headers.has('content-security-policy')) {
                headers.set('content-security-policy', STRICT_CSP_HEADER);
              }
              for (const [k, v] of Object.entries(PUBLIC_SECURITY_HEADERS)) {
                if (!headers.has(k)) {
                  headers.set(k, v);
                }
              }
              return new Response(method === 'HEAD' ? null : assetRes.body, {
                status: assetRes.status,
                statusText: assetRes.statusText,
                headers
              });
            }
          }
          return renderNotFoundPageResponse(request, method, assetsFetcher);
        }
        if (!MARKETING_ONLY_ROOT_ASSETS.has(pathname)) {
          const portalSubAssetMatch = pathname.match(
            /^\/(?:portal\/)?([a-z0-9][a-z0-9._-]*\.(?:css|js|mjs|csv|svg|png|webp|jpg|ico|woff2?|ttf|webmanifest))$/i
          );
          if (portalSubAssetMatch) {
            return renderPortalAssetResponse(
              request,
              `/portal/${portalSubAssetMatch[1]}`,
              method,
              assetsFetcher
            );
          }
        }
        if (pathname.startsWith('/portal/')) {
          return redirectResponse(`${portalOrigin}/${url.search}`, 301);
        }
        if (pathname === '/404' || pathname === '/404.html') {
          return renderNotFoundPageResponse(request, method, assetsFetcher);
        }
        if (
          pathname === '/vitrine' ||
          pathname === '/vitrine/' ||
          pathname === '/vitrine/index.html'
        ) {
          return redirectResponse(`${publicSiteOrigin}/${url.search}`, 301);
        }
        return redirectResponse(`${publicSiteOrigin}${pathname}${url.search}`, 301);
      }

      if (isPublicSiteHost) {
        if (pathname === '/portal' || pathname.startsWith('/portal/')) {
          return redirectResponse(`${portalOrigin}/${url.search}`, 301);
        }
        if (
          pathname === '/vitrine' ||
          pathname === '/vitrine/' ||
          pathname === '/vitrine/index.html'
        ) {
          return redirectResponse(`${publicSiteOrigin}/${url.search}`, 301);
        }
      } else if (
        pathname === '/vitrine' ||
        pathname === '/vitrine/' ||
        pathname === '/vitrine/index.html'
      ) {
        return redirectResponse(`${url.origin}/${url.search}`, 301);
      }

      if (pathname === '/404' || pathname === '/404.html') {
        return renderNotFoundPageResponse(request, method, assetsFetcher);
      }

      const cityPageResponse = await handleCityRequest(request, url, method, store, _ctx);
      if (cityPageResponse) {
        return cityPageResponse;
      }

      const vitrineJsonSlug = matchVitrineJsonPath(pathname);
      if (vitrineJsonSlug && !RESERVED_PUBLIC_PATHS.has(vitrineJsonSlug)) {
        return handleVitrineJsonRequest(request, {
          slug: vitrineJsonSlug, store, env, loadPublication: loadPublicPublication(store),
          cacheUrl: `${url.origin}${pathname}`
        });
      }

      const publicResponse = await handlePublicStorefrontOrMenuRequest(
        request,
        pathname,
        method,
        store,
        assetsFetcher
      );
      if (publicResponse) {
        return publicResponse;
      }
      const trimmedMarketingSlug = pathname.replace(/^\/+|\/+$/g, '').replace(/\/index\.html$/, '');
      if (assetsFetcher && typeof assetsFetcher.fetch === 'function') {
        let assetRes = await assetsFetcher.fetch(request);
        if (
          assetRes.status === 404 &&
          MARKETING_SUBPAGE_SLUGS.has(trimmedMarketingSlug)
        ) {
          const subpageIndexUrl = new URL(`/${trimmedMarketingSlug}/index.html`, request.url);
          const subpageRes = await assetsFetcher.fetch(
            new Request(subpageIndexUrl, {
              method: method === 'HEAD' ? 'HEAD' : 'GET',
              headers: request.headers
            })
          );
          if (subpageRes && subpageRes.status !== 404) {
            assetRes = subpageRes;
          }
        }
        if (
          assetRes.status === 404 &&
          !/text\/html/i.test(assetRes.headers.get('content-type') || '')
        ) {
          return renderNotFoundPageResponse(request, method, assetsFetcher);
        }
        const headers = new Headers(assetRes.headers);
        const isPortalRoute = pathname === '/portal' || pathname.startsWith('/portal/');
        if (trimmedMarketingSlug === 'privacidade' || trimmedMarketingSlug === 'termos') {
          headers.set('content-security-policy', COMPLIANCE_CSP_HEADER);
        } else if (!headers.has('content-security-policy')) {
          headers.set(
            'content-security-policy',
            isPortalRoute ? PORTAL_CSP_HEADER : STRICT_CSP_HEADER
          );
        }
        if (pathname.endsWith('.webmanifest')) {
          headers.set('content-type', WEB_APP_MANIFEST_CONTENT_TYPE);
        }
        for (const [k, v] of Object.entries(PUBLIC_SECURITY_HEADERS)) {
          if (!headers.has(k)) {
            headers.set(k, v);
          }
        }
        return new Response(method === 'HEAD' ? null : assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers
        });
      }
      if (
        pathname === '/' ||
        pathname === '/index.html' ||
        MARKETING_SUBPAGE_SLUGS.has(trimmedMarketingSlug)
      ) {
        return new Response(method === 'HEAD' ? null : DEFAULT_MARKETING_HTML, {
          status: 200,
          headers: {
            ...PUBLIC_SECURITY_HEADERS,
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'public, max-age=0, must-revalidate'
          }
        });
      }
      return renderNotFoundPageResponse(request, method, assetsFetcher);
    }

    try {
      const autoReplyRoute = matchAutoReplyRoute(pathname);
      if (autoReplyRoute) {
        return await handleAutoReplyRoute({
          route: autoReplyRoute, request, url, method, store, env, ctx: _ctx,
          deps: {
            resolveUser: () => resolveSessionUser(request, env, deps),
            respond: jsonResponse,
            guardMutation: validateMutationOriginAndJson,
            readJson: parseJsonRequest,
            portalOrigin: resolvePublicOrigins(env, deps).portalOrigin,
            fetch: deps.fetch,
            ...(deps.autoReplyAdapterFor ? { adapterFor: deps.autoReplyAdapterFor } : {}),
            ...(deps.autoReplyWait ? { wait: deps.autoReplyWait } : {})
          }
        });
      }

      const integrationRoute = matchIntegrationRoute(pathname);
      if (integrationRoute) {
        const adapterOptions = deps.fetch ? { env, fetchImpl: deps.fetch } : { env };
        const registry = deps.integrationRegistry ?? createIntegrationRegistry([
          createIfoodAdapter(adapterOptions),
          createFood99Adapter(adapterOptions)
        ]);
        return await handleIntegrationRoute({
          route: integrationRoute, request, url, method, store, env, ctx: _ctx,
          deps: {
            resolveUser: () => resolveSessionUser(request, env, deps),
            respond: jsonResponse,
            guardMutation: validateMutationOriginAndJson,
            readJson: async (req) => {
              const rawText = await req.clone().text();
              if (!rawText || !rawText.trim()) return { rawText: '', parsed: {} };
              return parseJsonRequest(req);
            },
            portalOrigin: resolvePublicOrigins(env, deps).portalOrigin,
            fetch: deps.fetch,
            registry,
            ...(deps.integrationAdapterFor ? { adapterFor: deps.integrationAdapterFor } : {}),
            ...(deps.integrationCatalogSync ? { catalogSync: deps.integrationCatalogSync } : {})
          }
        });
      }

      if (isBillingRoute(pathname)) {
        return await handleBillingRoute(request, env, _ctx, {
          deps,
          resolveUser: () => resolveSessionUser(request, env, deps),
          guard: () => validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: true }),
          jsonResponse,
          errorResponse
        });
      }

      if (pathname === '/api/public/platform-cms' && method === 'GET') {
        const cache = globalThis.caches?.default;
        const key = new Request(url.origin + pathname);
        const refresh = async () => {
          const sections = typeof store.readPublicCms === 'function' ? await store.readPublicCms() : [];
          const response = jsonResponse(200, { sections }, {
            'cache-control': 'public, max-age=60, stale-while-revalidate=300',
            'x-vitrine-cached-at': String(Date.now())
          });
          if (cache) await cache.put(key, response.clone()).catch(() => {});
          return response;
        };
        const cached = await cache?.match(key);
        if (cached && Date.now() - Number(cached.headers.get('x-vitrine-cached-at')) < 360_000) {
          if (Date.now() - Number(cached.headers.get('x-vitrine-cached-at')) >= 60_000 && _ctx.waitUntil) {
            _ctx.waitUntil(refresh().catch(() => {}));
          }
          return cached;
        }
        return await refresh();
      }

      const adminRoute = matchAdminHierarchyRoute(pathname);
      if (adminRoute) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const options = { token: user.token, env };
        const needsJson = adminRouteNeedsJson(adminRoute, method);
        if (adminRouteNeedsGuard(adminRoute, method)) {
          const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: needsJson });
          if (guardError) return guardError;
        }
        const repository = resolveAdminRepository(store, env, deps.fetch);
        const access = adminRoute.action === 'redeem'
          ? normalizePlatformAccess(null)
          : await resolvePlatformAccess(repository, store, user.id, options);
        const payload = needsJson ? (await parseJsonRequest(request)).parsed : undefined;
        const { status, body } = await handleAdminHierarchyRoute(adminRoute, method, payload, { repository, access, options, url });
        return jsonResponse(status, body, { 'cache-control': 'no-store' });
      }

      const operations = pathname.match(/^\/api\/admin\/(overview|audit-logs|customization-requests)(?:\/([^/]+))?\/?$/);
      if (operations) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const options = { token: user.token, env };
        if (!await store.isPlatformAdmin?.(user.id, options)) {
          return errorResponse(403, 'FORBIDDEN_PLATFORM_ADMIN', 'Acesso restrito aos operadores da plataforma.');
        }
        const [, resource, id] = operations;
        if (method === 'GET' && !id) {
          const data = await store.readPlatformOperations(resource, options);
          const key = { overview: 'overview', 'audit-logs': 'logs', 'customization-requests': 'requests' }[resource];
          return jsonResponse(200, { [key]: data });
        }
        if (method === 'PATCH' && resource === 'customization-requests' && id) {
          const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: true });
          if (guardError) return guardError;
          const { parsed } = await parseJsonRequest(request);
          if (!UUID_PATTERN.test(id) || !['em_analise', 'respondido', 'encerrado'].includes(parsed?.status)) {
            return errorResponse(422, 'INVALID_CUSTOMIZATION_STATUS', 'Informe uma solicitação e etapa válidas.');
          }
          const updated = await store.updateCustomizationStatus(id, parsed.status, options);
          if (!updated) return errorResponse(404, 'CUSTOMIZATION_REQUEST_NOT_FOUND', 'Solicitação não encontrada.');
          return jsonResponse(200, { request: updated });
        }
        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para administração.');
      }

      if (pathname === '/api/admin/mila-relay') {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const options = { token: user.token, env };
        if (!await store.isPlatformAdmin?.(user.id, options)) {
          return errorResponse(403, 'FORBIDDEN_PLATFORM_ADMIN', 'Acesso restrito aos operadores da plataforma.');
        }
        if (method !== 'GET') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para a Mila.');
        const code = normalizeMilaRelayCode(url.searchParams.get('code') ?? '');
        if (!code) {
          return errorResponse(422, 'INVALID_MILA_CODE', 'Informe um código no formato #VI-XXXXXX-XXXX.');
        }
        const matches = typeof store.lookupMilaRelay === 'function'
          ? await store.lookupMilaRelay(code, options)
          : [];
        return jsonResponse(200, { code, matches }, { 'cache-control': 'no-store' });
      }

      const linktreeRoute = matchLinktreeRoute(pathname);
      if (linktreeRoute) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const options = { token: user.token, env };
        if (linktreeRoute.admin && !await store.isPlatformAdmin?.(user.id, options)) {
          return errorResponse(403, 'FORBIDDEN_PLATFORM_ADMIN', 'Acesso restrito aos operadores da plataforma.');
        }
        if (method === 'POST') {
          const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: true });
          if (guardError) return guardError;
        }
        const payload = method === 'POST' ? (await parseJsonRequest(request)).parsed : undefined;
        const { status, body } = await handleLinktreeRoute(linktreeRoute, method, payload, {
          repository: resolveLinktreeRepository(store, env, deps.fetch),
          options,
          fetch: deps.linktreeFetch ?? globalThis.fetch
        });
        return jsonResponse(status, body, { 'cache-control': 'no-store' });
      }

      const sponsorRoute = matchSponsorRoute(pathname);
      if (sponsorRoute) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const options = { token: user.token, env };
        if (sponsorRoute.admin && !await store.isPlatformAdmin?.(user.id, options)) {
          return errorResponse(403, 'FORBIDDEN_PLATFORM_ADMIN', 'Acesso restrito aos operadores da plataforma.');
        }
        if (sponsorRouteNeedsGuard(sponsorRoute, method)) {
          const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: method === 'POST' });
          if (guardError) return guardError;
        }
        const payload = method === 'POST' ? (await parseJsonRequest(request)).parsed : undefined;
        const { status, body } = await handleSponsorRoute(sponsorRoute, method, payload, {
          repository: resolveSponsorRepository(store, env, deps.fetch),
          options
        });
        return jsonResponse(status, body, { 'cache-control': 'no-store' });
      }

      if (pathname === '/api/admin/templates') {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const options = { token: user.token, env };
        if (!await store.isPlatformAdmin?.(user.id, options)) {
          return errorResponse(403, 'FORBIDDEN_PLATFORM_ADMIN', 'Acesso restrito aos operadores da plataforma.');
        }
        if (method === 'GET') return jsonResponse(200, { templates: await store.listPlatformTemplates(options) });
        if (method !== 'POST') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para modelos.');
        const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: true });
        if (guardError) return guardError;
        const { parsed } = await parseJsonRequest(request);
        const { code, name, defaultTokens, defaultSections, baseCode } = parsed ?? {};
        if (typeof code !== 'string' || !TEMPLATE_CODE_PATTERN.test(code) ||
            (baseCode !== undefined && !ALLOWED_TEMPLATES.includes(baseCode)) || typeof name !== 'string' || !name.trim() || name.trim().length > 120 ||
            !defaultTokens || !Array.isArray(defaultSections) ||
            defaultSections.some(entry => entry?.moduleCode === 'custom_sandbox')) {
          return errorResponse(422, 'INVALID_TEMPLATE', 'Informe um modelo suportado, nome e estrutura válidos.');
        }
        assertNoDangerousTextPayload(name);
        const validated = resolveShowcaseManifest({ themeOverrides: defaultTokens }, { defaultSections });
        const patch = {
          name: name.trim(),
          default_tokens: validated.theme,
          default_sections: validated.pages[0].sections
        };
        const template = baseCode === undefined
          ? await store.updatePlatformTemplate(code, patch, options)
          : await store.createPlatformTemplate(code, baseCode, patch, options);
        if (!template) return errorResponse(404, 'TEMPLATE_NOT_FOUND', 'Modelo não encontrado.');
        return jsonResponse(200, { template });
      }

      if (pathname === '/api/admin/custom-components') {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const options = { token: user.token, env };
        if (!await store.isPlatformAdmin?.(user.id, options)) {
          return errorResponse(403, 'FORBIDDEN_PLATFORM_ADMIN', 'Acesso restrito aos operadores da plataforma.');
        }
        if (method !== 'POST') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para componentes.');
        const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: true });
        if (guardError) return guardError;
        const { parsed } = await parseJsonRequest(request);
        const { siteId, slug, name, version, bundleHtml, sourceRepo, bundleHash } = parsed ?? {};
        if (typeof siteId !== 'string' || !UUID_PATTERN.test(siteId) ||
            typeof slug !== 'string' || !/^[a-z0-9_-]{2,64}$/.test(slug) ||
            typeof name !== 'string' || !name.trim() || name.length > 120 ||
            typeof version !== 'string' || !/^[a-z0-9._-]{1,32}$/i.test(version) ||
            typeof bundleHtml !== 'string' || !bundleHtml.trim() || utf8Encoder.encode(bundleHtml).byteLength > 65536 ||
            (sourceRepo !== undefined && (typeof sourceRepo !== 'string' || !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(sourceRepo)))) {
          return errorResponse(422, 'INVALID_WIDGET', 'Informe a vitrine, identificação, versão e pacote HTML válidos.');
        }
        const hash = await computeSha256Hex(bundleHtml);
        if ((sourceRepo || bundleHash) && bundleHash !== hash) {
          return errorResponse(422, 'WIDGET_HASH_MISMATCH', 'O hash informado não corresponde ao pacote HTML.');
        }
        const id = crypto.randomUUID();
        await store.approveWidget({
          id, site_id: siteId, slug, name: name.trim(), version_tag: version,
          source_type: sourceRepo ? 'github_release' : 'inline_bundle', source_repo: sourceRepo ?? null,
          bundle_html: bundleHtml, bundle_hash_sha256: hash, approved_by: user.id,
          sandbox_url: `https://${SANDBOX_HOST}/embed/${id}?v=${hash}`
        }, options);
        return jsonResponse(201, { id, hash });
      }

      const cmsMatch = pathname.match(/^\/api\/admin\/cms(?:\/([a-z0-9_-]+))?\/?$/);
      if (cmsMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const options = { token: user.token, env };
        if (!await store.isPlatformAdmin?.(user.id, options)) {
          return errorResponse(403, 'FORBIDDEN_PLATFORM_ADMIN', 'Acesso restrito aos operadores da plataforma.');
        }
        const sectionKey = cmsMatch[1];
        if (!sectionKey && method === 'GET') {
          return jsonResponse(200, { sections: await store.listCms(options) });
        }
        if (sectionKey && (method === 'PUT' || (method === 'POST' && sectionKey === 'publish'))) {
          const guardError = validateMutationOriginAndJson(request, url, {
            requireOrigin: true, requireJson: true
          });
          if (guardError) return guardError;
          if (method === 'PUT') {
            const { parsed } = await parseJsonRequest(request);
            const section = validateCmsSection(sectionKey, parsed);
            if (!await store.updateCms(sectionKey, section, options)) {
              return errorResponse(404, 'SECTION_NOT_FOUND', 'Seção institucional não encontrada.');
            }
            return jsonResponse(200, { sectionKey, ...section });
          }
          const sections = await store.listCms(options);
          const expected = Object.fromEntries(sections.map(section => [
            section.sectionKey, validateCmsSection(section.sectionKey, section)
          ]));
          if (!await store.publishCms(expected, options)) {
            return errorResponse(409, 'CMS_CHANGED', 'O rascunho mudou durante a publicação. Recarregue e tente novamente.');
          }
          const cache = globalThis.caches?.default;
          if (cache) {
            const origins = new Set([url.origin, 'https://vitrine.inspira.dev.br']);
            await Promise.allSettled([...origins].map(origin => cache.delete(origin + '/api/public/platform-cms')));
          }
          return jsonResponse(200, { published: true });
        }
        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para o CMS.');
      }

      if (pathname === '/api/auth/config') {
        if (method !== 'GET') {
          return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para /api/auth/config.');
        }
        const rawUrl = String(
          env?.SUPABASE_URL ?? deps?.supabaseUrl ?? SUPABASE_PUBLIC_PROJECT_URL
        )
          .trim()
          .replace(/\/+$/, '');
        const rawKey = env?.SUPABASE_ANON_KEY ?? deps?.supabaseAnonKey ?? '';
        if (!rawUrl || !isPublishableAnonKey(rawKey, env)) {
          return errorResponse(
            503,
            'AUTH_CONFIG_UNAVAILABLE',
            'Configuração pública de autenticação do Supabase indisponível.'
          );
        }
        const { publicSiteOrigin, portalOrigin } = resolvePublicOrigins(env, deps);
        return jsonResponse(200, {
          supabaseUrl: rawUrl,
          publishableKey: String(rawKey).trim(),
          PUBLIC_SITE_ORIGIN: publicSiteOrigin,
          PORTAL_ORIGIN: portalOrigin,
          ...(env?.COLETIVO_SSO_ENABLED === 'true' ? { coletivoEnabled: true } : {})
        });
      }

      if (pathname === '/api/auth/logout') {
        if (method !== 'POST') {
          return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para /api/auth/logout.');
        }
        return jsonResponse(
          200,
          { ok: true },
          { 'set-cookie': LOGOUT_COOKIE_HEADER }
        );
      }

      if (pathname === '/api/auth/session') {
        if (method === 'GET') {
          const user = await resolveSessionUser(request, env, deps);
          if (!user) {
            return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
          }
          return jsonResponse(200, {
            authenticated: true,
            user: serializeSessionUser(user)
          });
        }

        if (method === 'POST') {
          const requestOrigin = (request.headers.get('origin') || '').trim();
          if (!requestOrigin || requestOrigin !== url.origin) {
            return errorResponse(
              403,
              'FORBIDDEN_ORIGIN',
              'Origem da requisição inválida para estabelecimento de sessão.'
            );
          }

          const contentType = (request.headers.get('content-type') || '').trim();
          if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
            return errorResponse(
              415,
              'UNSUPPORTED_MEDIA_TYPE',
              'O cabeçalho Content-Type deve ser application/json.'
            );
          }

          let candidateToken = null;
          let rawBody = '';
          try {
            rawBody = await request.text();
          } catch {
            throw new PortalValidationError(
              400,
              'INVALID_JSON',
              'Não foi possível ler o corpo da requisição.'
            );
          }

          if (rawBody && rawBody.trim()) {
            let parsed;
            try {
              parsed = JSON.parse(rawBody);
            } catch {
              throw new PortalValidationError(
                400,
                'INVALID_JSON',
                'O corpo da requisição não contém JSON válido.'
              );
            }
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              return errorResponse(400, 'INVALID_PAYLOAD', 'Corpo da requisição inválido.');
            }
            const bodyToken = parsed.accessToken ?? parsed.access_token ?? parsed.token;
            if (typeof bodyToken === 'string' && bodyToken.trim()) {
              candidateToken = bodyToken.trim();
            }
          }

          if (!candidateToken) {
            const authHeader = request.headers.get('authorization');
            if (typeof authHeader === 'string') {
              const match = authHeader.match(/^Bearer\s+(.+)$/i);
              if (match && match[1].trim()) {
                candidateToken = match[1].trim();
              }
            }
          }

          if (!candidateToken) {
            return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
          }

          const verificationHeaders = new Headers();
          verificationHeaders.set('authorization', `Bearer ${candidateToken}`);
          const verificationRequest = new Request(request.url, {
            method: 'GET',
            headers: verificationHeaders
          });

          const user = await resolveSessionUser(verificationRequest, env, deps);
          if (!user) {
            return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
          }

          const nowSeconds =
            typeof deps?.nowSeconds === 'function'
              ? deps.nowSeconds()
              : (deps?.nowSeconds ?? Math.floor(Date.now() / 1000));
          const maxAgeSeconds = resolveTokenMaxAgeSeconds(user.token, nowSeconds);

          return jsonResponse(
            200,
            {
              authenticated: true,
              user: serializeSessionUser(user)
            },
            {
              'set-cookie': buildSessionCookieHeader(user.token, maxAgeSeconds)
            }
          );
        }

        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para /api/auth/session.');
      }

      if (pathname === '/api/profile' || pathname === '/api/profile/') {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) {
          return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        }

        if (method === 'GET') {
          const profile = await store.getProfile(user.id, { token: user.token, env });
          return jsonResponse(200, { profile });
        }

        if (method === 'PUT') {
          const guardError = validateMutationOriginAndJson(request, url, {
            requireOrigin: true,
            requireJson: true
          });
          if (guardError) return guardError;

          const { parsed } = await parseJsonRequest(request);
          const validated = validateProfileInput(parsed);
          const profile = await store.upsertProfile(user.id, validated, {
            token: user.token,
            env
          });
          return jsonResponse(200, { profile });
        }

        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para /api/profile.');
      }

      if (
        pathname === '/api/customization-requests' ||
        pathname === '/api/customization-requests/'
      ) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) {
          return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        }

        if (method === 'GET') {
          const requests = await store.listCustomizationRequests(user.id, {
            token: user.token,
            env
          });
          return jsonResponse(200, { requests });
        }

        if (method === 'POST') {
          const guardError = validateMutationOriginAndJson(request, url, {
            requireOrigin: true,
            requireJson: true
          });
          if (guardError) return guardError;

          const { parsed } = await parseJsonRequest(request);
          const validated = validateCustomizationRequestInput(parsed);
          const createdRequest = await store.createCustomizationRequest(
            user.id,
            validated,
            { token: user.token, env }
          );
          return jsonResponse(201, { request: createdRequest });
        }

        return errorResponse(
          405,
          'METHOD_NOT_ALLOWED',
          'Método não permitido para /api/customization-requests.'
        );
      }

      if (pathname === '/api/likes' || pathname === '/api/likes/') {
        if (method === 'GET') {
          const slug = (url.searchParams.get('slug') ?? '').trim().toLowerCase();
          if (!isValidSlug(slug)) {
            return errorResponse(400, 'INVALID_SLUG', 'Identificador (slug) da vitrine inválido.');
          }
          const token = extractLikeVisitorToken(request);
          const visitorHash = token ? await hashLikeVisitorToken(token) : null;
          const { counts, liked } = await store.getItemLikes(slug, visitorHash);
          return jsonResponse(200, { slug, counts, liked }, { 'cache-control': 'private, no-store' });
        }

        if (method !== 'POST') {
          return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para /api/likes.');
        }

        const guardError = validateMutationOriginAndJson(request, url, {
          requireOrigin: true,
          requireJson: true
        });
        if (guardError) return guardError;

        if (isBotUserAgent(request.headers.get('user-agent') || '')) {
          return errorResponse(403, 'LIKE_NOT_ALLOWED', 'Curtidas automáticas não são aceitas.');
        }

        const declaredLength = Number(request.headers.get('content-length'));
        if (Number.isFinite(declaredLength) && declaredLength > MAX_LIKE_REQUEST_BYTES) {
          return errorResponse(400, 'INVALID_LIKE_REQUEST', 'A curtida excede o limite de 1 KiB.');
        }
        let rawText = '';
        try {
          rawText = await request.text();
        } catch {
          return errorResponse(400, 'INVALID_LIKE_REQUEST', 'Não foi possível ler a curtida.');
        }
        if (!rawText.trim() || utf8Encoder.encode(rawText).byteLength > MAX_LIKE_REQUEST_BYTES) {
          return errorResponse(400, 'INVALID_LIKE_REQUEST', 'Curtida vazia ou acima do limite de 1 KiB.');
        }
        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          return errorResponse(400, 'INVALID_LIKE_REQUEST', 'O corpo da requisição não contém JSON válido.');
        }
        const { slug, itemId, liked } = validateItemLikePayload(parsed);

        const nowSeconds =
          typeof deps?.nowSeconds === 'function' ? deps.nowSeconds() : deps?.nowSeconds;
        const effectiveNow =
          typeof nowSeconds === 'number' && Number.isFinite(nowSeconds)
            ? new Date(nowSeconds * 1000)
            : new Date();

        const existingToken = extractLikeVisitorToken(request);
        const token = existingToken ?? createLikeVisitorToken();
        const visitorHash = await hashLikeVisitorToken(token);
        const result = await store.setItemLike(slug, itemId, visitorHash, liked, {
          now: effectiveNow,
          env
        });
        return jsonResponse(
          200,
          { itemId: result.itemId, liked: result.liked, count: result.count },
          !existingToken && liked ? { 'set-cookie': buildLikeVisitorCookieHeader(token) } : {}
        );
      }

      const publicAuctionMatch = pathname.match(PUBLIC_AUCTION_PATH);
      if (publicAuctionMatch) {
        return await handlePublicAuctionRequest(
          request,
          url,
          env,
          store,
          deps,
          publicAuctionMatch[1],
          Boolean(publicAuctionMatch[2])
        );
      }

      const siteAuctionsMatch = pathname.match(/^\/api\/sites\/([^/]+)\/auctions(?:\/bids\/([^/]+)\/void)?\/?$/);
      if (siteAuctionsMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const siteId = decodeURIComponent(siteAuctionsMatch[1]);
        const bidId = siteAuctionsMatch[2] ? decodeURIComponent(siteAuctionsMatch[2]) : null;
        const options = { token: user.token, env, now: resolveNowMs(deps) };
        if (typeof store.listSiteAuctions !== 'function') {
          return errorResponse(503, 'AUCTIONS_UNAVAILABLE', 'Leilões indisponíveis neste ambiente.');
        }
        if (!bidId) {
          if (method !== 'GET') {
            return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para leilões.');
          }
          const auctions = await store.listSiteAuctions(siteId, user.id, options);
          if (!auctions) return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
          return jsonResponse(200, { auctions });
        }
        if (method !== 'POST') {
          return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para desconsiderar lances.');
        }
        const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: true });
        if (guardError) return guardError;
        const { parsed } = await parseJsonRequest(request);
        const reason = typeof parsed?.reason === 'string' ? parsed.reason.replace(/\s+/g, ' ').trim() : '';
        if (
          reason.length < AUCTION_RULES.voidReasonMinLength ||
          reason.length > AUCTION_RULES.voidReasonMaxLength
        ) {
          return errorResponse(422, 'INVALID_VOID_REASON', 'Informe o motivo com 3 a 200 caracteres.');
        }
        assertNoDangerousTextPayload(reason, 422, 'INVALID_VOID_REASON');
        const result = UUID_PATTERN.test(bidId)
          ? await store.voidAuctionBid(siteId, user.id, bidId, { ...options, reason, block: parsed?.block === true })
          : { status: 'not_found' };
        if (result?.status === 'site_not_found') return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        if (result?.status === 'already_void') return errorResponse(409, 'BID_ALREADY_VOID', 'Este lance já foi desconsiderado.');
        if (result?.status !== 'ok') return errorResponse(404, 'BID_NOT_FOUND', 'Lance não encontrado.');
        return jsonResponse(200, { auction: result.auction });
      }

      if (pathname === '/api/events' || pathname === '/api/events/') {
        if (method !== 'POST') {
          return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para /api/events.');
        }

        const contentType = (request.headers.get('content-type') || '').trim();
        if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
          return errorResponse(
            415,
            'UNSUPPORTED_MEDIA_TYPE',
            'O cabeçalho Content-Type deve ser application/json.'
          );
        }

        const declaredLength = Number(request.headers.get('content-length'));
        if (Number.isFinite(declaredLength) && declaredLength > MAX_EVENTS_BATCH_BYTES) {
          return errorResponse(
            400,
            'INVALID_EVENTS_BATCH',
            'O lote de eventos excede o limite máximo de 16 KiB.'
          );
        }

        let rawText = '';
        try {
          rawText = await request.text();
        } catch {
          return errorResponse(400, 'INVALID_EVENTS_BATCH', 'Não foi possível ler o lote de eventos.');
        }

        const rawByteLength = utf8Encoder.encode(rawText).byteLength;
        if (!rawText || !rawText.trim() || rawByteLength > MAX_EVENTS_BATCH_BYTES) {
          return errorResponse(
            400,
            'INVALID_EVENTS_BATCH',
            'Lote de eventos vazio ou acima do limite permitido.'
          );
        }

        const userAgent = request.headers.get('user-agent') || '';
        if (isBotUserAgent(userAgent)) {
          return jsonResponse(202, {
            accepted: 0,
            ignored: 'bot'
          });
        }

        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          return errorResponse(
            400,
            'INVALID_EVENTS_BATCH',
            'O corpo da requisição não contém JSON válido.'
          );
        }

        const nowSeconds =
          typeof deps?.nowSeconds === 'function'
            ? deps.nowSeconds()
            : deps?.nowSeconds;
        const effectiveNow =
          typeof nowSeconds === 'number' && Number.isFinite(nowSeconds)
            ? new Date(nowSeconds * 1000)
            : new Date();

        const { slug, events } = validateEventsBatchPayload(parsed, {
          rawByteLength,
          now: effectiveNow
        });

        const result = await store.recordSiteMetricBatch(slug, events, {
          now: effectiveNow,
          env
        });

        return jsonResponse(202, {
          accepted: result.accepted
        });
      }

      const insightsMatch = pathname.match(/^\/api\/sites\/([^/]+)\/insights\/?$/);
      if (insightsMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) {
          return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        }

        if (method !== 'GET') {
          return errorResponse(
            405,
            'METHOD_NOT_ALLOWED',
            'Método não permitido para consulta de insights.'
          );
        }

        const siteId = decodeURIComponent(insightsMatch[1]);
        const periodParam = url.searchParams.get('period') ?? '7d';
        const validPeriod = validateInsightsPeriod(periodParam, 400);

        const nowSeconds =
          typeof deps?.nowSeconds === 'function'
            ? deps.nowSeconds()
            : deps?.nowSeconds;
        const referenceDate =
          typeof nowSeconds === 'number' && Number.isFinite(nowSeconds)
            ? new Date(nowSeconds * 1000)
            : new Date();

        const insights = await store.getSiteInsights(siteId, user.id, validPeriod, {
          token: user.token,
          referenceDate,
          env
        });

        if (!insights) {
          return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        }

        const entitlements = await loadSiteEntitlements(store, siteId, { token: user.token, env });
        return jsonResponse(200, { insights: applyOriginEntitlement(insights, entitlements) });
      }

      if (pathname === '/api/sites' || pathname === '/api/sites/') {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) {
          return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        }

        if (method === 'GET') {
          const sites = await store.listSites(user.id, { token: user.token, env });
          return jsonResponse(200, { sites });
        }

        if (method === 'POST') {
          const contentTypeError = validateMutationOriginAndJson(request, url, {
            requireOrigin: false,
            requireJson: true
          });
          if (contentTypeError) return contentTypeError;

          const { parsed } = await parseJsonRequest(request);
          const usesExtendedSitePayload = Boolean(
            parsed &&
              typeof parsed === 'object' &&
              !Array.isArray(parsed) &&
              (parsed.storefrontType !== undefined ||
                parsed.catalogType !== undefined ||
                (parsed.template !== undefined && parsed.template !== DEFAULT_TEMPLATE))
          );
          if (usesExtendedSitePayload) {
            const originError = validateMutationOriginAndJson(request, url, {
              requireOrigin: true,
              requireJson: false
            });
            if (originError) return originError;
          }

          const {
            name,
            slug,
            storefrontType,
            template,
            catalogType,
            whatsapp
          } = validateSiteInput(parsed);

          const profile =
            typeof store.getProfile === 'function'
              ? await store.getProfile(user.id, { token: user.token, env })
              : null;
          assertProfileComplete(profile);

          const effectiveWhatsapp =
            parsed?.whatsapp !== undefined
              ? whatsapp
              : isValidWhatsapp(profile?.whatsapp)
                ? profile.whatsapp.trim()
                : whatsapp;

          const content = createInitialDraftContent({
            slug,
            name,
            storefrontType,
            template,
            catalogType,
            whatsapp: effectiveWhatsapp
          });
          const created = await store.createSite(
            {
              userId: user.id,
              name,
              slug,
              storefrontType,
              template,
              catalogType,
              content
            },
            { token: user.token, env }
          );
          return jsonResponse(201, created);
        }

        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para /api/sites.');
      }

      const siteRootMatch = pathname.match(/^\/api\/sites\/([^/]+)\/?$/);
      if (siteRootMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        if (method !== 'GET' && method !== 'PATCH') {
          return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Use GET para consultar ou PATCH para renomear a vitrine.');
        }
        if (method === 'PATCH') {
          const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: true });
          if (guardError) return guardError;
        }
        const siteId = decodeURIComponent(siteRootMatch[1]);
        const options = { token: user.token, env };
        const site = UUID_PATTERN.test(siteId) ? await store.getSite(siteId, user.id, options) : null;
        if (!site) return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        if (method === 'GET') {
          const publishedAt = typeof store.getSitePublishedAt === 'function'
            ? await store.getSitePublishedAt(siteId, options)
            : null;
          return jsonResponse(200, { site: { ...site, publishedAt } });
        }
        const { parsed } = await parseJsonRequest(request);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return errorResponse(400, 'INVALID_PAYLOAD', 'Corpo da requisição inválido.');
        }
        const name = validateSiteName(parsed.name, 400);
        if (!TEAM_ROLES.includes(site.role)) {
          return errorResponse(403, 'FORBIDDEN', 'Só o proprietário e a administração da vitrine mudam o nome.');
        }
        if (typeof store.renameSite !== 'function') {
          return errorResponse(503, 'RENAME_UNAVAILABLE', 'Renomear a vitrine não está disponível neste ambiente.');
        }
        const renamed = await store.renameSite(siteId, user.id, name, options);
        if (!renamed) return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        return jsonResponse(200, { site: renamed });
      }

      const lifecycleMatch = pathname.match(SITE_LIFECYCLE_PATH);
      if (lifecycleMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        return await handleSiteLifecycleRequest({
          request, url, method, store, user, env, siteId: lifecycleMatch[1],
          respond: jsonResponse,
          guardMutation: validateMutationOriginAndJson,
          readJson: parseJsonRequest,
          publicOrigins: [resolvePublicOrigins(env, deps).publicSiteOrigin],
          evictPublication: (slug) => {
            publicationFetchedAtBySlug.delete(slug);
            sharedPublicPublications.publicationsBySlug.delete(slug);
          }
        });
      }

      const leadsMatch = pathname.match(LEADS_PATH);
      if (leadsMatch) {
        return await handleLeadRequest({
          request, url, slug: leadsMatch[1], store, env, ctx: _ctx, fetch: deps.fetch,
          respond: jsonResponse,
          guardMutation: validateMutationOriginAndJson,
          loadPublication: async (slug) =>
            (await store.getPublicationBySlug?.(slug)) ?? (await sharedPublicPublications.getPublicationBySlug(slug))
        });
      }

      const quoteWebhookMatch = pathname.match(QUOTE_WEBHOOK_PATH);
      if (quoteWebhookMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        return await handleQuoteWebhookRequest({
          request, url, method, store, user, env, fetch: deps.fetch,
          siteId: decodeURIComponent(quoteWebhookMatch[1]),
          action: quoteWebhookMatch[2],
          respond: jsonResponse,
          guardMutation: validateMutationOriginAndJson,
          readJson: parseJsonRequest
        });
      }

      const channelsMatch = pathname.match(CHANNELS_PATH);
      if (channelsMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        return await handleChannelsRequest({
          method, store, user, env, siteId: decodeURIComponent(channelsMatch[1]), respond: jsonResponse,
          loadPublication: async (slug) =>
            (await store.getPublicationBySlug?.(slug)) ?? (await sharedPublicPublications.getPublicationBySlug(slug))
        });
      }

      const entitlementsMatch = pathname.match(/^\/api\/sites\/([^/]+)\/entitlements\/?$/);
      if (entitlementsMatch) {
        if (method !== 'GET') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Use GET para consultar o plano da vitrine.');
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const options = { token: user.token, env };
        const site = await store.getSite(entitlementsMatch[1], user.id, options);
        if (!site) return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        const summary = planGateSummary(await loadSiteEntitlements(store, site.id, options));
        return jsonResponse(200, summary, { 'cache-control': 'no-store' });
      }

      const domainMatch = pathname.match(/^\/api\/sites\/([^/]+)\/domains(?:\/([^/]+)(\/verify)?)?\/?$/);
      if (domainMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const [, siteId, domainId, verify] = domainMatch;
        const options = { token: user.token, env };
        const site = await store.getSite(siteId, user.id, options);
        if (!site || !TEAM_ROLES.includes(site.role)) {
          return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        }
        if (!store.listDomains) return errorResponse(503, 'DOMAINS_UNAVAILABLE', 'Domínios indisponíveis neste ambiente.');
        if (method === 'GET' && !domainId) {
          const domains = (await store.listDomains(siteId, options)).map(domainPresentation);
          return jsonResponse(200, { domains, defaultUrl: `https://vitrine.inspira.dev.br/${site.slug}` });
        }
        const isCreate = method === 'POST' && !domainId;
        const isVerify = method === 'POST' && Boolean(verify);
        const isDelete = method === 'DELETE' && domainId && !verify;
        if (!isCreate && !isVerify && !isDelete) {
          return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para domínios.');
        }
        const guardError = validateMutationOriginAndJson(request, url, { requireOrigin: true, requireJson: true });
        if (guardError) return guardError;
        if (!isDelete) requirePlanFeature(await loadSiteEntitlements(store, siteId, options), 'custom_domain');
        if (!env.CF_SAAS_CNAME_TARGET || !env.CF_SAAS_ZONE_ID || !env.CF_SAAS_API_TOKEN || !env.SUPABASE_SERVICE_ROLE_KEY) {
          return errorResponse(503, 'DOMAINS_UNAVAILABLE', 'A integração de domínios ainda não foi configurada.');
        }
        if (isCreate) {
          const { parsed } = await parseJsonRequest(request);
          const hostname = validateCustomHostname(parsed?.hostname);
          const domain = await store.addDomain(siteId, createDomainChallenge(hostname, env.CF_SAAS_CNAME_TARGET), options);
          return jsonResponse(201, { domain: domainPresentation(domain) });
        }
        if (!UUID_PATTERN.test(domainId)) return errorResponse(404, 'DOMAIN_NOT_FOUND', 'Domínio não encontrado.');
        const domain = (await store.listDomains(siteId, options)).find(entry => entry.id === domainId);
        if (!domain) return errorResponse(404, 'DOMAIN_NOT_FOUND', 'Domínio não encontrado.');
        if (isVerify && (domain.cname_target !== env.CF_SAAS_CNAME_TARGET || !await verifyDomainDns(domain, deps.fetch))) {
          return errorResponse(409, 'DNS_NOT_VERIFIED', 'Os registros DNS ainda não correspondem às instruções.');
        }
        const provider = new CloudflareHostnames(env.CF_SAAS_ZONE_ID, env.CF_SAAS_API_TOKEN, deps.fetch);
        const claimed = await store.changeDomain(domain, {
          lease_until: new Date(Date.now() + 45_000).toISOString(),
          ...(isVerify && !['active', 'verifying'].includes(domain.status) ? { status: 'verifying' } : {})
        }, { env, claim: true });
        if (!claimed) return errorResponse(409, 'DOMAIN_BUSY', 'Este domínio está sendo processado.');
        try {
          let remote = await provider.find(domain.hostname);
          if (remote && remote.id !== domain.cf_hostname_id && !(isDelete && domain.status === 'pending_dns')) {
            return errorResponse(409, 'HOSTNAME_TAKEN', 'Este endereço já está configurado na zona.');
          }
          if (isDelete) {
            if (remote && remote.id === domain.cf_hostname_id) await provider.remove(remote.id);
            await store.changeDomain(claimed, null, { env, remove: true });
            await recordDomainDisconnect(store, siteId, domain.hostname, options);
            return new Response(null, { status: 204 });
          }
          remote ??= await provider.create(domain.hostname);
          const active = remote.status === 'active' && remote.ssl?.status === 'active';
          const updated = await store.changeDomain(claimed, {
            status: active ? 'active' : 'verifying',
            ssl_status: remote.ssl?.status === 'active' ? 'active' : 'pending',
            cf_hostname_id: remote.id,
            verified_at: active ? new Date().toISOString() : null
          }, { env });
          return jsonResponse(200, { domain: domainPresentation(updated) });
        } catch (error) {
          if (error?.code === 'DOMAIN_QUOTA_REACHED' && !claimed.cf_hostname_id) {
            await store.changeDomain(claimed, { status: 'pending_dns' }, { env });
          }
          throw error;
        } finally {
          await store.changeDomain(claimed, { lease_until: '-infinity' }, { env }).catch(() => {});
        }
      }

      const structureMatch = pathname.match(/^\/api\/sites\/([^/]+)\/structure\/?$/);
      if (structureMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const siteId = structureMatch[1];
        const options = { token: user.token, env };
        const site = await store.getSite(siteId, user.id, options);
        const draft = site && await store.getDraft(siteId, user.id, options);
        if (!draft) return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        if (method === 'GET') {
          const defaults = await loadStructureDefaults(store, site, draft, options);
          const structure = draft.content.structure ?? {};
          return jsonResponse(200, {
            revision: draft.revision, structure,
            templates: await store.listStructureTemplates?.(draft.content.catalogType, options) ?? [],
            widgets: await store.listWidgets?.(siteId, options) ?? [],
            resolved: resolveShowcaseManifest(structure, defaults?.template, {}, defaults?.modules)
          });
        }
        if (method !== 'PUT') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para estrutura.');
        const guardError = validateMutationOriginAndJson(request, url, {
          requireOrigin: true, requireJson: true
        });
        if (guardError) return guardError;
        if (!DRAFT_EDITOR_ROLES.includes(site.role)) {
          return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        }
        const { parsed } = await parseJsonRequest(request);
        const revision = validateRevision(parsed?.expectedRevision);
        const selecting = Object.hasOwn(parsed, 'templateCode');
        const code = selecting ? parsed.templateCode ?? undefined : draft.content.structure?.templateCode;
        const defaults = await loadStructureDefaults(store, site, draft, options, code ?? null);
        let edits = selecting ? draft.content.structure ?? {} : parsed;
        if (selecting && Object.hasOwn(parsed, 'pages')) {
          const previous = await loadStructureDefaults(store, site, draft, options);
          const beforeSwitch = resolveShowcaseManifest(parsed, previous?.template, {}, previous?.modules);
          edits = extractShowcaseOverrides(beforeSwitch, previous?.template, {}, previous?.modules);
        }
        const resolved = resolveShowcaseManifest(edits, defaults?.template, {}, defaults?.modules);
        assertPublishableSocialProof(resolved.pages);
        await assertApprovedWidgets(store, siteId, resolved.pages, options);
        const structure = extractShowcaseOverrides(resolved, defaults?.template, {}, defaults?.modules);
        if (code !== undefined) structure.templateCode = code;
        const content = { ...draft.content, structure };
        const entitlements = await loadSiteEntitlements(store, siteId, options);
        assertItemBlocksAllowed(entitlements, resolved.pages, draft.content.structure?.pages);
        validateDraftContent(content, draftLimits(entitlements));
        const updated = await store.updateDraft({ siteId, userId: user.id, revision, content }, options);
        if (updated.status === 'conflict') {
          return errorResponse(409, 'REVISION_CONFLICT', 'O rascunho foi alterado. Recarregue e tente novamente.');
        }
        if (updated.status !== 'ok') return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        return jsonResponse(200, { draft: updated.draft, resolved });
      }

      const toggleMatch = pathname.match(/^\/api\/sites\/([^/]+)\/quick-toggle\/?$/);
      if (toggleMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        if (method !== 'PATCH') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para disponibilidade.');
        const guardError = validateMutationOriginAndJson(request, url, {
          requireOrigin: true, requireJson: true
        });
        if (guardError) return guardError;
        const siteId = toggleMatch[1];
        const options = { token: user.token, env };
        const site = await store.getSite(siteId, user.id, options);
        const draft = DRAFT_EDITOR_ROLES.includes(site?.role) && await store.getDraft(siteId, user.id, options);
        if (!draft) return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');

        const { parsed } = await parseJsonRequest(request);
        const { targetType, targetId, active, expectedRevision } = parsed ?? {};
        if (expectedRevision !== undefined && validateRevision(expectedRevision) !== draft.revision) {
          return errorResponse(409, 'REVISION_CONFLICT', 'O rascunho foi alterado. Recarregue e tente novamente.');
        }
        if (!['item', 'category', 'section'].includes(targetType) ||
            typeof targetId !== 'string' || !targetId.trim() || typeof active !== 'boolean') {
          return errorResponse(422, 'INVALID_TOGGLE', 'Informe o tipo, identificador e estado desejado.');
        }
        const content = structuredClone(draft.content);
        const defaults = targetType === 'section' ? await loadStructureDefaults(store, site, draft, options) : undefined;
        const resolved = targetType === 'section'
          ? resolveShowcaseManifest(content.structure ?? {}, defaults?.template, {}, defaults?.modules)
          : null;
        const targets = targetType === 'item' ? extractDraftItems(content)
          : targetType === 'category' ? content.categories ?? []
          : resolved.pages.flatMap(page => page.sections);
        const matching = targets.filter(entry => entry?.id === targetId);
        if (!matching.length) return errorResponse(404, 'TARGET_NOT_FOUND', 'O elemento não foi encontrado no rascunho.');
        if (matching.length > 1) return errorResponse(409, 'AMBIGUOUS_TARGET', 'O identificador corresponde a mais de um elemento.');
        const [target] = matching;
        target.active = active;
        if (targetType === 'item' && Object.hasOwn(target, 'available')) target.available = active;
        if (resolved) {
          const code = content.structure?.templateCode;
          content.structure = extractShowcaseOverrides(resolved, defaults?.template, {}, defaults?.modules);
          if (code !== undefined) content.structure.templateCode = code;
        }
        const entitlements = await loadSiteEntitlements(store, siteId, options);
        if (resolved) assertItemBlocksAllowed(entitlements, resolved.pages, draft.content.structure?.pages);
        validateDraftContent(content, draftLimits(entitlements));
        const updated = await store.updateDraft({ siteId, userId: user.id, revision: draft.revision, content }, options);
        if (updated.status === 'conflict') {
          return errorResponse(409, 'REVISION_CONFLICT', 'O rascunho foi alterado. Recarregue e tente novamente.');
        }
        if (updated.status !== 'ok') return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        return jsonResponse(200, { draft: updated.draft });
      }

      const releaseMatch = pathname.match(/^\/api\/sites\/([^/]+)\/(releases|rollback)\/?$/);
      if (releaseMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const [, siteId, operation] = releaseMatch;
        const options = { token: user.token, env };
        const site = await store.getSite(siteId, user.id, options);
        if (!site || (operation === 'rollback' && !TEAM_ROLES.includes(site.role))) {
          return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        }
        if (operation === 'releases' && method === 'GET') {
          const releases = (await store.listReleases(siteId, options)).map(entry => ({
            revision: entry.revision, artifactHash: entry.hash, publishedAt: entry.publishedAt
          }));
          return jsonResponse(200, { releases });
        }
        if (operation === 'rollback' && method === 'POST') {
          const guardError = validateMutationOriginAndJson(request, url, {
            requireOrigin: true, requireJson: true
          });
          if (guardError) return guardError;
          const { parsed } = await parseJsonRequest(request);
          const revision = validateRevision(parsed?.targetRevision);
          assertSiteAcceptsPublication(site);
          const publication = await store.rollbackRelease(siteId, revision, user.id, options);
          if (!publication) return errorResponse(404, 'RELEASE_NOT_FOUND', 'Versão indisponível para restauração.');
          publicationFetchedAtBySlug.set(publication.slug, Date.now());
          await sharedPublicPublications.savePublication(publication);
          if (globalThis.caches?.default) {
            const cacheUrls = [publication.url, publication.menuUrl].map(path => new URL(path, url.origin).href);
            await Promise.allSettled(cacheUrls.map(cacheUrl => caches.default.delete(cacheUrl)));
          }
          return jsonResponse(200, { publication });
        }
        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para versões.');
      }

      const previewTokenMatch = pathname.match(/^\/api\/sites\/([^/]+)\/preview-token\/?$/);
      if (previewTokenMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        if (method !== 'POST') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para prévia.');
        const guardError = validateMutationOriginAndJson(request, url, {
          requireOrigin: true, requireJson: true
        });
        if (guardError) return guardError;
        const siteId = previewTokenMatch[1];
        const draft = await store.getDraft(siteId, user.id, { token: user.token, env });
        if (!draft) return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        if (!env.PREVIEW_HMAC_SECRET) {
          return errorResponse(503, 'PREVIEW_UNAVAILABLE', 'A prévia segura ainda não foi configurada.');
        }
        const token = await signPreviewToken(env.PREVIEW_HMAC_SECRET, siteId, user.id, draft.revision);
        return jsonResponse(200, { url: `/__preview/${encodeURIComponent(siteId)}?token=${token}` });
      }

      const auditMatch = pathname.match(/^\/api\/sites\/([^/]+)\/audit-logs\/?$/);
      if (auditMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        if (method !== 'GET') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para o histórico.');
        const siteId = auditMatch[1];
        const options = { token: user.token, env };
        const site = await store.getSite(siteId, user.id, options);
        if (!site) return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        return jsonResponse(200, { logs: await store.listAuditLogs(siteId, options) });
      }

      const invitationResponse = await handleInvitationRoutes({
        request, url, pathname, method, store, env,
        resolveUser: () => resolveSessionUser(request, env, deps),
        respond: jsonResponse,
        guardMutation: validateMutationOriginAndJson,
        readJson: parseJsonRequest,
        rateLimiter: deps.invitationRateLimiter
      });
      if (invitationResponse) return invitationResponse;

      const membersMatch = pathname.match(/^\/api\/sites\/([^/]+)\/members(?:\/([^/]+))?\/?$/);
      if (membersMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const [, siteId, memberId] = membersMatch;
        const options = { token: user.token, env };
        const site = await store.getSite(siteId, user.id, options);
        if (!site || !TEAM_ROLES.includes(site.role)) {
          return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        }

        if (method === 'GET' && !memberId) {
          return jsonResponse(200, { members: await store.listMembers(siteId, options) });
        }

        if ((method === 'POST' && !memberId) || (method === 'DELETE' && memberId)) {
          const guardError = validateMutationOriginAndJson(request, url, {
            requireOrigin: true, requireJson: true
          });
          if (guardError) return guardError;
          const { parsed } = method === 'POST' ? await parseJsonRequest(request) : {};
          const targetUser = memberId ?? parsed?.userId;
          const role = memberId ? null : parsed?.role;
          if (typeof targetUser !== 'string' || !UUID_PATTERN.test(targetUser) ||
              (!memberId && !MEMBER_ROLES.includes(role))) {
            return errorResponse(422, 'INVALID_MEMBER', 'Informe um usuário e um papel válidos.');
          }

          if (!await store.changeMember(siteId, targetUser, role, user.id, options)) {
            return errorResponse(403, 'FORBIDDEN_MEMBER_CHANGE', 'A alteração do membro foi recusada.');
          }
          return role ? jsonResponse(200, { member: { userId: targetUser, role } }) : new Response(null, { status: 204 });
        }

        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para gestão da equipe.');
      }

      const draftMatch = pathname.match(/^\/api\/sites\/([^/]+)\/draft\/?$/);
      if (draftMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) {
          return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        }

        const siteId = decodeURIComponent(draftMatch[1]);

        if (method === 'GET') {
          const draft = await store.getDraft(siteId, user.id, { token: user.token, env });
          if (!draft) {
            return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
          }
          return jsonResponse(200, { draft });
        }

        if (method === 'PUT') {
          const guardError = validateMutationOriginAndJson(request, url, {
            requireOrigin: false,
            requireJson: true
          });
          if (guardError) return guardError;

          let site = null;
          if (typeof store.getSite === 'function') {
            site = await store.getSite(siteId, user.id, { token: user.token, env });
          }
          if (site && site.role && !DRAFT_EDITOR_ROLES.includes(site.role)) {
            return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
          }

          const existingDraft = await store.getDraft(siteId, user.id, { token: user.token, env });
          if (!existingDraft) {
            return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
          }

          const { rawText, parsed } = await parseJsonRequest(request);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return errorResponse(400, 'INVALID_PAYLOAD', 'Corpo da requisição inválido.');
          }

          if (parsed.content !== undefined && typeof parsed.content === 'object' && parsed.content !== null) {
            if (measureDraftBytes(parsed.content) > MAX_DRAFT_BYTES) {
              return errorResponse(
                413,
                'DRAFT_TOO_LARGE',
                'O rascunho excede o tamanho máximo permitido de 256 KiB (262.144 bytes).'
              );
            }
          } else if (utf8Encoder.encode(rawText).byteLength > MAX_DRAFT_BYTES) {
            return errorResponse(
              413,
              'DRAFT_TOO_LARGE',
              'O rascunho excede o tamanho máximo permitido de 256 KiB (262.144 bytes).'
            );
          }

          const revision = validateRevision(parsed.revision);
          const entitlements = await loadSiteEntitlements(store, siteId, { token: user.token, env });
          assertItemBlocksAllowed(entitlements, parsed.content?.structure?.pages, existingDraft.content?.structure?.pages);
          validateDraftContent(parsed.content, {
            ...draftLimits(entitlements),
            defaultWhatsapp:
              existingDraft.revision !== revision ? existingDraft.content?.whatsapp : undefined
          });

          const canonicalSlug = site?.slug ?? existingDraft.content?.slug;
          if (
            canonicalSlug &&
            parsed.content?.slug !== undefined &&
            String(parsed.content.slug).trim() !== String(canonicalSlug).trim()
          ) {
            return errorResponse(
              422,
              'INVALID_SLUG',
              'O identificador (slug) do rascunho não pode divergir do slug da vitrine.'
            );
          }

          if (parsed.content.structure && Object.hasOwn(parsed.content.structure, 'templateCode')) {
            if (parsed.content.catalogType !== existingDraft.content.catalogType) {
              delete parsed.content.structure.templateCode;
            } else if (parsed.content.structure.templateCode !== existingDraft.content.structure?.templateCode) {
              return errorResponse(422, 'INVALID_TEMPLATE_CHANGE', 'Troque o modelo na edição de estrutura.');
            }
          }

          const updateResult = await store.updateDraft(
            {
              siteId,
              userId: user.id,
              revision,
              content: parsed.content
            },
            { token: user.token, env }
          );

          if (!updateResult || updateResult.status === 'not_found') {
            return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
          }

          if (updateResult.status === 'conflict') {
            return errorResponse(
              409,
              'REVISION_CONFLICT',
              'Este rascunho foi atualizado em outra aba ou dispositivo. Recarregue antes de salvar.',
              { currentRevision: updateResult.currentRevision }
            );
          }

          return jsonResponse(200, { draft: updateResult.draft });
        }

        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para rascunho.');
      }

      const publishMatch = pathname.match(/^\/api\/sites\/([^/]+)\/publish\/?$/);
      if (publishMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) {
          return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        }

        if (method !== 'POST') {
          return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para publicação.');
        }

        const guardError = validateMutationOriginAndJson(request, url, {
          requireOrigin: false,
          requireJson: false
        });
        if (guardError) return guardError;

        const siteId = decodeURIComponent(publishMatch[1]);
        const draft = await store.getDraft(siteId, user.id, { token: user.token, env });
        if (!draft) {
          return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        }

        let site = null;
        if (typeof store.getSite === 'function') {
          site = await store.getSite(siteId, user.id, { token: user.token, env });
        }
        if (!site) {
          const allSites = await store.listSites(user.id, { token: user.token, env });
          site = allSites.find((entry) => entry.id === siteId) ?? null;
        }
        if (!site || (site.role && !TEAM_ROLES.includes(site.role))) {
          return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        }
        assertSiteAcceptsPublication(site);

        const content = await resolveDraftForPublication(store, site, draft, { token: user.token, env });
        // Atomic compilation: if compilePublicStorefront throws, previous publication in store remains untouched.
        const entitlements = await loadSiteEntitlements(store, site.id, { token: user.token, env });
        const domains = typeof store.listDomains === 'function'
          ? await store.listDomains(site.id, { token: user.token, env }).catch(() => [])
          : [];
        const compiled = await compilePublicStorefront(content, site, {
          revision: draft.revision,
          siteId: site.id,
          ...(await quoteLeadPublicationOptions(store, site.id, { token: user.token, env, entitlements })),
          ...draftLimits(entitlements),
          ...publicationSeoOptions({ slug: site.slug, entitlements, domains }),
          ...vitrineJsonPublicationOptions(entitlements),
          ...publicationFooterOptions({ entitlements })
        });

        if (typeof store.savePublication === 'function') {
          await store.savePublication(compiled.publication, { token: user.token, env });
        }
        publicationFetchedAtBySlug.set(compiled.publication.slug, Date.now());
        await sharedPublicPublications.savePublication(compiled.publication);

        return jsonResponse(200, { publication: compiled.publication });
      }

      const assetMatch = pathname.match(/^\/api\/sites\/([^/]+)\/assets(?:\/([^/]+))?\/?$/);
      if (assetMatch && method !== 'POST') {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        const [, siteId, assetId] = assetMatch;
        const options = { token: user.token, env };
        const site = await store.getSite(siteId, user.id, options);
        if (!site) return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        if (!store.listAssets) return errorResponse(503, 'ASSETS_UNAVAILABLE', 'Biblioteca indisponível neste ambiente.');
        if (method === 'GET' && !assetId) {
          const assets = await store.listAssets(siteId, options);
          return jsonResponse(200, { assets, maxAssets: 100, maxBytes: 20971520 });
        }
        if (method === 'DELETE' && assetId && DRAFT_EDITOR_ROLES.includes(site.role)) {
          const guardError = validateMutationOriginAndJson(request, url, {
            requireOrigin: true, requireJson: true
          });
          if (guardError) return guardError;
          const asset = (await store.listAssets(siteId, options)).find(entry => entry.id === assetId);
          if (!asset) return errorResponse(404, 'ASSET_NOT_FOUND', 'Arquivo não encontrado.');
          validateCatalogImagePath(asset.key, siteId);
          const [draft, releases] = await Promise.all([
            store.getDraft(siteId, user.id, options), store.listReleases(siteId, options)
          ]);
          const contentUsesAsset = content => content?.categories?.some(category => category.imageUrl === asset.url) ||
            extractDraftItems(content).some(item => item?.imageUrl === asset.url);
          if (contentUsesAsset(draft?.content) || releases.some(release => contentUsesAsset(release.menu))) {
            return errorResponse(409, 'ASSET_IN_USE', 'O arquivo está vinculado ao rascunho ou a uma versão publicada.');
          }
          const storage = createAssetStorage(env, deps, user.token, asset.provider);
          if (!storage || !await storage.delete(asset.key)) {
            return errorResponse(502, 'STORAGE_DELETE_ERROR', 'Não foi possível excluir o arquivo do armazenamento.');
          }
          await store.removeAsset(assetId, options);
          return new Response(null, { status: 204 });
        }
        return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para a biblioteca.');
      }

      const uploadMatch = pathname.match(/^\/api\/sites\/([^/]+)\/upload\/?$/) ?? (assetMatch && !assetMatch[2] ? assetMatch : null);
      if (uploadMatch) {
        const user = await resolveSessionUser(request, env, deps);
        if (!user) {
          return errorResponse(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
        }

        if (method !== 'POST') {
          return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Método não permitido para upload.');
        }

        const guardError = validateMutationOriginAndJson(request, url, {
          requireOrigin: true,
          requireJson: false
        });
        if (guardError) return guardError;

        const siteId = decodeURIComponent(uploadMatch[1]);
        let site = null;
        if (typeof store.getSite === 'function') {
          site = await store.getSite(siteId, user.id, { token: user.token, env });
        }
        if (!site) {
          const allSites = await store.listSites(user.id, { token: user.token, env });
          site = allSites.find((entry) => entry.id === siteId) ?? null;
        }
        if (!site || !DRAFT_EDITOR_ROLES.includes(site.role)) {
          return errorResponse(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
        }

        const contentType = (request.headers.get('content-type') || '').trim();
        if (!/^image\/webp(?:\s*;|$)/i.test(contentType)) {
          return errorResponse(
            415,
            'UNSUPPORTED_MEDIA_TYPE',
            'O cabeçalho Content-Type deve ser image/webp.'
          );
        }

        const maxSizeBytes = 204800; // 200 KiB
        const declaredLength = Number(request.headers.get('content-length'));
        if (Number.isFinite(declaredLength) && declaredLength > maxSizeBytes) {
          return errorResponse(
            413,
            'FILE_TOO_LARGE',
            'O arquivo excede o limite máximo permitido de 200 KB.'
          );
        }

        let bodyBlob;
        try {
          bodyBlob = await request.arrayBuffer();
        } catch {
          return errorResponse(400, 'INVALID_BODY', 'Não foi possível ler o corpo do arquivo.');
        }

        if (bodyBlob.byteLength === 0) {
          return errorResponse(400, 'EMPTY_FILE', 'O arquivo de imagem enviado está vazio.');
        }

        if (bodyBlob.byteLength > maxSizeBytes) {
          return errorResponse(
            413,
            'FILE_TOO_LARGE',
            'O arquivo excede o limite máximo permitido de 200 KB.'
          );
        }

        const headerBytes = new Uint8Array(bodyBlob, 0, Math.min(bodyBlob.byteLength, 12));
        const isWebpHeader =
          headerBytes.length >= 12 &&
          headerBytes[0] === 0x52 && // R
          headerBytes[1] === 0x49 && // I
          headerBytes[2] === 0x46 && // F
          headerBytes[3] === 0x46 && // F
          headerBytes[8] === 0x57 && // W
          headerBytes[9] === 0x45 && // E
          headerBytes[10] === 0x42 && // B
          headerBytes[11] === 0x50; // P
        if (!isWebpHeader) {
          return errorResponse(
            422,
            'INVALID_IMAGE',
            'O arquivo enviado não corresponde a uma imagem WebP válida.'
          );
        }

        const rawItemId = url.searchParams.get('itemId');
        const safeItemId = rawItemId === null || rawItemId === '' ? 'item' : rawItemId.trim();
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(safeItemId) || safeItemId.includes('..')) {
          return errorResponse(
            422,
            'INVALID_IMAGE_PATH',
            'Identificador de item inválido para upload de imagem.'
          );
        }

        const randBytes = new Uint8Array(4);
        crypto.getRandomValues(randBytes);
        const randHex = Array.from(randBytes, (b) => b.toString(16).padStart(2, '0')).join('');
        const validatedPath = validateCatalogImagePath(
          `${site.id}/${safeItemId}-${randHex}.webp`,
          site.id
        );

        const provider = env.R2_BUCKET && env.R2_PUBLIC_BASE_URL ? 'r2' : 'supabase';
        const storage = createAssetStorage(env, deps, user.token, provider);
        let assetId;
        const options = { token: user.token, env };
        if (assetMatch) {
          if (!store.reserveAsset) {
            return errorResponse(503, 'ASSETS_UNAVAILABLE', 'Biblioteca indisponível neste ambiente.');
          }
          assetId = crypto.randomUUID();
          const digest = await crypto.subtle.digest('SHA-256', bodyBlob);
          const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
          await store.reserveAsset({
            id: assetId, site_id: site.id, storage_provider: provider,
            object_key: validatedPath, public_url: storage.url(validatedPath),
            mime_type: 'image/webp', byte_size: bodyBlob.byteLength, sha256_hex: hash
          }, options);
        }
        let publicUrl;
        try {
          publicUrl = await storage.put(validatedPath, bodyBlob);
          if (publicUrl && assetId) await store.completeAsset(assetId, options);
        } catch {
          publicUrl = null;
        }
        if (!publicUrl) {
          if (assetId && await storage.delete(validatedPath).catch(() => false)) {
            await store.removeAsset(assetId, options);
          }
          return errorResponse(502, 'STORAGE_UPLOAD_ERROR', 'Falha ao enviar a imagem para o armazenamento da vitrine.');
        }

        return jsonResponse(200, {
          imageUrl: publicUrl,
          path: validatedPath,
          bytes: bodyBlob.byteLength,
          ...(assetId ? { id: assetId } : {})
        });
      }

      return errorResponse(404, 'NOT_FOUND', 'Endpoint da API não encontrado.');
    } catch (err) {
      if (err instanceof PortalValidationError) {
        if (
          pathname.endsWith('/publish') ||
          pathname.endsWith('/publish/') ||
          pathname.endsWith('/draft') ||
          pathname.endsWith('/draft/')
        ) {
          console.error(
            JSON.stringify({
              event: 'api_validation_error',
              method,
              route: sanitizeDiagnosticText(pathname),
              status: err.status,
              code: sanitizeDiagnosticText(err.code),
              message: sanitizeDiagnosticText(err.message)
            })
          );
        }
        return jsonResponse(err.status, err.toJSON());
      }
      console.error(
        JSON.stringify({
          event: 'api_internal_error',
          method,
          route: sanitizeDiagnosticText(pathname),
          status: 500,
          errorName: sanitizeDiagnosticText(err?.name || 'Error'),
          errorMessage: sanitizeDiagnosticText(err?.message || 'Unknown error'),
          ...(err?.upstream ? { upstream: err.upstream } : {})
        })
      );
      return errorResponse(500, 'INTERNAL_ERROR', 'Erro interno ao processar a requisição.');
    }
  };

  handler.fetch = handler;
  handler.store = defaultStore;
  return handler;
}

async function refreshPendingDomainCertificates(env) {
  if (!env.CF_SAAS_API_TOKEN || !env.CF_SAAS_ZONE_ID || !env.SUPABASE_SERVICE_ROLE_KEY ||
      !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return;
  const store = createSupabaseRestStore({ supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY });
  const provider = new CloudflareHostnames(env.CF_SAAS_ZONE_ID, env.CF_SAAS_API_TOKEN);
  for (const domain of await store.pendingDomains(env)) {
    try {
      const remote = await provider.find(domain.hostname);
      if (remote?.id !== domain.cf_hostname_id || remote?.status !== 'active' || remote.ssl?.status !== 'active') continue;
      await store.changeDomain(domain, {
        status: 'active', ssl_status: 'active', verified_at: new Date().toISOString()
      }, { env });
    } catch {
      // A próxima execução poderá reconsultar o certificado.
    }
  }
}

async function runScheduledAutoReplyMaintenance(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return;
  const store = createSupabaseRestStore({ supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY });
  await runAutoReplyMaintenance({ store, env });
}

const defaultApiHandler = createApiHandler();

export default {
  async fetch(request, env = {}, ctx = {}) {
    return defaultApiHandler(request, env, ctx);
  },
  async scheduled(_event, env) {
    const results = await Promise.allSettled([
      refreshPendingDomainCertificates(env),
      runSubscriptionLifecycle(env),
      purgeExpiredLinktreeDemos(env).catch(() => {}),
      purgeExpiredInvitations(env).catch(() => {}),
      runScheduledAutoReplyMaintenance(env).catch(() => {})
    ]);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
};
