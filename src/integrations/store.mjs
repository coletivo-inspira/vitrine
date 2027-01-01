// Armazenamento das integrações externas por vitrine (Epic #216 / Sub-issue #218).
// Paridade entre memória (testes/ambiente sem Supabase) e PostgREST (migração
// 20270101001000_site_integrations.sql). Leituras do painel nunca retornam ciphertexts nem tokens.
import { PortalValidationError } from '../portal-validation.mjs';

const VALID_PROVIDERS = new Set(['ifood', 'food99']);
const VALID_STATUSES = new Set(['pending_authorization', 'connected', 'reconnect_required', 'disconnected', 'error']);
const VALID_CHECKOUT_MODES = new Set(['assisted_handoff', 'direct_cart']);
const VALID_SYNC_MODES = new Set(['official_oauth', 'assisted_file']);
const VALID_SYNC_STATUSES = new Set(['running', 'succeeded', 'partial', 'failed']);
const HEX_64 = /^[a-f0-9]{64}$/;
const CIPHERTEXT_RE = /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const SAFE_ERROR_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

const DOMAIN_ERRORS = Object.freeze({
  SITE_NOT_FOUND: [404, 'Vitrine não encontrada.'],
  SITE_INTEGRATION_NOT_FOUND: [404, 'Integração não encontrada.'],
  SITE_INTEGRATION_MISMATCH: [403, 'Integração não pertence a esta vitrine ou provedor.'],
  INTEGRATION_PROVIDER_INVALID: [422, 'Provedor de integração inválido.'],
  INTEGRATION_CREDENTIAL_REQUIRED: [422, 'Credencial cifrada obrigatória para conexão ativa.']
});

export function siteIntegrationDomainError(code) {
  const [status, message] = DOMAIN_ERRORS[code] ?? [];
  return status ? new PortalValidationError(status, code, message) : null;
}

export function siteIntegrationUnavailableError() {
  return new PortalValidationError(
    503,
    'INTEGRATION_UNAVAILABLE',
    'As integrações externas não estão disponíveis neste ambiente.'
  );
}

function iso(value) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.length > 0) return value;
  return null;
}

function assertProvider(provider) {
  const id = typeof provider === 'string' ? provider.trim().toLowerCase() : '';
  if (!VALID_PROVIDERS.has(id)) {
    throw siteIntegrationDomainError('INTEGRATION_PROVIDER_INVALID');
  }
  return id;
}

function assertCiphertext(value, { required = false, maxLength = 8192 } = {}) {
  if (value === null || value === undefined || value === '') {
    if (required) throw siteIntegrationDomainError('INTEGRATION_CREDENTIAL_REQUIRED');
    return null;
  }
  if (typeof value !== 'string' || value.length > maxLength || !CIPHERTEXT_RE.test(value)) {
    throw new PortalValidationError(422, 'INTEGRATION_CREDENTIAL_INVALID', 'Formato de credencial inválido.');
  }
  return value;
}

function assertSafeErrorCode(value) {
  if (!value) return null;
  const text = String(value).trim();
  return SAFE_ERROR_CODE.test(text) ? text : 'INTEGRATION_ERROR';
}

function assertValidStoreUrl(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > 500 || !value.startsWith('https://')) {
    throw new PortalValidationError(422, 'INTEGRATION_STORE_URL_INVALID', 'Informe uma URL HTTPS válida da loja.');
  }
  return value;
}

