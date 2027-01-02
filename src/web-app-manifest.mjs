export const WEB_APP_MANIFEST_CONTENT_TYPE = 'application/manifest+json; charset=utf-8';

export const BRAND_WEB_APP_ICONS = Object.freeze([
  Object.freeze({ src: '/assets/brand/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }),
  Object.freeze({ src: '/assets/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }),
  Object.freeze({ src: '/assets/brand/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }),
  Object.freeze({ src: '/assets/brand/vitrine-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' })
]);

export function shortWebAppTitle(name, fallback = 'Vitrine', maxLength = 24) {
  const cleaned = String(name ?? '')
    .replace(/\s+[—–-]\s+Vitrine(\s+Inspira)?$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= maxLength) return cleaned;
  const slice = cleaned.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(' ');
  const trimmed = lastSpace > 0 ? slice.slice(0, lastSpace) : slice;
  return trimmed.trim() || fallback;
}

export function buildMarketingWebManifest() {
  return {
    name: 'Vitrine Inspira',
    short_name: 'Vitrine',
    description: 'Seu negócio, em vitrine — um projeto do Coletivo Inspira.',
    lang: 'pt-BR',
    dir: 'ltr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#F7F7F4',
    theme_color: '#F7F7F4',
    icons: BRAND_WEB_APP_ICONS
  };
}

export function buildPortalWebManifest() {
  return {
    name: 'Painel — Vitrine Inspira',
    short_name: 'Painel',
    description: 'Painel administrativo para gerenciar suas vitrines.',
    lang: 'pt-BR',
    dir: 'ltr',
    start_url: './',
    scope: './',
    display: 'standalone',
    background_color: '#F7F7F4',
    theme_color: '#F7F7F4',
    icons: BRAND_WEB_APP_ICONS
  };
}

export function buildStorefrontWebManifest(menu, { basePath } = {}) {
  const fullName = String(menu?.name ?? '').trim() || 'Vitrine';
  const shortName = shortWebAppTitle(fullName, 'Vitrine', 15);
  const slug = String(menu?.slug ?? '').trim();
  const rootPath = basePath === '' ? '/' : `/${encodeURIComponent(slug)}`;
  return {
    name: fullName,
    short_name: shortName,
    description: String(menu?.messages?.welcomeText ?? '').trim() || 'Vitrine oficial: faça seu pedido direto no WhatsApp.',
    lang: 'pt-BR',
    dir: 'ltr',
    start_url: rootPath,
    scope: rootPath,
    display: 'standalone',
    background_color: '#F7F7F4',
    theme_color: '#F7F7F4',
    icons: BRAND_WEB_APP_ICONS
  };
}

export function serializeWebManifest(manifest) {
  return JSON.stringify(manifest, null, 2) + '\n';
}
