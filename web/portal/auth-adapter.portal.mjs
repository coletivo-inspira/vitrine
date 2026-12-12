// @coletivo/auth-adapter · build do portal. Fonte em coletivo-inspira/coletivo-auth-kit.

// src/factory.ts
function endpoint(value) {
  const url = new URL(value ?? "");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:") || url.username || url.password || url.href !== url.origin + url.pathname || url.href !== value && url.origin !== value)
    throw Error("Use uma URL HTTPS can\xF4nica, sem par\xE2metros.");
}
function checkPublicKey(key = "") {
  if (/^sb_publishable_[\w-]+$/.test(key)) return;
  const parts = key.split(".");
  if (parts.length !== 3 || JSON.parse(atob(parts[1].replaceAll("-", "+").replaceAll("_", "/"))).role !== "anon")
    throw Error("Use uma chave p\xFAblica do Supabase.");
}
function factory(providers) {
  return (config) => {
    if (!/^[\w.-]{1,100}$/.test(config.projectId || "")) throw Error("projectId inv\xE1lido");
    endpoint(config.redirectUri);
    if (config.mode === "coletivo-sso") {
      endpoint(config.gatewayUrl);
      if (config.supabaseUrl) endpoint(config.supabaseUrl);
    } else if (config.mode === "supabase-isolated") {
      endpoint(config.supabaseUrl);
      checkPublicKey(config.supabaseAnonKey);
    } else throw Error("Modo inv\xE1lido");
    if (config.broker !== void 0) {
      if (config.broker !== "custom:coletivo" || config.mode !== "coletivo-sso")
        throw Error("Broker inv\xE1lido");
      endpoint(config.supabaseUrl);
      checkPublicKey(config.supabaseAnonKey);
    }
    const methods = [...config.methods ?? ["google", "magic_link"]];
    if (!methods.length || methods.some((m) => !["google", "magic_link", "password"].includes(m)))
      throw Error("M\xE9todos inv\xE1lidos");
    const adapter = providers[config.mode]({ ...config, methods });
    const signIn = adapter.signIn;
    adapter.signIn = async (options) => {
      if (!methods.includes(options.method)) throw Error("M\xE9todo desabilitado");
      return signIn(options);
    };
    return adapter;
  };
}

// src/utils/pkce.ts
function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
function randomToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}
async function challenge(verifier) {
  return base64url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))
  );
}

// src/utils/callback.ts
function checkOrigin(redirectUri) {
  if (new URL(redirectUri).origin !== window.location.origin)
    throw Error("Origem do callback inv\xE1lida");
}
function callback(redirectUri) {
  checkOrigin(redirectUri);
  const url = new URL(window.location.href);
  const query = url.searchParams;
  if (!query.has("code") && !query.has("error")) return null;
  if (url.origin + url.pathname !== new URL(redirectUri).href) throw Error("Callback inv\xE1lido");
  window.history.replaceState(null, "", redirectUri);
  if (query.getAll("code").length > 1 || query.getAll("state").length > 1 || url.hash)
    throw Error("Callback amb\xEDguo");
  return query;
}

// src/providers/broker.ts
function broker({
  supabaseUrl,
  supabaseAnonKey,
  projectId,
  redirectUri
}) {
  const key = "coletivo:broker:" + projectId + ":" + supabaseUrl + ":" + redirectUri;
  let session = null;
  const listeners = /* @__PURE__ */ new Set();
  function update(value) {
    session = value;
    for (const listener of listeners) listener(value);
    return value;
  }
  function read() {
    return session && session.expiresAt <= Date.now() / 1e3 ? update(null) : session;
  }
  return {
    async init() {
      return read();
    },
    async signIn() {
      checkOrigin(redirectUri);
      const verifier = randomToken();
      const endpoint2 = new URL("/auth/v1/authorize", supabaseUrl);
      endpoint2.search = new URLSearchParams({
        provider: "custom:coletivo",
        redirect_to: redirectUri,
        code_challenge_method: "s256",
        code_challenge: await challenge(verifier)
      }).toString();
      window.sessionStorage.setItem(
        key,
        JSON.stringify({ verifier, expires: Date.now() + 9e5 })
      );
      window.location.assign(endpoint2.href);
    },
    async handleCallback() {
      const params = callback(redirectUri);
      if (!params) return read();
      const pending = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
      window.sessionStorage.removeItem(key);
      if (!pending || pending.expires <= Date.now() || !params.get("code") || params.has("error"))
        throw Error("Autoriza\xE7\xE3o recusada");
      const response = await fetch(new URL("/auth/v1/token?grant_type=pkce", supabaseUrl), {
        method: "POST",
        headers: { apikey: supabaseAnonKey, "Content-Type": "application/json" },
        credentials: "omit",
        redirect: "error",
        body: JSON.stringify({ auth_code: params.get("code"), code_verifier: pending.verifier })
      });
      if (!response.ok) throw Error("Login expirado");
      const data = await response.json();
      const expiresAt = data.expires_at ?? Math.floor(Date.now() / 1e3) + data.expires_in;
      if (!data.access_token || !data.user?.id || !(expiresAt > Date.now() / 1e3))
        throw Error("Sess\xE3o inv\xE1lida");
      return update({
        accessToken: data.access_token,
        expiresAt,
        user: {
          id: data.user.id,
          email: data.user.email ?? null,
          name: data.user.user_metadata?.full_name ?? null,
          avatarUrl: null,
          provider: "custom:coletivo"
        }
      });
    },
    async signOut() {
      window.sessionStorage.removeItem(key);
      update(null);
    },
    async getAccessToken() {
      return read()?.accessToken ?? null;
    },
    async getCurrentUser() {
      return read()?.user ?? null;
    },
    onAuthChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    }
  };
}

// src/portal.ts
var unsupported = () => {
  throw Error("Use o pacote completo para outro provedor.");
};
var createAuthAdapter = factory({
  "coletivo-sso": (config) => config.broker ? broker(config) : unsupported(),
  "supabase-isolated": unsupported
});
export {
  createAuthAdapter
};
