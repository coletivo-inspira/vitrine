import {
  SELECTION_ADDED_MESSAGE,
  createSelectionDrawer,
  createSelectionStore,
  formatDiscardNotice
} from '../assets/selection-drawer.mjs?v=pedido-mobile';
import { StorefrontRenderer, slugifyCategoryId } from '../assets/storefront-renderer.mjs?v=pedido-mobile';
import { STOREFRONT_PALETTES_CSS, storefrontPaletteOf } from '../assets/storefront-palettes.mjs';
import { AUCTION_RULES, isAuctionItem } from '../assets/auction-rules.mjs';
import { mountStorefrontPlace } from '../assets/storefront-place.mjs';
import { createItemHref, resolveItemBasePath, setupItemPage } from '../assets/item-page.mjs';
import { ITEM_ORDER_CSS, usesItemOrderFlow } from '../assets/item-options.mjs?v=pedido-mobile';
import { renderStorefrontFooterHtml } from '../assets/storefront-footer.mjs';
import { QR_SOURCE, bindRouteClickMetric, resolveVisitOrigin } from '../assets/metrics-source.mjs';
import { PAYMENT_LINK_CLICK_METRIC, bindPaymentLinkClickMetric } from '../assets/payment-link.mjs';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_PATHS = new Set([
  'admin',
  'api',
  'auth',
  'app',
  'www',
  'portal',
  'assets',
  'data',
  'login',
  'logout',
  'vitrine'
]);

const MAX_BATCH_EVENTS = 25;

export function formatPriceCentsBRL(priceCents) {
  if (!Number.isSafeInteger(priceCents) || priceCents < 0) {
    return 'R$ 0,00';
  }
  const reais = Math.floor(priceCents / 100);
  const centavos = String(priceCents % 100).padStart(2, '0');
  return `R$ ${reais.toLocaleString('pt-BR')},${centavos}`;
}

export function resolveStorefrontSlug(
  pathname = globalThis.location?.pathname ?? '/',
  search = globalThis.location?.search ?? ''
) {
  const params = new URLSearchParams(search || '');
  const querySlug = params.get('slug')?.trim().toLowerCase();
  if (querySlug && SLUG_PATTERN.test(querySlug) && !RESERVED_PATHS.has(querySlug)) {
    return querySlug;
  }

  const segments = String(pathname || '/')
    .split('/')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  if (segments.length > 0) {
    const first = segments[0].replace(/\.html$/, '');
    if (SLUG_PATTERN.test(first) && !RESERVED_PATHS.has(first)) {
      return first;
    }
  }

  return 'loja1';
}

export function normalizeStorefrontCategories(menu) {
  if (Array.isArray(menu?.categories) && menu.categories.length > 0) {
    return menu.categories.filter(
      (cat) => cat && typeof cat === 'object' && Array.isArray(cat.items) && cat.items.length > 0
    );
  }
  if (Array.isArray(menu?.items) && menu.items.length > 0) {
    return [
      {
        id: 'vitrine',
        name: 'Vitrine',
        items: menu.items
      }
    ];
  }
  return [];
}

/**
 * Disparado no `document` quando o visitante toca em "Sua seleção". Quem cancelar
 * o evento (`preventDefault`) assume a abertura, por exemplo uma gaveta lateral;
 * sem ouvinte, o link segue para as etapas da vitrine.
 */
export const SELECTION_OPEN_EVENT = 'vitrine:abrir-selecao';
const HEADER_MOBILE_QUERY = '(max-width: 800px)';

export function formatSelectionLabel(count) {
  if (!Number.isSafeInteger(count) || count <= 0) return 'Sua seleção';
  return `Sua seleção, ${count} ${count === 1 ? 'item' : 'itens'}`;
}

