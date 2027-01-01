// Rotas HTTP das integrações externas por vitrine (Epic #216 / Sub-issue #218).
// Nenhum token, verifier, ciphertext ou payload bruto é retornado em respostas HTTP ou erros.
// Zero efeitos colaterais no escopo global (exigido por test/worker-global-scope.test.mjs).
import { PortalValidationError } from '../portal-validation.mjs';
import {
  hasIntegrationsKey,
  openIntegrationSecret,
  randomNonce,
  sealIntegrationSecret,
  sha256Hex
} from './crypto.mjs';
import { createIntegrationRegistry, isProviderLiveEnabled } from './registry.mjs';
import { siteIntegrationUnavailableError } from './store.mjs';

export const INTEGRATION_MANAGER_ROLES = Object.freeze(['owner', 'admin']);
export const INTEGRATION_VIEWER_ROLES = Object.freeze(['owner', 'admin', 'editor', 'viewer']);
export const INTEGRATION_OAUTH_STATE_TTL_SECONDS = 600;
const SUPPORTED_PROVIDERS = Object.freeze(['ifood', 'food99']);
const PROVIDER_DOMAINS = Object.freeze({
  ifood: 'ifood.com.br',
  food99: '99app.com'
});

const SITE_LIST_PATH = /^\/api\/sites\/([^/]+)\/integrations\/?$/;
const SITE_ACTION_PATH = /^\/api\/sites\/([^/]+)\/integrations\/([^/]+)\/(connect|callback|disconnect|sync|preview)\/?$/;
const GLOBAL_CALLBACK_PATH = /^\/api\/integrations\/([^/]+)\/callback\/?$/;
const STATE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const SAFE_ERROR_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;
const NO_STORE = Object.freeze({ 'cache-control': 'no-store' });

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function matchIntegrationRoute(pathname) {
  const path = String(pathname ?? '');
  const listMatch = SITE_LIST_PATH.exec(path);
  if (listMatch) {
    return { kind: 'site_list', siteId: safeDecode(listMatch[1]) };
  }
  const actionMatch = SITE_ACTION_PATH.exec(path);
  if (actionMatch) {
    return {
      kind: 'site_action',
      siteId: safeDecode(actionMatch[1]),
      provider: safeDecode(actionMatch[2]).toLowerCase(),
      action: actionMatch[3]
    };
  }
  const callbackMatch = GLOBAL_CALLBACK_PATH.exec(path);
  if (callbackMatch) {
    return {
      kind: 'oauth_callback',
      provider: safeDecode(callbackMatch[1]).toLowerCase()
    };
  }
  return null;
}

function usesMemoryStore(store) {
  return Boolean(store?.siteIntegrations);
}

function hasServiceAccess(store, env) {
  return usesMemoryStore(store) || Boolean(env?.SUPABASE_SERVICE_ROLE_KEY);
}

function requireValidProvider(provider) {
  const id = typeof provider === 'string' ? provider.trim().toLowerCase() : '';
  if (!SUPPORTED_PROVIDERS.includes(id)) {
    throw new PortalValidationError(422, 'INTEGRATION_PROVIDER_INVALID', 'Provedor de integração inválido.');
  }
  return id;
}

function validateStoreUrlForProvider(rawUrl, provider) {
  if (rawUrl === null || rawUrl === undefined || rawUrl === '') return null;
  if (typeof rawUrl !== 'string' || rawUrl.length > 500) {
    throw new PortalValidationError(422, 'INTEGRATION_STORE_URL_INVALID', 'Informe uma URL HTTPS válida da loja.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new PortalValidationError(422, 'INTEGRATION_STORE_URL_INVALID', 'Informe uma URL HTTPS válida da loja.');
  }
  const domain = PROVIDER_DOMAINS[provider];
  const host = parsed.hostname.toLowerCase();
  const hostAllowed = Boolean(domain) && (host === domain || host.endsWith(`.${domain}`));
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || !hostAllowed) {
    throw new PortalValidationError(
      422,
      'INTEGRATION_STORE_URL_INVALID',
      'A URL da loja deve usar HTTPS no domínio oficial do parceiro.'
    );
  }
  return parsed.href;
}

function providerCredentials(provider, env = {}) {
  if (provider === 'ifood') {
    return {
      clientId: env?.IFOOD_CLIENT_ID ?? '',
      clientSecret: env?.IFOOD_CLIENT_SECRET ?? ''
    };
  }
  return {
    clientId: env?.FOOD99_CLIENT_ID ?? env?.FOOD99_APP_ID ?? '',
    clientSecret: env?.FOOD99_CLIENT_SECRET ?? env?.FOOD99_APP_SECRET ?? ''
  };
}

