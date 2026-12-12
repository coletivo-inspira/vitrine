import { createAuthAdapter } from './auth-adapter.portal.mjs';

const marker = 'vitrine:coletivo:pending';

function portalAdapter(config) {
  if (!config?.coletivoEnabled || config.PORTAL_ORIGIN !== window.location.origin) {
    throw new Error('Login do Coletivo indisponível neste endereço.');
  }
  return createAuthAdapter({
    mode: 'coletivo-sso',
    broker: 'custom:coletivo',
    projectId: 'vitrine-portal',
    gatewayUrl: 'https://auth.inspira.dev.br/',
    redirectUri: config.PORTAL_ORIGIN + '/',
    supabaseUrl: config.supabaseUrl,
    supabaseAnonKey: config.publishableKey
  });
}

export function hasColetivoCallback() {
  const query = new URL(window.location.href).searchParams;
  return (query.has('code') || query.has('error')) && window.sessionStorage.getItem(marker) === '1';
}

export async function startColetivo(config) {
  const adapter = portalAdapter(config);
  window.sessionStorage.removeItem('pkce_verifier');
  window.sessionStorage.setItem(marker, '1');
  try {
    await adapter.signIn({ method: 'google' });
  } catch (error) {
    window.sessionStorage.removeItem(marker);
    throw error;
  }
}

export function cancelColetivo() {
  window.sessionStorage.removeItem(marker);
}

export async function finishColetivo(config) {
  if (!hasColetivoCallback()) throw new Error('Retorno inesperado.');
  cancelColetivo();
  try {
    const adapter = portalAdapter(config);
    const local = await adapter.handleCallback();
    if (!local?.accessToken) throw new Error('Sessão ausente.');
    const response = await fetch('/api/auth/session', {
      method: 'POST', redirect: 'error', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken: local.accessToken })
    });
    const data = response.ok && await response.json();
    if (!data?.authenticated || data.user?.id !== local.user.id) throw new Error('Sessão inválida.');
    window.sessionStorage.removeItem('portal_local_authenticated');
  } finally {
    if (window.location.search) window.history.replaceState(null, '', '/');
  }
}