export function setupStorefrontHeader(doc = globalThis.document, win = globalThis) {
  const header = doc?.querySelector?.('.storefront-topbar') ?? null;
  const find = (selector) => header?.querySelector?.(selector) ?? null;
  const selection = find('.storefront-selection');
  const counter = find('.storefront-selection-count');
  const status = find('.storefront-selection-status');
  const toggle = find('.storefront-menu-toggle');
  const panel = find('.storefront-header-menu');
  let count = 0;
  let cartMode = false;
  const selectionLabel = (value) => cartMode ? formatSelectionLabel(value).replace('Sua seleção', 'Carrinho') : formatSelectionLabel(value);
  let open = false;

  function setMenuOpen(next, { restoreFocus = false } = {}) {
    if (!toggle || !header) return;
    open = next;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    header.toggleAttribute('data-menu-open', open);
    if (!open && restoreFocus) toggle.focus();
  }

  function setCount(next, { message = '', silent = false } = {}) {
    const value = Number.isSafeInteger(next) && next > 0 ? next : 0;
    if (!selection || (value === count && !message)) return;
    count = value;
    selection.setAttribute('aria-label', selectionLabel(value));
    if (counter) {
      counter.textContent = String(value);
      counter.hidden = value === 0;
    }
    if (!status || silent) return;
    const label = value === 0 ? (cartMode ? 'O carrinho está vazio.' : 'Sua seleção está vazia.') : `${selectionLabel(value)}.`;
    status.textContent = message ? `${message} ${label}` : label;
  }

  selection?.addEventListener('click', (event) => {
    setMenuOpen(false);
    if (typeof win.CustomEvent !== 'function') return;
    const request = new win.CustomEvent(SELECTION_OPEN_EVENT, { cancelable: true, detail: { count } });
    if (!doc.dispatchEvent(request)) event.preventDefault();
  });

  if (header && toggle && panel) {
    header.setAttribute('data-menu-ready', '');
    toggle.hidden = false;
    toggle.addEventListener('click', () => setMenuOpen(!open));
    panel.addEventListener('click', (event) => {
      if (event.target?.closest?.('a')) setMenuOpen(false);
    });
    doc.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && open) setMenuOpen(false, { restoreFocus: true });
    });
    doc.addEventListener('click', (event) => {
      if (open && !header.contains(event.target)) setMenuOpen(false);
    });
    header.addEventListener('focusout', (event) => {
      if (open && event.relatedTarget && !header.contains(event.relatedTarget)) setMenuOpen(false);
    });
    win.matchMedia?.(HEADER_MOBILE_QUERY)?.addEventListener?.('change', (event) => {
      if (!event.matches) setMenuOpen(false);
    });
  }

  return {
    setCount,
    enableCartLabel() {
      if (!selection || cartMode) return;
      cartMode = true;
      const label = doc.createElement('span');
      label.className = 'storefront-cart-label';
      selection.appendChild(label);
      label.textContent = 'Carrinho';
      selection.setAttribute('aria-label', selectionLabel(count));
    },
    getCount: () => count,
    isMenuOpen: () => open,
    setMenuOpen
  };
}

function resolveCatalogTagLabel(catalogType) {
  if (catalogType === 'booking') return 'Agendamento Online';
  if (catalogType === 'quote') return 'Solicitação de Orçamento';
  return 'Vitrine';
}