function nonNegativeInt(value) {
  const parsed = Number(value ?? 0);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

/** Adaptador em memória compatível com `sites`, `memberships` e `auditLogs` de workers/api.mjs. */
export function createMemorySiteIntegrations({
  sites = new Map(),
  memberships = [],
  auditLogs = [],
  now = () => Date.now()
} = {}) {
  const state = {
    integrations: new Map(),
    credentials: new Map(),
    oauthStates: new Map(),
    syncLogs: []
  };
  let sequence = 0;
  const nextId = (prefix) => {
    sequence += 1;
    return `${prefix}-${String(sequence).padStart(8, '0')}-0000-4000-8000-000000000000`.slice(0, 36);
  };

  function roleOf(siteId, userId) {
    if (!siteId || !userId) return null;
    const site = sites.get(siteId);
    if (!site) return null;
    if ((site.owner_user_id ?? site.ownerUserId) === userId) return 'owner';
    return memberships.find((entry) => entry.siteId === siteId && entry.userId === userId)?.role ?? null;
  }

  function requireRole(siteId, userId, roles) {
    if (!roles.includes(roleOf(siteId, userId))) {
      throw siteIntegrationDomainError('SITE_NOT_FOUND');
    }
  }

  function findIntegration(siteId, provider) {
    for (const row of state.integrations.values()) {
      if (row.siteId === siteId && row.provider === provider) return row;
    }
    return null;
  }

  function pushAudit(siteId, actor, action, entityId, summary = {}) {
    if (!actor || !Array.isArray(auditLogs)) return;
    auditLogs.push({
      siteId,
      actorUserId: actor,
      action,
      entityType: 'site_integration',
      entityId,
      summary,
      createdAt: new Date(now()).toISOString()
    });
  }

  function buildStatus(siteId) {
    const integrations = [...state.integrations.values()]
      .filter((row) => row.siteId === siteId)
      .sort((a, b) => a.provider.localeCompare(b.provider))
      .map((row) => ({
        id: row.id,
        siteId: row.siteId,
        provider: row.provider,
        externalAccountId: row.externalAccountId,
        merchantName: row.merchantName,
        storeUrl: row.storeUrl,
        status: row.status,
        statusReason: row.statusReason,
        checkoutEnabled: row.checkoutEnabled,
        checkoutMode: row.checkoutMode,
        homologated: row.homologated,
        scopes: [...row.scopes],
        connectedAt: row.connectedAt,
        lastSyncedAt: row.lastSyncedAt,
        expiresAt: row.expiresAt,
        updatedAt: row.updatedAt,
        hasCredentials: state.credentials.has(row.id)
      }));

    const syncLogs = state.syncLogs
      .filter((entry) => entry.siteId === siteId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, 20)
      .map((entry) => ({
        id: entry.id,
        integrationId: entry.integrationId,
        provider: entry.provider,
        mode: entry.mode,
        status: entry.status,
        itemsImported: entry.itemsImported,
        itemsUpdated: entry.itemsUpdated,
        itemsSkipped: entry.itemsSkipped,
        warningsCount: entry.warningsCount,
        errorCode: entry.errorCode,
        startedAt: entry.startedAt,
        finishedAt: entry.finishedAt
      }));

    return structuredClone({ siteId, integrations, syncLogs });
  }

  function disconnectInternal(siteId, provider, actor, reason = 'owner_disconnect') {
    const row = findIntegration(siteId, provider);
    if (row) {
      state.credentials.delete(row.id);
      Object.assign(row, {
        status: 'disconnected',
        statusReason: reason ?? 'owner_disconnect',
        checkoutEnabled: false,
        scopes: [],
        expiresAt: null,
        updatedAt: new Date(now()).toISOString()
      });
      pushAudit(siteId, actor, 'site_integration_disconnect', row.id, {
        provider,
        reason: reason ?? 'owner_disconnect'
      });
    }
    return buildStatus(siteId);
  }

  return {
    siteIntegrations: { ...state, roleOf },

    async readSiteIntegrations(siteId, { userId } = {}) {
      requireRole(siteId, userId, ['owner', 'admin', 'editor', 'viewer']);
      return buildStatus(siteId);
    },

    async disconnectSiteIntegration(siteId, provider, { userId } = {}) {
      requireRole(siteId, userId, ['owner', 'admin']);
      const validProvider = assertProvider(provider);
      return disconnectInternal(siteId, validProvider, userId, 'owner_disconnect');
    },

    async createIntegrationOAuthState({
      nonceHash,
      siteId,
      userId,
      provider,
      verifierCiphertext = null,
      externalHint = null,
      ttlSeconds = 600
    }) {
      if (typeof nonceHash !== 'string' || !HEX_64.test(nonceHash)) {
        throw new PortalValidationError(422, 'INTEGRATION_STATE_INVALID', 'Hash de estado inválido.');
      }
      const validProvider = assertProvider(provider);
      const safeVerifier = assertCiphertext(verifierCiphertext, { required: false, maxLength: 4096 });
      const clampedTtl = Math.min(Math.max(Number(ttlSeconds ?? 600), 60), 900);
      const current = now();
      for (const [key, item] of state.oauthStates.entries()) {
        if (item.expiresAt < current - 86_400_000) state.oauthStates.delete(key);
      }
      state.oauthStates.set(nonceHash, {
        nonceHash,
        siteId,
        userId,
        provider: validProvider,
        verifierCiphertext: safeVerifier,
        externalHint: externalHint ? String(externalHint).slice(0, 256) : null,
        expiresAt: current + clampedTtl * 1000,
        consumedAt: null,
        createdAt: new Date(current).toISOString()
      });
    },

    async consumeIntegrationOAuthState(nonceHash, { siteId = null, userId = null, provider = null } = {}) {
      if (typeof nonceHash !== 'string' || !HEX_64.test(nonceHash)) return null;
      const row = state.oauthStates.get(nonceHash);
      if (!row || row.consumedAt !== null || row.expiresAt <= now()) return null;
      if (siteId !== null && row.siteId !== siteId) return null;
      if (userId !== null && row.userId !== userId) return null;
      if (provider !== null && row.provider !== assertProvider(provider)) return null;
      row.consumedAt = new Date(now()).toISOString();
      return {
        siteId: row.siteId,
        userId: row.userId,
        provider: row.provider,
        verifierCiphertext: row.verifierCiphertext,
        externalHint: row.externalHint
      };
    },

    async upsertSiteIntegrationConnection(record = {}) {
      const provider = assertProvider(record.provider);
      const status = VALID_STATUSES.has(record.status) ? record.status : 'connected';
      const checkoutMode = VALID_CHECKOUT_MODES.has(record.checkoutMode) ? record.checkoutMode : 'assisted_handoff';
      const externalAccountId = typeof record.externalAccountId === 'string'
        ? record.externalAccountId.trim().slice(0, 128)
        : '';
      if (!externalAccountId) {
        throw new PortalValidationError(422, 'INTEGRATION_ACCOUNT_REQUIRED', 'Identificador da conta externa obrigatório.');
      }
      const storeUrl = assertValidStoreUrl(record.storeUrl);
      const accessCipher = assertCiphertext(record.accessTokenCiphertext, {
        required: status === 'connected',
        maxLength: 8192
      });
      const refreshCipher = assertCiphertext(record.refreshTokenCiphertext, {
        required: false,
        maxLength: 8192
      });
      const keyVersion = Number.isInteger(record.keyVersion) && record.keyVersion >= 1 && record.keyVersion <= 32767
        ? record.keyVersion
        : 1;

      const at = new Date(now()).toISOString();
      const existing = findIntegration(record.siteId, provider);
      const accountChanged = Boolean(existing && existing.externalAccountId !== externalAccountId);

      const row = existing ?? {
        id: nextId('sint'),
        siteId: record.siteId,
        provider,
        connectedAt: null,
        lastSyncedAt: null
      };

      Object.assign(row, {
        externalAccountId,
        merchantName: record.merchantName ? String(record.merchantName).slice(0, 160) : null,
        storeUrl,
        status,
        statusReason: record.statusReason ? assertSafeErrorCode(record.statusReason) : null,
        checkoutEnabled: record.checkoutEnabled === true,
        checkoutMode,
        homologated: record.homologated === true,
        scopes: Array.isArray(record.scopes) ? record.scopes.map(String) : [],
        connectedBy: record.actor ?? row.connectedBy ?? null,
        connectedAt: status === 'connected' ? at : row.connectedAt,
        expiresAt: iso(record.expiresAt),
        updatedAt: at
      });
      state.integrations.set(row.id, row);

      if (accountChanged) {
        state.credentials.delete(row.id);
      }

      if (accessCipher) {
        const prevCred = state.credentials.get(row.id);
        state.credentials.set(row.id, {
          integrationId: row.id,
          accessTokenCiphertext: accessCipher,
          refreshTokenCiphertext: refreshCipher ?? prevCred?.refreshTokenCiphertext ?? null,
          expiresAt: iso(record.expiresAt),
          refreshedAt: at,
          keyVersion
        });
      }

      pushAudit(
        record.siteId,
        record.actor ?? null,
        !existing ? 'site_integration_connect' : accountChanged ? 'site_integration_rebind' : 'site_integration_update',
        row.id,
        { provider, status, homologated: row.homologated }
      );

      return buildStatus(record.siteId);
    },

    async readSiteIntegrationCredentials(siteId, provider) {
      const validProvider = assertProvider(provider);
      const row = findIntegration(siteId, validProvider);
      if (!row) return null;
      const cred = state.credentials.get(row.id);
      if (!cred) return null;
      return structuredClone({
        integrationId: row.id,
        siteId: row.siteId,
        provider: row.provider,
        externalAccountId: row.externalAccountId,
        merchantName: row.merchantName,
        storeUrl: row.storeUrl,
        status: row.status,
        checkoutEnabled: row.checkoutEnabled,
        checkoutMode: row.checkoutMode,
        homologated: row.homologated,
        scopes: [...row.scopes],
        accessTokenCiphertext: cred.accessTokenCiphertext,
        refreshTokenCiphertext: cred.refreshTokenCiphertext,
        expiresAt: cred.expiresAt,
        keyVersion: cred.keyVersion
      });
    },

    async rotateSiteIntegrationCredentials({
      integrationId,
      oldAccessCiphertext,
      newAccessCiphertext,
      newRefreshCiphertext = null,
      newKeyVersion = 1,
      newExpiresAt = null
    }) {
      const safeNewAccess = assertCiphertext(newAccessCiphertext, { required: true });
      const safeNewRefresh = assertCiphertext(newRefreshCiphertext, { required: false });
      const cred = state.credentials.get(integrationId);
      if (!cred || cred.accessTokenCiphertext !== oldAccessCiphertext || cred.keyVersion > newKeyVersion) {
        return false;
      }
      const at = new Date(now()).toISOString();
      const expiresAt = iso(newExpiresAt) ?? cred.expiresAt;
      Object.assign(cred, {
        accessTokenCiphertext: safeNewAccess,
        refreshTokenCiphertext: safeNewRefresh ?? cred.refreshTokenCiphertext,
        keyVersion: newKeyVersion,
        expiresAt,
        refreshedAt: at
      });
      const row = state.integrations.get(integrationId);
      if (row) {
        row.expiresAt = expiresAt;
        if (row.status === 'reconnect_required') {
          row.status = 'connected';
          row.statusReason = null;
        }
        row.updatedAt = at;
      }
      return Boolean(row);
    },

    async recordSiteIntegrationSync(record = {}) {
      const provider = assertProvider(record.provider);
      const mode = VALID_SYNC_MODES.has(record.mode) ? record.mode : 'official_oauth';
      const status = VALID_SYNC_STATUSES.has(record.status) ? record.status : 'succeeded';
      let matchedIntegration = null;
      if (record.integrationId) {
        const candidate = state.integrations.get(record.integrationId);
        if (!candidate || candidate.siteId !== record.siteId || candidate.provider !== provider) {
          throw siteIntegrationDomainError('SITE_INTEGRATION_MISMATCH');
        }
        matchedIntegration = candidate;
      }
      const at = new Date(now()).toISOString();
      const logRow = {
        id: nextId('sync'),
        siteId: record.siteId,
        integrationId: matchedIntegration?.id ?? null,
        provider,
        mode,
        status,
        itemsImported: nonNegativeInt(record.itemsImported),
        itemsUpdated: nonNegativeInt(record.itemsUpdated),
        itemsSkipped: nonNegativeInt(record.itemsSkipped),
        warningsCount: nonNegativeInt(record.warningsCount),
        errorCode: assertSafeErrorCode(record.errorCode),
        triggeredBy: record.triggeredBy ?? null,
        startedAt: iso(record.startedAt) ?? at,
        finishedAt: status === 'running' ? null : iso(record.finishedAt) ?? at
      };
      state.syncLogs.push(logRow);
      if (matchedIntegration && (status === 'succeeded' || status === 'partial')) {
        matchedIntegration.lastSyncedAt = logRow.finishedAt ?? at;
        matchedIntegration.updatedAt = at;
      }
      return structuredClone({
        id: logRow.id,
        siteId: logRow.siteId,
        integrationId: logRow.integrationId,
        provider: logRow.provider,
        mode: logRow.mode,
        status: logRow.status,
        itemsImported: logRow.itemsImported,
        itemsUpdated: logRow.itemsUpdated,
        itemsSkipped: logRow.itemsSkipped,
        warningsCount: logRow.warningsCount,
        errorCode: logRow.errorCode,
        startedAt: logRow.startedAt,
        finishedAt: logRow.finishedAt
      });
    },

    async serviceDisconnectSiteIntegration(siteId, provider, { actor = null, reason = 'owner_disconnect' } = {}) {
      const validProvider = assertProvider(provider);
      return disconnectInternal(siteId, validProvider, actor, reason);
    }
  };
}

/**
 * Adaptador PostgREST para `20270101001000_site_integrations.sql`.
 * Aceita `{ env, fetch }` ou `{ baseUrl, fetchImpl, authHeaders }`.
 */
export function createRestSiteIntegrations({ env = {}, fetch, baseUrl, fetchImpl, authHeaders } = {}) {
  function resolveBaseUrl(callEnv) {
    const resolved = String(baseUrl ?? callEnv?.SUPABASE_URL ?? env?.SUPABASE_URL ?? '').replace(/\/+$/, '');
    if (!resolved) throw siteIntegrationUnavailableError();
    return resolved;
  }

  function resolveFetch() {
    const fn = fetchImpl ?? fetch ?? globalThis.fetch;
    if (typeof fn !== 'function') throw siteIntegrationUnavailableError();
    return fn;
  }

  function userHeaders(token, callEnv) {
    if (typeof authHeaders === 'function') {
      return { ...authHeaders(token), 'content-type': 'application/json' };
    }
    const anonKey = callEnv?.SUPABASE_ANON_KEY ?? env?.SUPABASE_ANON_KEY ?? '';
    if (!anonKey) throw siteIntegrationUnavailableError();
    return {
      apikey: anonKey,
      authorization: token ? `Bearer ${token}` : `Bearer ${anonKey}`,
      'content-type': 'application/json'
    };
  }

  function serviceHeaders(callEnv) {
    const key = callEnv?.SUPABASE_SERVICE_ROLE_KEY ?? env?.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) throw siteIntegrationUnavailableError();
    return { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  }

  async function call(name, body, headers, callEnv) {
    const response = await resolveFetch()(`${resolveBaseUrl(callEnv)}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (response.ok) return parsed;
    const message = String(parsed?.message ?? '');
    const domain = siteIntegrationDomainError(message);
    if (domain) throw domain;
    if (response.status === 404) throw siteIntegrationUnavailableError();
    if (response.status === 401 || response.status === 403) {
      throw siteIntegrationDomainError('SITE_NOT_FOUND');
    }
    throw new Error(`Falha na operação de integrações (${response.status}).`);
  }

  return {
    readSiteIntegrations: (siteId, { token, env: callEnv } = {}) =>
      call('read_site_integrations', { target_site: siteId }, userHeaders(token, callEnv), callEnv),

    disconnectSiteIntegration: (siteId, provider, { token, env: callEnv } = {}) =>
      call(
        'disconnect_site_integration',
        { target_site: siteId, target_provider: assertProvider(provider) },
        userHeaders(token, callEnv),
        callEnv
      ),

    createIntegrationOAuthState: (
      { nonceHash, siteId, userId, provider, verifierCiphertext = null, externalHint = null, ttlSeconds = 600 },
      { env: callEnv } = {}
    ) =>
      call(
        'service_create_integration_oauth_state',
        {
          target_nonce_hash: nonceHash,
          target_site: siteId,
          target_user: userId,
          target_provider: assertProvider(provider),
          target_verifier_ciphertext: verifierCiphertext,
          target_external_hint: externalHint,
          ttl_seconds: ttlSeconds
        },
        serviceHeaders(callEnv),
        callEnv
      ),

    async consumeIntegrationOAuthState(
      nonceHash,
      { siteId = null, userId = null, provider = null, env: callEnv } = {}
    ) {
      const rows = await call(
        'service_consume_integration_oauth_state',
        {
          target_nonce_hash: nonceHash,
          target_site: siteId,
          target_user: userId,
          target_provider: provider === null ? null : assertProvider(provider)
        },
        serviceHeaders(callEnv),
        callEnv
      );
      const row = Array.isArray(rows) ? rows[0] : null;
      return row
        ? {
            siteId: row.site_id,
            userId: row.user_id,
            provider: row.provider,
            verifierCiphertext: row.verifier_ciphertext ?? null,
            externalHint: row.external_hint ?? null
          }
        : null;
    },

    upsertSiteIntegrationConnection: (record, { env: callEnv } = {}) =>
      call(
        'service_upsert_site_integration_connection',
        {
          target_site: record.siteId,
          actor: record.actor ?? null,
          target_provider: assertProvider(record.provider),
          target_external_account_id: record.externalAccountId,
          target_merchant_name: record.merchantName ?? null,
          target_store_url: record.storeUrl ?? null,
          target_status: record.status ?? 'connected',
          target_status_reason: record.statusReason ?? null,
          target_checkout_enabled: record.checkoutEnabled === true,
          target_checkout_mode: record.checkoutMode ?? 'assisted_handoff',
          target_homologated: record.homologated === true,
          target_scopes: Array.isArray(record.scopes) ? record.scopes : [],
          target_access_token_ciphertext: record.accessTokenCiphertext ?? null,
          target_refresh_token_ciphertext: record.refreshTokenCiphertext ?? null,
          target_expires_at: iso(record.expiresAt),
          target_key_version: record.keyVersion ?? 1
        },
        serviceHeaders(callEnv),
        callEnv
      ),

    async readSiteIntegrationCredentials(siteId, provider, { env: callEnv } = {}) {
      const rows = await call(
        'service_read_site_integration_credentials',
        { target_site: siteId, target_provider: assertProvider(provider) },
        serviceHeaders(callEnv),
        callEnv
      );
      const row = Array.isArray(rows) ? rows[0] : null;
      return row
        ? {
            integrationId: row.integration_id,
            siteId: row.site_id,
            provider: row.provider,
            externalAccountId: row.external_account_id,
            merchantName: row.merchant_name ?? null,
            storeUrl: row.store_url ?? null,
            status: row.status,
            checkoutEnabled: row.checkout_enabled === true,
            checkoutMode: row.checkout_mode,
            homologated: row.homologated === true,
            scopes: Array.isArray(row.scopes) ? row.scopes : [],
            accessTokenCiphertext: row.access_token_ciphertext,
            refreshTokenCiphertext: row.refresh_token_ciphertext ?? null,
            expiresAt: row.expires_at ?? null,
            keyVersion: row.key_version ?? 1
          }
        : null;
    },

    async rotateSiteIntegrationCredentials(
      {
        integrationId,
        oldAccessCiphertext,
        newAccessCiphertext,
        newRefreshCiphertext = null,
        newKeyVersion = 1,
        newExpiresAt = null
      },
      { env: callEnv } = {}
    ) {
      const result = await call(
        'service_rotate_site_integration_credentials',
        {
          target_integration: integrationId,
          old_access_ciphertext: oldAccessCiphertext,
          new_access_ciphertext: newAccessCiphertext,
          new_refresh_ciphertext: newRefreshCiphertext,
          new_key_version: newKeyVersion,
          new_expires_at: iso(newExpiresAt)
        },
        serviceHeaders(callEnv),
        callEnv
      );
      return result === true;
    },

    recordSiteIntegrationSync: (record, { env: callEnv } = {}) =>
      call(
        'service_record_site_integration_sync',
        {
          target_site: record.siteId,
          target_provider: assertProvider(record.provider),
          target_integration: record.integrationId ?? null,
          target_mode: record.mode ?? 'official_oauth',
          target_status: record.status ?? 'succeeded',
          target_items_imported: nonNegativeInt(record.itemsImported),
          target_items_updated: nonNegativeInt(record.itemsUpdated),
          target_items_skipped: nonNegativeInt(record.itemsSkipped),
          target_warnings_count: nonNegativeInt(record.warningsCount),
          target_error_code: assertSafeErrorCode(record.errorCode),
          target_triggered_by: record.triggeredBy ?? null,
          target_started_at: iso(record.startedAt),
          target_finished_at: iso(record.finishedAt)
        },
        serviceHeaders(callEnv),
        callEnv
      ),

    serviceDisconnectSiteIntegration: (
      siteId,
      provider,
      { actor = null, reason = 'owner_disconnect', env: callEnv } = {}
    ) =>
      call(
        'service_disconnect_site_integration',
        {
          target_site: siteId,
          target_provider: assertProvider(provider),
          actor,
          target_reason: reason
        },
        serviceHeaders(callEnv),
        callEnv
      )
  };
}
