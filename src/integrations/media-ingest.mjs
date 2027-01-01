// Ingestão segura de imagens externas para armazenamento próprio em WebP (ADR 0011).
// Módulo compatível com Cloudflare Workers: zero timers, fetch ou aleatórios no escopo global.

import { PROVIDER_CAPABILITIES } from './contracts.mjs';

export const DEFAULT_ALLOWED_IMAGE_HOST_SUFFIXES = Object.freeze([
  ...new Set([
    ...(PROVIDER_CAPABILITIES.ifood?.allowedImageHostSuffixes ?? []),
    ...(PROVIDER_CAPABILITIES.food99?.allowedImageHostSuffixes ?? [])
  ])
]);

export const ALLOWED_IMAGE_CONTENT_TYPES = Object.freeze([
  'image/webp',
  'image/jpeg',
  'image/png'
]);

export const DEFAULT_MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024;
export const DEFAULT_MAX_WEBP_BYTES = 204800; // 200 KiB conforme ADR 0011
export const DEFAULT_MEDIA_TIMEOUT_MS = 5000;
export const MAX_IMAGE_REDIRECTS = 3;

const MAX_URL_LENGTH = 2048;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNSAFE_URL_CHARS = /[\s\u0000-\u001f\u007f\\]/;
const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOST_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SAFE_PATH_SEGMENT_PATTERN = /^[a-z0-9][a-z0-9._-]{0,48}$/;

function normalizeSuffixes(allowedHostSuffixes) {
  const source = allowedHostSuffixes === undefined
    ? DEFAULT_ALLOWED_IMAGE_HOST_SUFFIXES
    : allowedHostSuffixes;
  if (!Array.isArray(source)) return [];
  const normalized = [];
  for (const entry of source) {
    if (typeof entry !== 'string') continue;
    const cleaned = entry.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
    if (cleaned && cleaned.includes('.') && !cleaned.includes('..')) {
      normalized.push(cleaned);
    }
  }
  return normalized;
}

function isPrivateOrReservedIpv4(host) {
  const match = host.match(IPV4_PATTERN);
  if (!match) return false;
  const octets = match.slice(1).map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return true;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  // Bloqueia qualquer IP literal IPv4 mesmo público para evitar bypass por DNS/allowlist.
  return true;
}

function isBlockedIpv6Literal(host) {
  const unbracketed = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!unbracketed.includes(':')) return false;
  // Inclui ::1, fc00::/7, fe80::/10, mapeamento ::ffff: e qualquer literal IPv6.
  return true;
}

function isBlockedLocalHostname(host) {
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === 'local' || host.endsWith('.local')) return true;
  if (host === 'internal' || host.endsWith('.internal')) return true;
  if (host.endsWith('.localdomain') || host.endsWith('.home.arpa')) return true;
  return false;
}

function isValidDomainName(host) {
  if (!host || host.length > 253 || host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
    return false;
  }
  const labels = host.split('.');
  return labels.length >= 2 && labels.every((label) => HOST_LABEL_PATTERN.test(label));
}