export function createStorefrontMetricsCollector({
  slug,
  validItemIds = [],
  navigatorObj = globalThis.navigator,
  fetchImpl = globalThis.fetch,
  nowFn = () => new Date(),
  origin = null
} = {}) {
  const allowedItems = new Set(validItemIds);
  const originFields = origin?.source
    ? { source: origin.source, ...(origin.campaign ? { campaign: origin.campaign } : {}) }
    : {};
  const viewedItems = new Set();
  let visitQueued = false;
  let queue = [];

  function buildEventHour() {
    const d = nowFn();
    return d instanceof Date ? d.getHours() : new Date().getHours();
  }

  function flush() {
    if (queue.length === 0 || !slug) {
      return false;
    }
    const batch = queue.splice(0, MAX_BATCH_EVENTS);
    const bodyText = JSON.stringify({
      slug,
      events: batch
    });

    if (navigatorObj && typeof navigatorObj.sendBeacon === 'function') {
      try {
        const blob = new Blob([bodyText], { type: 'application/json' });
        const sent = navigatorObj.sendBeacon('/api/events', blob);
        if (sent) {
          return true;
        }
      } catch {
        // Fallback to fetch with keepalive
      }
    }

    if (typeof fetchImpl === 'function') {
      try {
        fetchImpl('/api/events', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: bodyText,
          keepalive: true
        }).catch(() => {});
        return true;
      } catch {
        return false;
      }
    }

    return false;
  }

  function record(type, payload = {}) {
    const hour = Number.isInteger(payload.hour) ? payload.hour : buildEventHour();

    if (type === 'visit') {
      if (visitQueued) return false;
      visitQueued = true;
      queue.push({ type: 'visit', hour, ...originFields });
      if (originFields.source === QR_SOURCE) queue.push({ type: 'qr_visit', hour, ...originFields });
    } else if (type === 'item_view') {
      const itemId = typeof payload.itemId === 'string' ? payload.itemId.trim() : '';
      if (!itemId || (allowedItems.size > 0 && !allowedItems.has(itemId))) return false;
      if (viewedItems.has(itemId)) return false;
      viewedItems.add(itemId);
      queue.push({ type: 'item_view', itemId, hour });
    } else if (type === 'item_select') {
      const itemId = typeof payload.itemId === 'string' ? payload.itemId.trim() : '';
      if (!itemId || (allowedItems.size > 0 && !allowedItems.has(itemId))) return false;
      const count =
        Number.isSafeInteger(payload.count) && payload.count >= 1
          ? Math.min(payload.count, 99)
          : 1;
      queue.push({ type: 'item_select', itemId, count, hour });
    } else if (type === 'whatsapp_order') {
      const estimatedCents =
        Number.isSafeInteger(payload.estimatedCents) && payload.estimatedCents >= 0
          ? payload.estimatedCents
          : 0;
      queue.push({ type: 'whatsapp_order', estimatedCents, hour, ...originFields });
      flush();
      return true;
    } else if (type === 'route_click' || type === 'notify_click' || type === PAYMENT_LINK_CLICK_METRIC) {
      queue.push({ type, hour, ...originFields });
      flush();
      return true;
    } else {
      return false;
    }

    if (queue.length >= MAX_BATCH_EVENTS) {
      flush();
    }
    return true;
  }

  return {
    record,
    flush,
    getQueue() {
      return [...queue];
    }
  };
}

const LIKE_ERROR_MESSAGES = Object.freeze({
  429: 'Muitas curtidas nesta vitrine agora. Tente de novo em alguns minutos.',
  default: 'Não foi possível registrar sua curtida. Tente de novo.'
});

export function createStorefrontLikesClient({ slug, fetchImpl = globalThis.fetch } = {}) {
  const counts = new Map();
  const liked = new Set();
  const pending = new Set();
  const listeners = new Set();
  let available = false;

  function notify(itemId = null, message = '') {
    for (const listener of listeners) {
      try {
        listener(itemId, message);
      } catch {
        // A failing listener must not block the others.
      }
    }
  }

  function apply(itemId, isLiked, count) {
    if (isLiked) liked.add(itemId);
    else liked.delete(itemId);
    if (count > 0) counts.set(itemId, count);
    else counts.delete(itemId);
  }

  async function load() {
    if (!slug || typeof fetchImpl !== 'function') return false;
    try {
      const response = await fetchImpl(`/api/likes?slug=${encodeURIComponent(slug)}`, {
        headers: { accept: 'application/json' },
        credentials: 'same-origin'
      });
      if (!response || !response.ok) return false;
      const body = await response.json();
      counts.clear();
      liked.clear();
      const rawCounts = body?.counts && typeof body.counts === 'object' ? body.counts : {};
      for (const [itemId, count] of Object.entries(rawCounts)) {
        if (Number.isSafeInteger(count) && count > 0) counts.set(itemId, count);
      }
      for (const itemId of Array.isArray(body?.liked) ? body.liked : []) {
        if (typeof itemId === 'string') liked.add(itemId);
      }
      available = true;
      notify();
      return true;
    } catch {
      return false;
    }
  }

  function getState(itemId) {
    return {
      available,
      count: counts.get(itemId) ?? 0,
      liked: liked.has(itemId),
      pending: pending.has(itemId)
    };
  }

  async function toggle(itemId) {
    if (!available || typeof itemId !== 'string' || !itemId || pending.has(itemId)) {
      return getState(itemId);
    }
    const wasLiked = liked.has(itemId);
    const previousCount = counts.get(itemId) ?? 0;
    const nextLiked = !wasLiked;
    apply(itemId, nextLiked, Math.max(0, previousCount + (nextLiked ? 1 : -1)));
    pending.add(itemId);
    notify(itemId);

    let message = '';
    try {
      const response = await fetchImpl('/api/likes', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ slug, itemId, liked: nextLiked })
      });
      if (response && response.ok) {
        const body = await response.json();
        const confirmedCount = Number.isSafeInteger(body?.count) ? body.count : counts.get(itemId) ?? 0;
        apply(itemId, body?.liked === true, confirmedCount);
      } else {
        apply(itemId, wasLiked, previousCount);
        message = LIKE_ERROR_MESSAGES[response?.status] ?? LIKE_ERROR_MESSAGES.default;
      }
    } catch {
      apply(itemId, wasLiked, previousCount);
      message = LIKE_ERROR_MESSAGES.default;
    }
    pending.delete(itemId);
    notify(itemId, message);
    return getState(itemId);
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    load,
    getState,
    toggle,
    subscribe,
    isAvailable: () => available
  };
}

