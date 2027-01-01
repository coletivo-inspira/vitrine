// Cofre criptográfico das integrações externas (Epic #216 / Sub-issue #218).
// Usa exclusivamente Web Crypto API (HKDF SHA-256 + AES-GCM 256 bits, IV de 12 bytes).
// Formato persistido: v1.<ivBase64Url>.<cifraBase64Url>. Zero efeitos colaterais no topo.
export const INTEGRATIONS_KEY_ENV = 'INTEGRATIONS_ENCRYPTION_KEY';
export const INTEGRATIONS_PREVIOUS_KEY_ENV = 'INTEGRATIONS_ENCRYPTION_KEY_PREVIOUS';
export const INTEGRATIONS_KEY_VERSION_ENV = 'INTEGRATIONS_KEY_VERSION';

const MIN_KEY_LENGTH = 32;
const HKDF_SALT = 'vitrine-site-integrations';
const HKDF_INFO = 'integration-secret-v1';
const CIPHERTEXT_PATTERN = /^v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;
const utf8 = new TextEncoder();

function validKey(value) {
  return typeof value === 'string' && value.length >= MIN_KEY_LENGTH;
}

function toHex(bytes) {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const clean = String(text ?? '');
  if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new Error('INTEGRATION_SECRET_UNREADABLE');
  const padded = clean.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (clean.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

function buildAad(context) {
  const siteId = typeof context?.siteId === 'string' ? context.siteId.trim() : '';
  const provider = typeof context?.provider === 'string' ? context.provider.trim() : '';
  const externalAccountId = typeof context?.externalAccountId === 'string' ? context.externalAccountId.trim() : '';
  if (!siteId || !provider || !externalAccountId) {
    throw new Error('INTEGRATION_AAD_INVALID');
  }
  return utf8.encode(`${siteId}:${provider}:${externalAccountId}`);
}

async function deriveAesKey(envKey, usages) {
  if (!validKey(envKey)) throw new Error('INTEGRATIONS_KEY_MISSING');
  const material = await crypto.subtle.importKey('raw', utf8.encode(envKey), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8.encode(HKDF_SALT), info: utf8.encode(HKDF_INFO) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

async function encryptWithKey(plaintext, context, envKey) {
  if (typeof plaintext !== 'string' || !plaintext.length) {
    throw new Error('INTEGRATION_SECRET_INVALID');
  }
  const key = await deriveAesKey(envKey, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: buildAad(context) },
    key,
    utf8.encode(plaintext)
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(cipher)}`;
}

async function decryptWithKey(ciphertext, context, envKey) {
  const match = CIPHERTEXT_PATTERN.exec(String(ciphertext ?? ''));
  if (!match) throw new Error('INTEGRATION_SECRET_UNREADABLE');
  const aad = buildAad(context);
  const key = await deriveAesKey(envKey, ['decrypt']);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(match[1]), additionalData: aad },
      key,
      fromBase64Url(match[2])
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('INTEGRATION_SECRET_UNREADABLE');
  }
}

export function hasIntegrationsKey(env = {}) {
  return validKey(env?.[INTEGRATIONS_KEY_ENV]);
}

export function currentIntegrationsKeyVersion(env = {}) {
  const version = Number(env?.[INTEGRATIONS_KEY_VERSION_ENV] ?? 1);
  return Number.isInteger(version) && version >= 1 && version <= 32767 ? version : 1;
}

/** Cifra segredo de integração vinculando AAD a `siteId:provider:externalAccountId`. */
export async function sealIntegrationSecret(plaintext, context, env = {}) {
  return {
    ciphertext: await encryptWithKey(plaintext, context, env?.[INTEGRATIONS_KEY_ENV]),
    keyVersion: currentIntegrationsKeyVersion(env)
  };
}

/** Decifra usando a chave atual e, se houver falha e chave anterior válida, tenta a anterior. */
export async function openIntegrationSecret(ciphertext, context, env = {}) {
  if (!validKey(env?.[INTEGRATIONS_KEY_ENV])) throw new Error('INTEGRATIONS_KEY_MISSING');
  try {
    return await decryptWithKey(ciphertext, context, env[INTEGRATIONS_KEY_ENV]);
  } catch (error) {
    if (!validKey(env?.[INTEGRATIONS_PREVIOUS_KEY_ENV])) throw error;
    return decryptWithKey(ciphertext, context, env[INTEGRATIONS_PREVIOUS_KEY_ENV]);
  }
}

/** Recifra um segredo existente com a chave e versão atuais. */
export async function reencryptIntegrationSecret(ciphertext, context, env = {}) {
  const plaintext = await openIntegrationSecret(ciphertext, context, env);
  return sealIntegrationSecret(plaintext, context, env);
}

export async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest('SHA-256', utf8.encode(String(text))));
}

export function randomNonce(bytes = 32) {
  const size = Number.isInteger(bytes) && bytes >= 16 && bytes <= 128 ? bytes : 32;
  return toBase64Url(crypto.getRandomValues(new Uint8Array(size)));
}

/** Comparação em tempo constante sem vazar a posição da primeira diferença. */
export function constantTimeEqual(a, b) {
  const left = utf8.encode(String(a ?? ''));
  const right = utf8.encode(String(b ?? ''));
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0;
}
