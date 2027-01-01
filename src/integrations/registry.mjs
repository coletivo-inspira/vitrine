// Registro plugável de adaptadores e trava de homologação por provedor (Epic #216 / Sub-issue #218).
// Zero efeitos colaterais no escopo global (exigido por test/worker-global-scope.test.mjs).
import { hasIntegrationsKey } from './crypto.mjs';

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function normalizeProvider(provider) {
  return typeof provider === 'string' ? provider.trim().toLowerCase() : '';
}

function hasProviderCredentials(provider, env = {}) {
  if (provider === 'ifood') {
    return nonEmpty(env?.IFOOD_CLIENT_ID) && nonEmpty(env?.IFOOD_CLIENT_SECRET);
  }
  if (provider === 'food99') {
    const hasId = nonEmpty(env?.FOOD99_CLIENT_ID) || nonEmpty(env?.FOOD99_APP_ID);
    const hasSecret = nonEmpty(env?.FOOD99_CLIENT_SECRET) || nonEmpty(env?.FOOD99_APP_SECRET);
    return hasId && hasSecret;
  }
  return false;
}

/**
 * Indica se a integração oficial ao vivo está homologada e configurada neste ambiente.
 * Exige flag explícita (`true`), chave do cofre válida e credenciais do aplicativo.
 */
export function isProviderLiveEnabled(provider, env = {}) {
  const id = normalizeProvider(provider);
  if (id === 'ifood') {
    return env?.IFOOD_INTEGRATION_ENABLED === 'true'
      && hasIntegrationsKey(env)
      && hasProviderCredentials('ifood', env);
  }
  if (id === 'food99') {
    return env?.FOOD99_INTEGRATION_ENABLED === 'true'
      && hasIntegrationsKey(env)
      && hasProviderCredentials('food99', env);
  }
  return false;
}

/** Registro em memória de adaptadores de integração indexados por `provider`. */
export function createIntegrationRegistry(adapters = []) {
  const map = new Map();

  function register(adapter) {
    const provider = normalizeProvider(adapter?.provider);
    if (!provider) {
      throw new Error('Adaptador de integração inválido: campo provider obrigatório.');
    }
    map.set(provider, adapter);
    return registry;
  }

  const registry = {
    register,
    get(provider) {
      return map.get(normalizeProvider(provider)) ?? null;
    },
    has(provider) {
      return map.has(normalizeProvider(provider));
    },
    list() {
      return [...map.values()];
    }
  };

  for (const adapter of Array.isArray(adapters) ? adapters : []) {
    register(adapter);
  }

  return registry;
}