export function createAuctionClient({ slug, fetchImpl = globalThis.fetch, onBoard } = {}) {
  const base = `/api/public/auctions/${encodeURIComponent(slug)}`;

  async function loadBoard() {
    try {
      const response = await fetchImpl(base, { headers: { accept: 'application/json' }, cache: 'no-store' });
      if (!response?.ok) return null;
      const board = await response.json();
      onBoard?.(board);
      return board;
    } catch {
      return null;
    }
  }

  async function placeBid(payload) {
    try {
      const response = await fetchImpl(`${base}/bids`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload)
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 201) return { ok: true, ...body };
      if (response.status === 202) return { ok: false, error: { code: 'INVALID_BID' } };
      return { ok: false, error: body?.error ?? { code: 'AUCTIONS_UNAVAILABLE' } };
    } catch {
      return { ok: false, error: { code: 'AUCTIONS_UNAVAILABLE' } };
    }
  }

  return { loadBoard, placeBid, refresh: loadBoard };
}

/** `/vitrine/?slug=` só conhece a paleta depois do menu.json; a página publicada já vem com ela. */
export function applyStorefrontPalette(doc, palette) {
  if (!palette || !doc?.body) return;
  doc.body.setAttribute?.('data-palette', palette);
  if (doc.querySelector?.(`link[href="${STOREFRONT_PALETTES_CSS}"]`) || !doc.head) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = STOREFRONT_PALETTES_CSS;
  doc.head.appendChild(link);
}

