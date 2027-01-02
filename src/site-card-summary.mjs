import { ALLOWED_CATALOG_TYPES, DEFAULT_TEMPLATE } from './portal-validation.mjs';
import { isStorefrontPaletteId } from '../web/assets/storefront-palettes.mjs';

const SAFE_LOCAL_COVER_PATH = /^\/[a-z0-9][a-z0-9/_.-]*$/i;
const DEFAULT_OG_PATH = '/assets/brand/og-vitrine.png';

export function sanitizeCoverUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (SAFE_LOCAL_COVER_PATH.test(trimmed)) {
    if (trimmed.includes('..')) return null;
    if (trimmed.toLowerCase() === DEFAULT_OG_PATH) return null;
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.pathname.toLowerCase() === DEFAULT_OG_PATH && !parsed.search) return null;
    return trimmed;
  } catch {
    return null;
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isActiveEntry(entry) {
  return isObject(entry) && entry.active !== false;
}

function isActiveAvailableItem(item) {
  return isActiveEntry(item) && item.available !== false;
}

function extractHeroImageUrl(content) {
  const pages = content?.structure?.pages;
  if (!Array.isArray(pages)) return null;
  const home = pages.find((page) => page?.slug === 'home');
  const sections = home?.sections;
  if (!Array.isArray(sections)) return null;
  const hero = sections.find((section) => section?.moduleCode === 'hero' && section.active !== false);
  return sanitizeCoverUrl(hero?.config?.imageUrl);
}

function extractBrandImageUrl(content) {
  const candidates = [
    content?.coverUrl,
    content?.logoUrl,
    content?.structure?.theme?.logoUrl
  ];
  for (const candidate of candidates) {
    const safe = sanitizeCoverUrl(candidate);
    if (safe) return safe;
  }
  return null;
}

function extractFirstActiveItemImageUrl(content) {
  if (Array.isArray(content?.categories)) {
    for (const category of content.categories) {
      if (!isActiveEntry(category) || !Array.isArray(category.items)) continue;
      for (const item of category.items) {
        if (!isActiveAvailableItem(item)) continue;
        const safe = sanitizeCoverUrl(item?.imageUrl);
        if (safe) return safe;
      }
    }
  }
  if (Array.isArray(content?.items)) {
    for (const item of content.items) {
      if (!isActiveAvailableItem(item)) continue;
      const safe = sanitizeCoverUrl(item?.imageUrl);
      if (safe) return safe;
    }
  }
  return null;
}

function extractFirstActiveCategoryImageUrl(content) {
  if (!Array.isArray(content?.categories)) return null;
  for (const category of content.categories) {
    if (!isActiveEntry(category)) continue;
    const safe = sanitizeCoverUrl(category?.imageUrl);
    if (safe) return safe;
  }
  return null;
}

function extractCoverUrlFromContent(content) {
  if (!isObject(content)) return null;
  return (
    extractHeroImageUrl(content) ??
    extractBrandImageUrl(content) ??
    extractFirstActiveItemImageUrl(content) ??
    extractFirstActiveCategoryImageUrl(content) ??
    null
  );
}

function resolveCatalogType(draftContent, publicationMenu, site) {
  for (const candidate of [draftContent?.catalogType, publicationMenu?.catalogType]) {
    if (typeof candidate === 'string' && ALLOWED_CATALOG_TYPES.includes(candidate)) {
      return candidate;
    }
  }
  const template =
    draftContent?.template ?? publicationMenu?.template ?? site?.template ?? DEFAULT_TEMPLATE;
  if (template === 'booking-v1') return 'booking';
  if (template === 'quote-v1') return 'quote';
  return 'products';
}

function resolvePalette(draftContent, publicationMenu) {
  const candidate =
    draftContent?.structure?.themeOverrides?.palette ??
    draftContent?.structure?.theme?.palette ??
    publicationMenu?.structure?.theme?.palette;
  return isStorefrontPaletteId(candidate) ? candidate : null;
}

export function buildSiteCardSummary({ site, draftContent, publicationMenu } = {}) {
  return {
    catalogType: resolveCatalogType(draftContent, publicationMenu, site),
    palette: resolvePalette(draftContent, publicationMenu),
    coverUrl:
      extractCoverUrlFromContent(draftContent) ??
      extractCoverUrlFromContent(publicationMenu) ??
      null
  };
}