function matchesHostSuffix(host, suffixes) {
  return suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function urlFail(code, message) {
  return { ok: false, url: null, hostname: null, code, message };
}

/**
 * Valida uma URL de imagem externa contra SSRF e allowlist estrita de domínios.
 */
export function validateExternalImageUrl(rawUrl, allowedHostSuffixes) {
  if (typeof rawUrl !== 'string') {
    return urlFail('INVALID_IMAGE_URL', 'Endereço de imagem ausente ou inválido.');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || UNSAFE_URL_CHARS.test(trimmed)) {
    return urlFail('INVALID_IMAGE_URL', 'Endereço de imagem inválido ou com caracteres não permitidos.');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return urlFail('INVALID_IMAGE_URL', 'Não foi possível interpretar o endereço da imagem.');
  }

  if (parsed.protocol !== 'https:') {
    return urlFail('INSECURE_PROTOCOL', 'Apenas URLs HTTPS são permitidas para importar imagens.');
  }

  const authority = trimmed.slice('https://'.length).split(/[/?#]/, 1)[0];
  if (parsed.username || parsed.password || authority.includes('@')) {
    return urlFail('URL_CREDENTIALS_FORBIDDEN', 'URLs de imagem não podem conter usuário ou senha.');
  }
  if (parsed.port || (authority.includes(':') && !authority.startsWith('['))) {
    return urlFail('CUSTOM_PORT_FORBIDDEN', 'URLs de imagem com porta customizada não são permitidas.');
  }

  const rawHost = parsed.hostname.toLowerCase();
  if (!rawHost || rawHost.endsWith('.') || rawHost.includes('..')) {
    return urlFail('SSRF_BLOCKED_HOST', 'Host de imagem inválido ou bloqueado pela política de segurança.');
  }
  if (isBlockedIpv6Literal(rawHost) || isPrivateOrReservedIpv4(rawHost) || isBlockedLocalHostname(rawHost)) {
    return urlFail('SSRF_BLOCKED_HOST', 'Endereço de rede local, interno ou IP literal foi bloqueado.');
  }
  if (!isValidDomainName(rawHost)) {
    return urlFail('SSRF_BLOCKED_HOST', 'Nome de domínio da imagem inválido.');
  }

  const suffixes = normalizeSuffixes(allowedHostSuffixes);
  if (suffixes.length === 0 || !matchesHostSuffix(rawHost, suffixes)) {
    return urlFail('HOST_NOT_ALLOWED', 'O domínio da imagem não pertence à lista oficial permitida do parceiro.');
  }

  return { ok: true, url: parsed.href, hostname: rawHost, code: null, message: null };
}

function normalizeContentType(headerValue) {
  if (typeof headerValue !== 'string') return '';
  return headerValue.split(';', 1)[0].trim().toLowerCase();
}

function isWebpBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12) return false;
  return (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 // WEBP
  );
}

function isJpegBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 3) return false;
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function isPngBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 8) return false;
  return (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  );
}

function matchesDeclaredImageType(bytes, contentType) {
  if (contentType === 'image/webp') return isWebpBytes(bytes);
  if (contentType === 'image/jpeg') return isJpegBytes(bytes);
  if (contentType === 'image/png') return isPngBytes(bytes);
  return false;
}

function sanitizeItemIdSegment(rawItemId) {
  const base = String(rawItemId ?? 'item')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/^[^a-z0-9]+|[-_.]+$/g, '')
    .slice(0, 40)
    .replace(/[-_.]+$/g, '');
  return SAFE_PATH_SEGMENT_PATTERN.test(base) ? base : 'item';
}

async function sha256ShortHex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle?.digest) {
    throw new Error('Web Crypto API indisponível para calcular hash da imagem.');
  }
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readLimitedBytes(response, maxBytes, race) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.().catch(() => {});
    return { ok: false, code: 'IMAGE_DOWNLOAD_TOO_LARGE', message: 'A imagem externa excede o limite de tamanho para download.' };
  }
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await race(reader.read());
      if (done) break;
      const chunk = value instanceof Uint8Array
        ? value
        : value instanceof ArrayBuffer
          ? new Uint8Array(value)
          : new Uint8Array(0);
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel?.().catch(() => {});
        return { ok: false, code: 'IMAGE_DOWNLOAD_TOO_LARGE', message: 'A imagem externa excede o limite de tamanho para download.' };
      }
      chunks.push(chunk);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, bytes: merged };
  }
  if (typeof response.arrayBuffer === 'function') {
    const buffer = await race(response.arrayBuffer());
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength > maxBytes) {
      return { ok: false, code: 'IMAGE_DOWNLOAD_TOO_LARGE', message: 'A imagem externa excede o limite de tamanho para download.' };
    }
    return { ok: true, bytes };
  }
  return { ok: false, code: 'IMAGE_EMPTY', message: 'O servidor externo respondeu sem conteúdo de imagem.' };
}