export async function bootStorefront(deps = {}) {
  const doc = deps.document ?? globalThis.document;
  if (!doc) return null;

  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const navigatorObj = deps.navigator ?? globalThis.navigator;
  const slug =
    deps.slug ??
    doc.body?.dataset?.storefrontSlug ?? resolveStorefrontSlug(deps.pathname ?? globalThis.location?.pathname, deps.search ?? globalThis.location?.search);

  const statusBanner = doc.getElementById('storefront-status');
  const nameHeading = doc.getElementById('storefront-name');
  const pageTitle = doc.getElementById('storefront-page-title');
  const headerName = doc.getElementById('storefront-header-name');
  const header = deps.header ?? setupStorefrontHeader(doc, deps.window ?? globalThis);
  const subtitlePara = doc.getElementById('storefront-subtitle');
  const categoryNav = doc.getElementById('category-nav');
  const catalogContainer = doc.getElementById('storefront-catalog');
  const heroSec = doc.querySelector('.storefront-hero');
  const focusItemId = doc.body?.dataset?.storefrontItem || '';
  const itemMain = focusItemId ? doc.querySelector('.item-page-main') : null;
  if (itemMain) setupItemPage(doc, { navigatorObj });

  try {
    const response = await fetchImpl(`/data/vitrines/${encodeURIComponent(slug)}/menu.json`, {
      headers: { accept: 'application/json' }
    });

    if (!response || !response.ok) {
      if (nameHeading) nameHeading.textContent = 'Vitrine não encontrada';
      if (statusBanner) {
        statusBanner.textContent =
          'Esta vitrine ainda não foi publicada ou o endereço está incorreto.';
        statusBanner.hidden = false;
      }
      return null;
    }

    const menu = await response.json();
    applyStorefrontPalette(doc, storefrontPaletteOf(menu));
    const displayName = menu.messages?.heroTitle || menu.businessName || menu.name || 'Vitrine';
    const tagLabel = resolveCatalogTagLabel(menu.catalogType);

    if (pageTitle) {
      pageTitle.textContent = `${displayName} — ${tagLabel}`;
    }
    const appTitleMeta = doc.getElementById('storefront-app-title');
    if (appTitleMeta && typeof appTitleMeta.setAttribute === 'function') {
      appTitleMeta.setAttribute('content', String(menu.name || menu.businessName || displayName).slice(0, 24).trim() || 'Vitrine');
    }
    if (headerName) {
      headerName.textContent = menu.name || menu.businessName || displayName;
    }
    if (nameHeading) {
      nameHeading.textContent = displayName;
    }
    if (subtitlePara) {
      subtitlePara.textContent =
        menu.messages?.welcomeText ||
        menu.welcomeText ||
        'Escolha seus itens abaixo, preencha os dados solicitados e envie pelo WhatsApp.';
    }
    if (statusBanner) {
      statusBanner.hidden = true;
    }

    const staticFooter = doc.querySelector?.('footer.storefront-footer:not([data-storefront-footer])');
    if (staticFooter?.insertAdjacentHTML) {
      staticFooter.insertAdjacentHTML('afterend', renderStorefrontFooterHtml(menu, { navigation: menu.structure?.navigation?.footer }));
      staticFooter.remove();
    }

    const place = mountStorefrontPlace(doc, menu, {
      anchor: heroSec,
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.setInterval ? { setIntervalImpl: deps.setInterval } : {})
    });

    const categories = catalogContainer ? normalizeStorefrontCategories(menu) : [];
    const validItemIds = [];
    for (const cat of categories) {
      for (const item of cat.items ?? []) {
        if (item?.id) validItemIds.push(String(item.id));
      }
    }

    const collector = createStorefrontMetricsCollector({
      slug,
      validItemIds,
      navigatorObj,
      fetchImpl,
      origin: resolveVisitOrigin(deps.search ?? globalThis.location?.search)
    });

    globalThis.recordStorefrontEvent = (type, payload) => collector.record(type, payload);
    collector.record('visit');
    bindRouteClickMetric(doc, (type) => collector.record(type));
    bindPaymentLinkClickMetric(doc, (type) => collector.record(type));
    for (const itemId of focusItemId ? [focusItemId] : validItemIds.slice(0, 12)) {
      collector.record('item_view', { itemId });
    }

    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', () => {
        if (doc.visibilityState === 'hidden') {
          collector.flush();
        }
      });
    }
    if (typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('pagehide', () => collector.flush());
    }

    const customHero = menu.structure?.pages?.find(page => page.slug === 'home')
      ?.sections?.find(section => section.moduleCode === 'hero')?.config;
    if (customHero?.headline) {
      const heading = doc.getElementById('storefront-name');
      if (heading) heading.textContent = customHero.headline;
    }
    if (customHero?.subtitle) {
      const subtitle = doc.getElementById('storefront-subtitle');
      if (subtitle) subtitle.textContent = customHero.subtitle;
    }

    const usesCart = Boolean(catalogContainer && usesItemOrderFlow(menu));
    if (usesCart) {
      header.enableCartLabel?.();
      if (doc.head && !doc.head.querySelector(`link[href="${ITEM_ORDER_CSS}"]`)) {
        const css = doc.createElement('link');
        css.rel = 'stylesheet';
        css.href = ITEM_ORDER_CSS;
        doc.head.appendChild(css);
      }
    }

    if (categoryNav) {
      if (usesCart) categoryNav.classList?.add('sf-menu-categories');
      categoryNav.replaceChildren();
      categories.forEach((category, idx) => {
        const catId = category.id
          ? slugifyCategoryId(String(category.id), idx)
          : slugifyCategoryId(category.name, idx);
        const chip = doc.createElement('a');
        chip.className = 'category-chip';
        chip.href = `#cat-${catId}`;
        chip.textContent = category.name;
        categoryNav.appendChild(chip);
      });
    }

    if (!catalogContainer) return null;

    const likesClient = createStorefrontLikesClient({ slug, fetchImpl });
    const selectionStore = createSelectionStore({
      slug,
      storage: deps.storage,
      version: response.headers?.get?.('etag') ?? ''
    });
    let drawer = null;
    let shownCount = null;
    const renderer = new StorefrontRenderer(catalogContainer, menu, {
      isPublicPage: true,
      cartFlow: usesCart,
      openCart: (trigger) => {
        if (!drawer) return false;
        drawer.open(trigger);
        return true;
      },
      likes: likesClient,
      targetWhatsapp: menu.whatsapp,
      focusItemId,
      itemHref: createItemHref(menu, resolveItemBasePath(slug, deps.pathname ?? globalThis.location?.pathname)),
      onRender: (r) => {
        const count = r.getCartCount();
        if (shownCount === null) {
          header.setCount(count, { silent: true });
        } else if (count > shownCount && !drawer?.isOpen()) {
          const message = usesCart ? 'Adicionado ao carrinho' : SELECTION_ADDED_MESSAGE;
          header.setCount(count, { message: `${message}.` });
          drawer?.showToast(message);
        } else {
          header.setCount(count);
        }
        shownCount = count;
        selectionStore.save(r.getPersistableSelection(), r.getPersistableChoices());
        drawer?.refresh();
      },
      onUpdate: (r) => {
        itemMain?.toggleAttribute?.('data-flow', r.stage !== 1);
        if (usesCart && categoryNav) categoryNav.hidden = r.stage !== 1;
        if (heroSec) {
          heroSec.hidden = r.stage !== 1;
        }
        if (place?.section) {
          place.section.hidden = r.stage !== 1;
        }
        for (const highlights of doc.querySelectorAll?.('.storefront-highlights') ?? []) {
          highlights.hidden = r.stage !== 1;
        }
      }
    });
    renderer.metricsCollector = collector;
    const savedSelection = selectionStore.load();
    const { discarded } = renderer.restoreSelection(savedSelection?.itens, savedSelection?.opcoes);
    drawer = createSelectionDrawer({
      doc,
      win: deps.window ?? globalThis,
      renderer,
      openEvent: SELECTION_OPEN_EVENT
    });
    const announceDiscarded = () => {
      const notice = formatDiscardNotice(discarded);
      if (!notice) return;
      drawer?.setNotice(notice);
      header.setCount(renderer.getCartCount(), { message: notice });
    };

    const hasAuctions = categories.some((category) => (category.items ?? []).some(isAuctionItem));
    if (hasAuctions) {
      const auctionClient = createAuctionClient({
        slug,
        fetchImpl,
        onBoard: (board) => renderer.setAuctionBoard(board)
      });
      renderer.options.auctionClient = auctionClient;
      const refreshWhenVisible = () => {
        if (doc.visibilityState !== 'hidden' && renderer.stage === 1) auctionClient.loadBoard();
      };
      const setIntervalImpl = deps.setInterval ?? globalThis.setInterval;
      if (typeof setIntervalImpl === 'function') {
        renderer.auctionTimer = setIntervalImpl(refreshWhenVisible, AUCTION_RULES.boardPollMs);
      }
      if (typeof doc.addEventListener === 'function') {
        doc.addEventListener('visibilitychange', refreshWhenVisible);
      }
      renderer.render();
      announceDiscarded();
      await auctionClient.loadBoard();
      return renderer;
    }

    renderer.render();
    announceDiscarded();
    likesClient.load();
    return renderer;
  } catch {
    if (statusBanner) {
      statusBanner.textContent = 'Não foi possível carregar a vitrine neste momento.';
      statusBanner.hidden = false;
    }
    return null;
  }
}

if (typeof document !== 'undefined' && !globalThis.__VITRINE_DISABLE_AUTOBOOT__) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => bootStorefront());
  } else {
    bootStorefront();
  }
}

const sandboxWidgets = [...(globalThis.document?.querySelectorAll('iframe.storefront-widget') ?? [])];
if (sandboxWidgets.length) {
  globalThis.addEventListener('message', event => {
    if (event.origin !== 'null' || event.data?.type !== 'vitrine:sandbox:resize' ||
        !Number.isSafeInteger(event.data.heightPx) || event.data.heightPx < 120 || event.data.heightPx > 1200) return;
    const iframe = sandboxWidgets.find(element =>
      element.contentWindow === event.source && element.dataset.widgetId === event.data.widgetId
    );
    if (iframe) iframe.height = String(event.data.heightPx);
  });
}