function portalOriginFrom(env, fallback) {
  return String(env?.PORTAL_ORIGIN ?? fallback ?? 'https://painel.inspira.dev.br').replace(/\/+$/, '');
}

function redirectUriFor(provider, env, portalOrigin) {
  return `${portalOriginFrom(env, portalOrigin)}/api/integrations/${provider}/callback`;
}

function defaultRespond(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers }
  });
}

function oauthRedirect(env, portalOrigin, { result, provider, siteId = null }) {
  const target = new URL(`${portalOriginFrom(env, portalOrigin)}/`);
  target.searchParams.set('integracao', result);
  if (provider) target.searchParams.set('provedor', provider);
  if (siteId) target.searchParams.set('vitrine', siteId);
  return new Response(null, {
    status: 302,
    headers: {
      location: target.href,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer'
    }
  });
}

function resolveAdapter(provider, env, deps) {
  if (typeof deps?.adapterFor === 'function') {
    return deps.adapterFor(provider, env) ?? null;
  }
  const registry = deps?.registry ?? createIntegrationRegistry();
  return registry.get(provider);
}

async function requireSite(store, siteId, user, roles) {
  if (typeof store?.getSite === 'function') {
    const site = await store.getSite(siteId, user.id, { token: user.token });
    if (!site || !roles.includes(site.role)) {
      throw new PortalValidationError(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
    }
    return site;
  }
  if (typeof store?.siteIntegrations?.roleOf === 'function') {
    const role = store.siteIntegrations.roleOf(siteId, user.id);
    if (!role || !roles.includes(role)) {
      throw new PortalValidationError(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
    }
    return { id: siteId, role };
  }
  throw new PortalValidationError(404, 'SITE_NOT_FOUND', 'Vitrine não encontrada.');
}

async function readOptionalJson(request, deps) {
  if (typeof deps?.readJson === 'function') {
    const result = await deps.readJson(request);
    return result && typeof result === 'object' && 'parsed' in result ? (result.parsed ?? {}) : (result ?? {});
  }
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new PortalValidationError(400, 'INVALID_JSON', 'Corpo JSON inválido.');
  }
}

function resolveExpiresAt(tokenResult, nowMs) {
  if (tokenResult?.expiresAt) {
    const date = new Date(tokenResult.expiresAt);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  const expiresIn = Number(tokenResult?.expiresIn ?? tokenResult?.expires_in);
  if (Number.isFinite(expiresIn) && expiresIn > 0) {
    return new Date(nowMs + Math.floor(expiresIn) * 1000).toISOString();
  }
  return null;
}

function isTokenExpiring(expiresAt, nowMs, skewMs = 60_000) {
  if (!expiresAt) return false;
  const time = Date.parse(expiresAt);
  if (Number.isNaN(time)) return false;
  return time <= nowMs + skewMs;
}

function sanitizeErrorCode(error, fallback = 'INTEGRATION_ERROR') {
  const candidate = String(error?.code ?? '').trim();
  return SAFE_ERROR_CODE.test(candidate) ? candidate : fallback;
}

function isAuthError(error) {
  const status = Number(error?.status ?? error?.statusCode ?? 0);
  if (status === 401 || status === 403) return true;
  const code = String(error?.code ?? '').toUpperCase();
  return ['UNAUTHORIZED', 'TOKEN_INVALID', 'TOKEN_REVOKED', 'FORBIDDEN'].includes(code);
}

function isRateLimitError(error) {
  const status = Number(error?.status ?? error?.statusCode ?? 0);
  return status === 429 || String(error?.code ?? '').toUpperCase() === 'RATE_LIMITED';
}

function buildProvidersSummary(statusPayload, env, deps) {
  const byProvider = new Map(
    (Array.isArray(statusPayload?.integrations) ? statusPayload.integrations : []).map((row) => [row.provider, row])
  );
  return SUPPORTED_PROVIDERS.map((id) => {
    const current = byProvider.get(id) ?? null;
    return {
      id,
      liveEnabled: isProviderLiveEnabled(id, env),
      adapterAvailable: Boolean(resolveAdapter(id, env, deps)),
      status: current?.status ?? 'disconnected',
      homologated: current?.homologated === true,
      checkoutEnabled: current?.checkoutEnabled === true
    };
  });
}

function sanitizeStatusResponse(statusPayload, env, deps) {
  const integrations = (Array.isArray(statusPayload?.integrations) ? statusPayload.integrations : []).map((row) => ({
    id: row.id,
    siteId: row.siteId,
    provider: row.provider,
    externalAccountId: row.externalAccountId,
    merchantName: row.merchantName ?? null,
    storeUrl: row.storeUrl ?? null,
    status: row.status,
    statusReason: row.statusReason ?? null,
    checkoutEnabled: row.checkoutEnabled === true,
    checkoutMode: row.checkoutMode ?? 'assisted_handoff',
    homologated: row.homologated === true,
    scopes: Array.isArray(row.scopes) ? [...row.scopes] : [],
    connectedAt: row.connectedAt ?? null,
    lastSyncedAt: row.lastSyncedAt ?? null,
    expiresAt: row.expiresAt ?? null,
    updatedAt: row.updatedAt ?? null,
    hasCredentials: row.hasCredentials === true
  }));
  const syncLogs = (Array.isArray(statusPayload?.syncLogs) ? statusPayload.syncLogs : []).map((log) => ({
    id: log.id,
    integrationId: log.integrationId ?? null,
    provider: log.provider,
    mode: log.mode,
    status: log.status,
    itemsImported: Number(log.itemsImported ?? 0),
    itemsUpdated: Number(log.itemsUpdated ?? 0),
    itemsSkipped: Number(log.itemsSkipped ?? 0),
    warningsCount: Number(log.warningsCount ?? 0),
    errorCode: log.errorCode ?? null,
    startedAt: log.startedAt ?? null,
    finishedAt: log.finishedAt ?? null
  }));
  return {
    siteId: statusPayload?.siteId ?? null,
    integrations,
    syncLogs,
    providers: buildProvidersSummary({ integrations }, env, deps)
  };
}

async function handleList({ route, method, store, env, deps }) {
  if (method !== 'GET') throw new PortalValidationError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
  const user = await deps.resolveUser();
  if (!user) throw new PortalValidationError(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
  await requireSite(store, route.siteId, user, INTEGRATION_VIEWER_ROLES);
  const statusPayload = await store.readSiteIntegrations(route.siteId, { userId: user.id, token: user.token, env });
  return deps.respond(200, sanitizeStatusResponse(statusPayload, env, deps), NO_STORE);
}

async function handleConnect({ route, request, url, method, store, env, deps }) {
  if (method !== 'POST') throw new PortalValidationError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
  const guard = deps.guardMutation?.(request, url, { requireOrigin: true, requireJson: true });
  if (guard) return guard;
  const user = await deps.resolveUser();
  if (!user) throw new PortalValidationError(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
  const provider = requireValidProvider(route.provider);
  await requireSite(store, route.siteId, user, INTEGRATION_MANAGER_ROLES);

  if (!isProviderLiveEnabled(provider, env)) {
    throw new PortalValidationError(
      409,
      'INTEGRATION_NOT_HOMOLOGATED',
      'A conexão oficial com este parceiro ainda não está habilitada neste ambiente. Use o modo assistido.'
    );
  }
  if (!hasServiceAccess(store, env)) throw siteIntegrationUnavailableError();
  const adapter = resolveAdapter(provider, env, deps);
  if (!adapter || typeof adapter.startAuth !== 'function') {
    throw new PortalValidationError(503, 'INTEGRATION_ADAPTER_MISSING', 'Conector indisponível neste ambiente.');
  }

  const body = await readOptionalJson(request, deps);
  const storeUrl = validateStoreUrlForProvider(body?.storeUrl, provider);
  const externalHintRaw = body?.merchantId ?? body?.appShopId ?? body?.externalAccountId ?? null;
  const externalHint = externalHintRaw ? String(externalHintRaw).trim().slice(0, 256) : null;

  const nonce = randomNonce(32);
  const nonceHash = await sha256Hex(nonce);
  const { clientId } = providerCredentials(provider, env);
  const redirectUri = redirectUriFor(provider, env, deps.portalOrigin);

  let authResult;
  try {
    authResult = await adapter.startAuth({
      env,
      siteId: route.siteId,
      userId: user.id,
      provider,
      clientId,
      appId: clientId,
      state: nonce,
      redirectUri,
      merchantId: externalHint,
      appShopId: externalHint,
      storeUrl
    });
  } catch {
    throw new PortalValidationError(502, 'INTEGRATION_START_AUTH_FAILED', 'Não foi possível iniciar a autorização com o parceiro.');
  }

  const verifier = authResult?.authorizationCodeVerifier ?? authResult?.codeVerifier ?? authResult?.verifier ?? null;
  const verifierCiphertext = typeof verifier === 'string' && verifier.length > 0
    ? (await sealIntegrationSecret(
        verifier,
        { siteId: route.siteId, provider, externalAccountId: nonceHash },
        env
      )).ciphertext
    : null;

  await store.createIntegrationOAuthState(
    {
      nonceHash,
      siteId: route.siteId,
      userId: user.id,
      provider,
      verifierCiphertext,
      externalHint,
      ttlSeconds: INTEGRATION_OAUTH_STATE_TTL_SECONDS
    },
    { env }
  );

  // `authorizationCodeVerifier` nunca é devolvido ao navegador.
  return deps.respond(
    200,
    {
      provider,
      state: nonce,
      authorizeUrl: authResult?.authorizeUrl ?? authResult?.authorizationUrl ?? null,
      verificationUrl: authResult?.verificationUrl ?? null,
      verificationUrlComplete: authResult?.verificationUrlComplete ?? null,
      userCode: authResult?.userCode ?? null,
      expiresInSeconds: INTEGRATION_OAUTH_STATE_TTL_SECONDS
    },
    NO_STORE
  );
}

async function completeConnection({ siteId, provider, user, nonceHash, consumed, code, body, store, env, deps }) {
  const adapter = resolveAdapter(provider, env, deps);
  if (!adapter || typeof adapter.completeAuth !== 'function') {
    throw new PortalValidationError(503, 'INTEGRATION_ADAPTER_MISSING', 'Conector indisponível neste ambiente.');
  }

  let verifier = null;
  if (consumed.verifierCiphertext) {
    try {
      verifier = await openIntegrationSecret(
        consumed.verifierCiphertext,
        { siteId, provider, externalAccountId: nonceHash },
        env
      );
    } catch {
      throw new PortalValidationError(400, 'INVALID_OAUTH_STATE', 'Não foi possível validar o estado de autorização.');
    }
  }

  const { clientId, clientSecret } = providerCredentials(provider, env);
  const redirectUri = redirectUriFor(provider, env, deps.portalOrigin);
  let tokenResult;
  try {
    tokenResult = await adapter.completeAuth({
      env,
      siteId,
      provider,
      clientId,
      clientSecret,
      appId: clientId,
      appSecret: clientSecret,
      authorizationCode: code,
      code,
      authorizationCodeVerifier: verifier,
      codeVerifier: verifier,
      redirectUri,
      merchantId: body?.merchantId ?? consumed.externalHint ?? null,
      appShopId: body?.appShopId ?? consumed.externalHint ?? null
    });
  } catch {
    throw new PortalValidationError(502, 'INTEGRATION_AUTH_FAILED', 'Não foi possível concluir a autorização com o parceiro.');
  }

  const accessToken = tokenResult?.accessToken ?? tokenResult?.access_token ?? null;
  if (typeof accessToken !== 'string' || accessToken.length === 0) {
    throw new PortalValidationError(502, 'INTEGRATION_AUTH_FAILED', 'O parceiro não retornou credencial válida.');
  }

  const refreshToken = tokenResult?.refreshToken ?? tokenResult?.refresh_token ?? null;
  const externalAccountId = String(
    tokenResult?.merchantId
      ?? tokenResult?.appShopId
      ?? tokenResult?.externalAccountId
      ?? body?.merchantId
      ?? body?.appShopId
      ?? body?.externalAccountId
      ?? consumed.externalHint
      ?? ''
  ).trim().slice(0, 128);
  if (!externalAccountId) {
    throw new PortalValidationError(
      422,
      'INTEGRATION_ACCOUNT_REQUIRED',
      'Não foi possível identificar a loja autorizada no parceiro.'
    );
  }

  const storeUrl = validateStoreUrlForProvider(body?.storeUrl ?? tokenResult?.storeUrl, provider);
  const aad = { siteId, provider, externalAccountId };
  const sealedAccess = await sealIntegrationSecret(accessToken, aad, env);
  const sealedRefresh = typeof refreshToken === 'string' && refreshToken.length > 0
    ? await sealIntegrationSecret(refreshToken, aad, env)
    : null;
  const nowMs = typeof deps?.now === 'function' ? deps.now() : Date.now();
  const expiresAt = resolveExpiresAt(tokenResult, nowMs);

  const statusPayload = await store.upsertSiteIntegrationConnection(
    {
      siteId,
      actor: user.id,
      provider,
      externalAccountId,
      merchantName: tokenResult?.merchantName ?? body?.merchantName ?? null,
      storeUrl,
      status: 'connected',
      statusReason: null,
      checkoutEnabled: false,
      checkoutMode: 'assisted_handoff',
      homologated: true,
      scopes: Array.isArray(tokenResult?.scopes) ? tokenResult.scopes : [],
      accessTokenCiphertext: sealedAccess.ciphertext,
      refreshTokenCiphertext: sealedRefresh?.ciphertext ?? null,
      expiresAt,
      keyVersion: sealedAccess.keyVersion
    },
    { env }
  );

  return sanitizeStatusResponse(statusPayload, env, deps);
}

async function handleSiteCallback({ route, request, url, method, store, env, deps }) {
  if (method !== 'POST') throw new PortalValidationError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
  const guard = deps.guardMutation?.(request, url, { requireOrigin: true, requireJson: true });
  if (guard) return guard;
  const user = await deps.resolveUser();
  if (!user) throw new PortalValidationError(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
  const provider = requireValidProvider(route.provider);
  await requireSite(store, route.siteId, user, INTEGRATION_MANAGER_ROLES);

  if (!isProviderLiveEnabled(provider, env)) {
    throw new PortalValidationError(
      409,
      'INTEGRATION_NOT_HOMOLOGATED',
      'A conexão oficial com este parceiro ainda não está habilitada neste ambiente.'
    );
  }
  if (!hasServiceAccess(store, env)) throw siteIntegrationUnavailableError();

  const body = await readOptionalJson(request, deps);
  const state = typeof body?.state === 'string' ? body.state.trim() : '';
  if (!STATE_TOKEN_PATTERN.test(state)) {
    throw new PortalValidationError(400, 'INVALID_OAUTH_STATE', 'Estado OAuth inválido ou ausente.');
  }

  const nonceHash = await sha256Hex(state);
  const consumed = await store.consumeIntegrationOAuthState(nonceHash, {
    siteId: route.siteId,
    userId: user.id,
    provider,
    env
  });
  if (!consumed) {
    throw new PortalValidationError(400, 'INVALID_OAUTH_STATE', 'Estado OAuth inválido, expirado ou já utilizado.');
  }

  if (body?.error) {
    throw new PortalValidationError(400, 'OAUTH_CANCELLED', 'A autorização foi cancelada pelo parceiro ou usuário.');
  }

  const code = String(body?.authorizationCode ?? body?.code ?? '').trim();
  if (!code || code.length > 2048) {
    throw new PortalValidationError(400, 'INVALID_AUTHORIZATION_CODE', 'Código de autorização inválido.');
  }

  const sanitized = await completeConnection({
    siteId: route.siteId,
    provider,
    user,
    nonceHash,
    consumed,
    code,
    body,
    store,
    env,
    deps
  });
  return deps.respond(200, sanitized, NO_STORE);
}

async function handleGlobalOAuthCallback({ route, url, method, store, env, deps }) {
  if (method !== 'GET') throw new PortalValidationError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
  const provider = typeof route.provider === 'string' ? route.provider.trim().toLowerCase() : '';
  const redirect = (result, siteId = null) =>
    oauthRedirect(env, deps.portalOrigin, { result, provider, siteId });

  if (!SUPPORTED_PROVIDERS.includes(provider)) return redirect('invalid_provider');
  if (!isProviderLiveEnabled(provider, env) || !hasServiceAccess(store, env)) return redirect('unavailable');

  const user = await deps.resolveUser();
  if (!user) return redirect('invalid_state');

  const state = url.searchParams.get('state') ?? '';
  if (!STATE_TOKEN_PATTERN.test(state)) return redirect('invalid_state');

  const nonceHash = await sha256Hex(state);
  const consumed = await store.consumeIntegrationOAuthState(nonceHash, {
    siteId: null,
    userId: user.id,
    provider,
    env
  });
  if (!consumed) return redirect('invalid_state');

  try {
    await requireSite(store, consumed.siteId, user, INTEGRATION_MANAGER_ROLES);
  } catch {
    return redirect('invalid_state');
  }

  if (url.searchParams.has('error')) {
    return redirect('cancelled', consumed.siteId);
  }

  const code = (url.searchParams.get('code') ?? url.searchParams.get('authorization_code') ?? '').trim();
  if (!code || code.length > 2048) return redirect('invalid_callback', consumed.siteId);

  try {
    await completeConnection({
      siteId: consumed.siteId,
      provider,
      user,
      nonceHash,
      consumed,
      code,
      body: {
        merchantId: url.searchParams.get('merchant_id') ?? url.searchParams.get('merchantId') ?? undefined,
        appShopId: url.searchParams.get('app_shop_id') ?? url.searchParams.get('appShopId') ?? undefined
      },
      store,
      env,
      deps
    });
  } catch {
    return redirect('auth_failed', consumed.siteId);
  }

  return redirect('connected', consumed.siteId);
}

async function handleDisconnect({ route, request, url, method, store, env, deps }) {
  if (method !== 'POST') throw new PortalValidationError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
  const guard = deps.guardMutation?.(request, url, { requireOrigin: true, requireJson: false });
  if (guard) return guard;
  const user = await deps.resolveUser();
  if (!user) throw new PortalValidationError(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
  const provider = requireValidProvider(route.provider);
  await requireSite(store, route.siteId, user, INTEGRATION_MANAGER_ROLES);

  let revokedRemote = null;
  if (hasServiceAccess(store, env) && hasIntegrationsKey(env)) {
    const adapter = resolveAdapter(provider, env, deps);
    if (adapter && typeof adapter.revokeAuth === 'function') {
      try {
        const creds = await store.readSiteIntegrationCredentials(route.siteId, provider, { env });
        if (creds?.accessTokenCiphertext) {
          const accessToken = await openIntegrationSecret(
            creds.accessTokenCiphertext,
            { siteId: route.siteId, provider, externalAccountId: creds.externalAccountId },
            env
          );
          const { clientId, clientSecret } = providerCredentials(provider, env);
          await adapter.revokeAuth({
            env,
            siteId: route.siteId,
            provider,
            clientId,
            clientSecret,
            appId: clientId,
            appSecret: clientSecret,
            accessToken,
            merchantId: creds.externalAccountId,
            appShopId: creds.externalAccountId
          });
          revokedRemote = true;
        }
      } catch {
        revokedRemote = false;
      }
    }
  }

  const statusPayload = hasServiceAccess(store, env)
    ? await store.serviceDisconnectSiteIntegration(route.siteId, provider, {
        actor: user.id,
        reason: 'owner_disconnect',
        env
      })
    : await store.disconnectSiteIntegration(route.siteId, provider, {
        userId: user.id,
        token: user.token,
        env
      });

  return deps.respond(
    200,
    {
      ...sanitizeStatusResponse(statusPayload, env, deps),
      provider,
      revokedRemote
    },
    NO_STORE
  );
}

async function handleSync({ route, request, url, method, store, env, deps }) {
  const preview = route.action === 'preview';
  if (method !== 'POST') throw new PortalValidationError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
  const guard = deps.guardMutation?.(request, url, { requireOrigin: true, requireJson: preview });
  if (guard) return guard;
  const user = await deps.resolveUser();
  if (!user) throw new PortalValidationError(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
  const provider = requireValidProvider(route.provider);
  await requireSite(store, route.siteId, user, INTEGRATION_MANAGER_ROLES);

  if (!hasServiceAccess(store, env)) throw siteIntegrationUnavailableError();
  if (!isProviderLiveEnabled(provider, env)) {
    throw new PortalValidationError(
      409,
      'INTEGRATION_NOT_HOMOLOGATED',
      'A sincronização oficial com este parceiro ainda não está habilitada neste ambiente.'
    );
  }
  const adapter = resolveAdapter(provider, env, deps);
  if (!adapter || typeof adapter.fetchCatalog !== 'function') {
    throw new PortalValidationError(503, 'INTEGRATION_ADAPTER_MISSING', 'Conector indisponível neste ambiente.');
  }

  const creds = await store.readSiteIntegrationCredentials(route.siteId, provider, { env });
  if (!creds || creds.status === 'disconnected') {
    throw new PortalValidationError(409, 'INTEGRATION_NOT_CONNECTED', 'Conecte o parceiro antes de sincronizar.');
  }

  const nowFn = typeof deps?.now === 'function' ? deps.now : () => Date.now();
  if (preview) {
    const body = await readOptionalJson(request, deps);
    if (!body?.merchantId || body.merchantId !== creds.externalAccountId) {
      throw new PortalValidationError(409, 'IFOOD_STORE_MISMATCH', 'O link não corresponde à loja conectada. Confira o endereço e a conta do iFood.');
    }
  }
  const startedAt = new Date(nowFn()).toISOString();
  const aad = { siteId: route.siteId, provider, externalAccountId: creds.externalAccountId };
  const { clientId, clientSecret } = providerCredentials(provider, env);

  const recordFailure = (errorCode) =>
    store.recordSiteIntegrationSync(
      {
        siteId: route.siteId,
        provider,
        integrationId: creds.integrationId,
        mode: 'official_oauth',
        status: 'failed',
        itemsImported: 0,
        itemsUpdated: 0,
        itemsSkipped: 0,
        warningsCount: 0,
        errorCode,
        triggeredBy: user.id,
        startedAt,
        finishedAt: new Date(nowFn()).toISOString()
      },
      { env }
    );

  let accessToken;
  try {
    accessToken = await openIntegrationSecret(creds.accessTokenCiphertext, aad, env);
  } catch {
    await recordFailure('CREDENTIAL_DECRYPT_FAILED');
    throw new PortalValidationError(500, 'INTEGRATION_CREDENTIAL_UNREADABLE', 'Não foi possível ler a credencial da integração.');
  }

  if (isTokenExpiring(creds.expiresAt, nowFn())) {
    if (!creds.refreshTokenCiphertext || typeof adapter.refreshAuth !== 'function') {
      await recordFailure('TOKEN_EXPIRED');
      throw new PortalValidationError(401, 'INTEGRATION_RECONNECT_REQUIRED', 'A autorização expirou. Reconecte o parceiro.');
    }
    let refreshed;
    try {
      const refreshToken = await openIntegrationSecret(creds.refreshTokenCiphertext, aad, env);
      refreshed = await adapter.refreshAuth({
        env,
        siteId: route.siteId,
        provider,
        clientId,
        clientSecret,
        appId: clientId,
        appSecret: clientSecret,
        refreshToken,
        merchantId: creds.externalAccountId,
        appShopId: creds.externalAccountId
      });
    } catch {
      await recordFailure('TOKEN_REFRESH_FAILED');
      throw new PortalValidationError(401, 'INTEGRATION_RECONNECT_REQUIRED', 'Não foi possível renovar a autorização. Reconecte o parceiro.');
    }

    const newAccessToken = refreshed?.accessToken ?? refreshed?.access_token ?? null;
    if (typeof newAccessToken !== 'string' || !newAccessToken.length) {
      await recordFailure('TOKEN_REFRESH_FAILED');
      throw new PortalValidationError(401, 'INTEGRATION_RECONNECT_REQUIRED', 'Não foi possível renovar a autorização. Reconecte o parceiro.');
    }

    const newRefreshToken = refreshed?.refreshToken ?? refreshed?.refresh_token ?? null;
    const sealedAccess = await sealIntegrationSecret(newAccessToken, aad, env);
    const sealedRefresh = typeof newRefreshToken === 'string' && newRefreshToken.length > 0
      ? await sealIntegrationSecret(newRefreshToken, aad, env)
      : null;
    const newExpiresAt = resolveExpiresAt(refreshed, nowFn());

    await store.rotateSiteIntegrationCredentials(
      {
        integrationId: creds.integrationId,
        oldAccessCiphertext: creds.accessTokenCiphertext,
        newAccessCiphertext: sealedAccess.ciphertext,
        newRefreshCiphertext: sealedRefresh?.ciphertext ?? null,
        newKeyVersion: sealedAccess.keyVersion,
        newExpiresAt
      },
      { env }
    );
    accessToken = newAccessToken;
  }

  let catalog;
  try {
    const rawCatalog = await adapter.fetchCatalog({
      env,
      siteId: route.siteId,
      provider,
      accessToken,
      merchantId: creds.externalAccountId,
      appShopId: creds.externalAccountId,
      storeUrl: creds.storeUrl
    });
    catalog = typeof adapter.normalizeCatalog === 'function' && (preview || !Array.isArray(rawCatalog?.categories))
      ? adapter.normalizeCatalog(rawCatalog, {
          merchantId: creds.externalAccountId,
          storeUrl: creds.storeUrl,
          syncedAt: new Date(nowFn()).toISOString()
        })
      : rawCatalog;
  } catch (error) {
    if (isAuthError(error)) {
      await recordFailure('TOKEN_INVALID');
      throw new PortalValidationError(401, 'INTEGRATION_RECONNECT_REQUIRED', 'Autorização rejeitada pelo parceiro. Reconecte a conta.');
    }
    if (isRateLimitError(error)) {
      await recordFailure('RATE_LIMITED');
      throw new PortalValidationError(429, 'INTEGRATION_RATE_LIMITED', 'Limite temporário do parceiro atingido. Tente novamente em instantes.');
    }
    await recordFailure(sanitizeErrorCode(error, 'CATALOG_FETCH_FAILED'));
    throw new PortalValidationError(502, 'INTEGRATION_SYNC_FAILED', 'Não foi possível sincronizar o catálogo do parceiro agora.');
  }

  if (preview) {
    const categories = (catalog?.categories ?? []).map(category => ({
      id: category.externalCategoryId,
      name: category.name,
      items: (category.items ?? []).map(item => ({
        id: item.externalItemId || item.id,
        name: item.name,
        description: item.description,
        priceCents: item.priceCents,
        active: item.active,
        sizes: item.sizes?.map(({ id, label, priceCents }) => ({ id, label, priceCents })),
        halfAndHalf: item.halfAndHalf,
        extras: item.extras && {
          label: item.extras.label,
          choices: item.extras.choices.map(({ id, label, priceCents, prices }) => ({ id, label, priceCents, prices }))
        }
      }))
    }));
    return deps.respond(200, { provider, merchantId: creds.externalAccountId, categories }, NO_STORE);
  }

  let syncResult = {
    itemsImported: 0,
    itemsUpdated: 0,
    itemsSkipped: 0,
    warningsCount: Array.isArray(catalog?.warnings) ? catalog.warnings.length : 0,
    summary: null
  };

  if (typeof deps?.catalogSync === 'function') {
    try {
      const outcome = await deps.catalogSync({
        siteId: route.siteId,
        provider,
        integration: {
          id: creds.integrationId,
          externalAccountId: creds.externalAccountId,
          merchantName: creds.merchantName,
          storeUrl: creds.storeUrl
        },
        catalog,
        user,
        store,
        env
      });
      if (outcome && typeof outcome === 'object') {
        syncResult = {
          itemsImported: Number(outcome.itemsImported ?? 0),
          itemsUpdated: Number(outcome.itemsUpdated ?? 0),
          itemsSkipped: Number(outcome.itemsSkipped ?? 0),
          warningsCount: Number(outcome.warningsCount ?? syncResult.warningsCount),
          summary: outcome.summary ?? null
        };
      }
    } catch (error) {
      await recordFailure(sanitizeErrorCode(error, 'CATALOG_SYNC_FAILED'));
      throw new PortalValidationError(502, 'INTEGRATION_SYNC_FAILED', 'Falha ao reconciliar o catálogo com o rascunho.');
    }
  } else if (Array.isArray(catalog?.categories)) {
    const count = catalog.categories.reduce(
      (total, category) => total + (Array.isArray(category?.items) ? category.items.length : 0),
      0
    );
    syncResult.itemsSkipped = count;
  }

  const syncStatus = syncResult.warningsCount > 0 ? 'partial' : 'succeeded';
  const syncLog = await store.recordSiteIntegrationSync(
    {
      siteId: route.siteId,
      provider,
      integrationId: creds.integrationId,
      mode: 'official_oauth',
      status: syncStatus,
      itemsImported: syncResult.itemsImported,
      itemsUpdated: syncResult.itemsUpdated,
      itemsSkipped: syncResult.itemsSkipped,
      warningsCount: syncResult.warningsCount,
      errorCode: null,
      triggeredBy: user.id,
      startedAt,
      finishedAt: new Date(nowFn()).toISOString()
    },
    { env }
  );

  return deps.respond(
    200,
    {
      provider,
      published: false,
      syncLog,
      summary: syncResult.summary
    },
    NO_STORE
  );
}

/**
 * Despacha as rotas de integrações externas.
 * `deps`: `resolveUser`, `respond`, `guardMutation`, `readJson`, `portalOrigin`,
 * `registry`, `adapterFor`, `catalogSync`, `now`.
 */
export async function handleIntegrationRoute({ route, request, url, method, store, env = {}, ctx = {}, deps = {} }) {
  const fullDeps = {
    respond: defaultRespond,
    ...deps
  };
  if (typeof store?.readSiteIntegrations !== 'function') {
    throw siteIntegrationUnavailableError();
  }
  if (route?.kind === 'site_list') {
    return handleList({ route, method, store, env, deps: fullDeps });
  }
  if (route?.kind === 'oauth_callback') {
    return handleGlobalOAuthCallback({ route, url, method, store, env, deps: fullDeps });
  }
  if (route?.kind === 'site_action') {
    if (route.action === 'connect') return handleConnect({ route, request, url, method, store, env, deps: fullDeps });
    if (route.action === 'callback') return handleSiteCallback({ route, request, url, method, store, env, deps: fullDeps });
    if (route.action === 'disconnect') return handleDisconnect({ route, request, url, method, store, env, deps: fullDeps });
    if (route.action === 'sync' || (route.action === 'preview' && route.provider === 'ifood')) return handleSync({ route, request, url, method, store, env, deps: fullDeps });
  }
  throw new PortalValidationError(404, 'NOT_FOUND', 'Rota de integração não encontrada.');
}