function normalizeReturnedStorageUrl(rawStored, forbiddenExternalSuffixes) {
  if (typeof rawStored !== 'string') return null;
  const value = rawStored.trim();
  if (!value || value.length > MAX_URL_LENGTH || UNSAFE_URL_CHARS.test(value)) return null;
  // Caminho relativo próprio (compatível diretamente com img-src 'self').
  if (value.startsWith('/') && !value.startsWith('//') && !value.includes('..')) {
    return value;
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (isBlockedIpv6Literal(host) || isPrivateOrReservedIpv4(host) || isBlockedLocalHostname(host)) {
    return null;
  }
  if (matchesHostSuffix(host, forbiddenExternalSuffixes)) {
    return null;
  }
  return parsed.href;
}

function warningResult(code, message) {
  return { ok: false, imageUrl: null, warning: { code, message } };
}

/**
 * Baixa, valida (anti-SSRF, content-type, magic bytes, WebP <= 200 KB) e grava imagem
 * no armazenamento próprio da vitrine sem interromper a importação em caso de falha.
 */
export async function ingestExternalImage({
  url,
  provider = '',
  siteId,
  itemId = 'item',
  allowedHostSuffixes,
  fetchImpl = globalThis.fetch,
  storageAdapter,
  maxDownloadBytes = DEFAULT_MAX_DOWNLOAD_BYTES,
  maxWebpBytes = DEFAULT_MAX_WEBP_BYTES,
  timeoutMs = DEFAULT_MEDIA_TIMEOUT_MS,
  convertToWebp
} = {}) {
  const providerSuffixes = provider && PROVIDER_CAPABILITIES[provider]?.allowedImageHostSuffixes?.length
    ? PROVIDER_CAPABILITIES[provider].allowedImageHostSuffixes
    : undefined;
  const effectiveSuffixes = normalizeSuffixes(allowedHostSuffixes ?? providerSuffixes);
  const initialCheck = validateExternalImageUrl(url, effectiveSuffixes);
  if (!initialCheck.ok) {
    return warningResult(initialCheck.code, initialCheck.message);
  }

  if (typeof siteId !== 'string' || !UUID_PATTERN.test(siteId.trim())) {
    return warningResult('INVALID_SITE_ID', 'Identificador da vitrine inválido para gravar a imagem.');
  }
  if (typeof storageAdapter?.put !== 'function') {
    return warningResult('MEDIA_STORAGE_UNAVAILABLE', 'Armazenamento próprio de imagens indisponível no momento.');
  }
  if (typeof fetchImpl !== 'function') {
    return warningResult('MEDIA_FETCH_UNAVAILABLE', 'Cliente HTTP indisponível para baixar a imagem externa.');
  }

  const normalizedSiteId = siteId.trim().toLowerCase();
  const safeItemId = sanitizeItemIdSegment(itemId);
  const controller = new AbortController();
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('MEDIA_TIMEOUT'));
    }, timeoutMs);
  });
  timeoutPromise.catch(() => {});
  const race = (promise) => Promise.race([promise, timeoutPromise]);

  try {
    let target = initialCheck.url;
    let finalResponse = null;

    for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop += 1) {
      const response = await race(fetchImpl(target, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          accept: ALLOWED_IMAGE_CONTENT_TYPES.join(', '),
          'user-agent': 'VitrineInspira-Midia/1.0'
        }
      }));

      if (response?.url) {
        const responseCheck = validateExternalImageUrl(response.url, effectiveSuffixes);
        if (!responseCheck.ok) {
          await response.body?.cancel?.().catch(() => {});
          return warningResult('IMAGE_REDIRECT_REFUSED', 'A imagem redirecionou para fora dos domínios permitidos.');
        }
      }

      const isRedirect = response?.type === 'opaqueredirect' || (response?.status >= 300 && response?.status < 400);
      if (isRedirect) {
        const location = response?.headers?.get?.('location');
        await response?.body?.cancel?.().catch(() => {});
        if (!location || hop >= MAX_IMAGE_REDIRECTS) {
          return warningResult('IMAGE_REDIRECT_REFUSED', 'Redirecionamento da imagem recusado por segurança.');
        }
        let nextUrl;
        try {
          nextUrl = new URL(location, target).href;
        } catch {
          return warningResult('IMAGE_REDIRECT_REFUSED', 'Destino de redirecionamento inválido para a imagem.');
        }
        const nextCheck = validateExternalImageUrl(nextUrl, effectiveSuffixes);
        if (!nextCheck.ok) {
          return warningResult('IMAGE_REDIRECT_REFUSED', nextCheck.message);
        }
        target = nextCheck.url;
        continue;
      }

      finalResponse = response;
      break;
    }

    if (!finalResponse || finalResponse.status !== 200) {
      await finalResponse?.body?.cancel?.().catch(() => {});
      return warningResult('IMAGE_DOWNLOAD_FAILED', 'Não foi possível baixar a imagem do parceiro.');
    }

    const contentType = normalizeContentType(finalResponse.headers?.get?.('content-type') ?? '');
    if (!ALLOWED_IMAGE_CONTENT_TYPES.includes(contentType)) {
      await finalResponse.body?.cancel?.().catch(() => {});
      return warningResult(
        'UNSUPPORTED_IMAGE_TYPE',
        'Tipo de arquivo de imagem não permitido. Use WebP, JPEG ou PNG.'
      );
    }

    const readResult = await readLimitedBytes(finalResponse, maxDownloadBytes, race);
    if (!readResult.ok) {
      return warningResult(readResult.code, readResult.message);
    }

    let finalBytes = readResult.bytes;
    if (finalBytes.byteLength === 0) {
      return warningResult('IMAGE_EMPTY', 'O arquivo de imagem baixado está vazio.');
    }
    if (!matchesDeclaredImageType(finalBytes, contentType)) {
      return warningResult(
        'IMAGE_SIGNATURE_MISMATCH',
        'O conteúdo da imagem não corresponde ao formato declarado.'
      );
    }

    if (contentType !== 'image/webp') {
      if (typeof convertToWebp !== 'function') {
        return warningResult(
          'IMAGE_NOT_WEBP',
          'A imagem externa não está em WebP e não há conversor configurado; envie a foto em WebP pelo painel.'
        );
      }
      let converted;
      try {
        converted = await race(convertToWebp(finalBytes, {
          contentType,
          maxWebpBytes,
          provider,
          itemId: safeItemId
        }));
      } catch {
        return warningResult(
          'IMAGE_CONVERSION_FAILED',
          'Falha ao converter a imagem externa para WebP.'
        );
      }
      const convertedBytes = converted instanceof Uint8Array
        ? converted
        : converted instanceof ArrayBuffer
          ? new Uint8Array(converted)
          : null;
      if (!convertedBytes || !isWebpBytes(convertedBytes)) {
        return warningResult(
          'IMAGE_CONVERSION_FAILED',
          'O conversor não devolveu uma imagem WebP válida.'
        );
      }
      finalBytes = convertedBytes;
    }

    if (finalBytes.byteLength > maxWebpBytes) {
      return warningResult(
        'IMAGE_TOO_LARGE',
        `A imagem em WebP excede o limite de ${Math.round(maxWebpBytes / 1024)} KB (ADR 0011).`
      );
    }

    const sha256 = await sha256ShortHex(finalBytes);
    const objectKey = `${normalizedSiteId}/${safeItemId}-${sha256.slice(0, 8)}.webp`;
    const putResult = await storageAdapter.put(objectKey, finalBytes);
    const rawStoredUrl = typeof putResult === 'string' ? putResult : putResult?.url;
    const forbiddenSuffixes = Array.from(new Set([...DEFAULT_ALLOWED_IMAGE_HOST_SUFFIXES, ...effectiveSuffixes]));
    const ownUrl = normalizeReturnedStorageUrl(rawStoredUrl, forbiddenSuffixes);
    if (!ownUrl) {
      return warningResult(
        'MEDIA_UPLOAD_FAILED',
        'O armazenamento não devolveu um endereço próprio seguro para a imagem WebP.'
      );
    }

    return {
      ok: true,
      imageUrl: ownUrl,
      path: objectKey,
      bytes: finalBytes.byteLength,
      contentType: 'image/webp',
      sha256,
      warning: null
    };
  } catch (error) {
    if (controller.signal.aborted || error?.message === 'MEDIA_TIMEOUT' || error?.name === 'AbortError') {
      return warningResult('IMAGE_TIMEOUT', 'O download da imagem externa excedeu o tempo limite.');
    }
    return warningResult('IMAGE_INGEST_ERROR', 'Falha ao importar a imagem externa; o item pode continuar sem foto.');
  } finally {
    clearTimeout(timer);
  }
}
