import { ORDER_RELAY_MILA, isMilaRelayCode, withMilaRelayPrefix } from './mila-relay.mjs';
import { hasQuoteLead, quoteLeadMessageLines, renderQuoteLeadFields, sendQuoteLead } from './quote-lead.mjs';

/**
 * Shared Storefront Renderer for Vitrine Inspira.
 * Used by both the Public Storefront (/vitrine/ & /<slug>) and the Portal Editor Live Preview (/portal/).
 * Strictly CSP-safe: zero inline scripts, zero inline styles, zero innerHTML with untrusted data, zero emojis.
 */

import {
  QUOTA_MAX_PER_SELECTION,
  QUOTA_NO_DRAW_NOTICE,
  QUOTA_PAYMENT_NOTICE,
  getQuotaRemaining
} from './quota-rules.mjs';
import {
  auctionErrorMessage,
  buildWhatsappHref,
  formatAuctionDeadline,
  formatRemaining,
  getAuctionTerms,
  isAuctionItem,
  normalizeBidderName,
  normalizeBidderWhatsapp
} from './auction-rules.mjs';
import { hasItemPageContent } from './item-page-fields.mjs';
import {
  NOTIFY_BUTTON_LABEL,
  NOTIFY_CLICK_METRIC,
  buildNotifyHref,
  isItemSoon,
  soonBadgeText
} from './item-availability.mjs';
import { PAYMENT_LINK_ICON_PATH, PAYMENT_LINK_NOTICE, publicPaymentLink } from './payment-link.mjs';
import { storefrontPaletteOf } from './storefront-palettes.mjs';
import { PAYMENT_METHODS, checkoutEnabledPlatforms, deliveryFeeFor, deliveryPlatformLinks, deliverySearchArea, describePayment } from './delivery.mjs';
import { buildPartnerCheckoutPlan } from './checkout-bridge.mjs';
import { renderAddressMap } from './address-map.mjs';
import { showItemConfiguration } from './item-configuration.mjs';
import { mapsPointLink } from './geo.mjs';
import {
  defaultItemChoice,
  describeItemChoice,
  extraChoicePriceCents,
  halfAndHalfPartners,
  hasItemOptions,
  itemUnitPriceCents,
  resolveItemChoice
} from './item-options.mjs';

/** Portal preview: mirrors the draft palette on the preview container (`.live-preview-box[data-palette]`). */
export function applyPreviewPalette(container, menuOrDraft) {
  const palette = storefrontPaletteOf(menuOrDraft);
  if (palette) container.setAttribute?.('data-palette', palette);
  else container.removeAttribute?.('data-palette');
  return palette;
}

export function formatPriceBRL(cents) {
  if (typeof cents !== 'number' || Number.isNaN(cents) || cents < 0) {
    return 'R$ 0,00';
  }
  const whole = Math.floor(Math.round(cents) / 100);
  const dec = String(Math.round(cents) % 100).padStart(2, '0');
  return `R$ ${whole.toLocaleString('pt-BR')},${dec}`;
}

export function slugifyCategoryId(raw, fallbackIndex = 0) {
  if (typeof raw === 'string' && raw.trim()) {
    const cleaned = raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (cleaned) return cleaned;
  }
  return `secao-${fallbackIndex + 1}`;
}

export function formatDateBR(isoDate) {
  if (typeof isoDate !== 'string' || !isoDate.trim()) return '';
  const parts = isoDate.trim().split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return isoDate.trim();
}

export function interpolateWhatsappTemplate(template, vars = {}) {
  const base =
    typeof template === 'string' && template.trim()
      ? template
      : 'Olá! Tenho interesse nestes itens:\n{itens}\nTotal estimado: {total}';

  let output = base
    .replaceAll('{itens}', vars.itens ?? '')
    .replaceAll('{total}', vars.total ?? '')
    .replaceAll('{data}', vars.data ?? '')
    .replaceAll('{horario}', vars.horario ?? '')
    .replaceAll('{endereco}', vars.endereco ?? '')
    .replaceAll('{nome}', vars.nome ?? '')
    .replaceAll('{pagamento}', vars.pagamento ?? '');

  if (typeof vars.pagamento === 'string' && vars.pagamento.trim() && !base.includes('{pagamento}')) {
    output += `\nPagamento: ${vars.pagamento.trim()}`;
  }
  if (typeof vars.observacoes === 'string' && vars.observacoes.trim()) {
    output += `\nObservações: ${vars.observacoes.trim()}`;
  }

  // Collapse excessive blank lines left by optional empty placeholders
  return output.replace(/\n{3,}/g, '\n\n').trim();
}

export class StorefrontRenderer {
  constructor(container, menu = {}, options = {}) {
    this.container = container;
    this.menu = menu || {};
    this.options = options || {};
    this.stage = 1; // 1: Escolher, 2: Dados, 3: Revisar e enviar
    this.cart = new Map(); // itemId -> quantity
    this.itemChoices = new Map(); // itemId -> { sizeId, halfWith, extraId }
    this.offers = new Map(); // itemId -> offerCents
    this.tradeProposals = new Map(); // itemId -> text
    this.itemErrors = new Map(); // itemId -> error message
    this.likeButtons = [];
    this.auctionBoard = new Map(); // itemId -> lote público
    this.auctionClockOffsetMs = 0;
    this.auctionInputs = new Map(); // itemId -> valor digitado
    this.myAuctionBids = new Map(); // itemId -> { refs: Set, lastAmountCents }
    this.auctionNotices = new Map(); // itemId -> mensagem de sucesso
    this.auctionRenderPending = false;
    this.bidderProfile = { name: '', whatsapp: '' };
    this.bidDialog = null;
    this.validationMessage = '';
    this.activePartnerCheckout = null;
    this.partnerReturnStage = 1;
    this.partnerOpenerId = '';
    this.idPrefix = this.options.isPreview ? 'preview-sf' : 'public-sf';
    if (this.options.isPublicPage && typeof this.options.likes?.subscribe === 'function') {
      this.options.likes.subscribe((itemId, message) => this.syncLikeButtons(itemId, message));
    }

    const orderFields = this.getResolvedOrderFields();
    this.customerDetails = {
      date: '',
      timeSlot: '',
      deliveryOrPickup: orderFields.deliveryOrPickup ? 'pickup' : '',
      address: '',
      customerName: '',
      notes: '',
      paymentMethod: '',
      changeFor: '',
      location: null,
      mapZoom: 0
    };
  }

  /** Escolha de tamanho, meio a meio e adicional do item (padrão quando a pessoa não mexeu). */
  getItemChoice(item) {
    return resolveItemChoice(item, this.itemChoices.get(item?.id) ?? defaultItemChoice(item), this.getAllActiveItems());
  }

  usesCartFlow() {
    return Boolean(this.options.cartFlow);
  }

  canConfigureItem(item) {
    return this.usesCartFlow() && this.getItemPriceMode(item) === 'fixed' &&
      this.isSelectable(item) && hasItemOptions(item);
  }

  setItemChoice(item, patch) {
    const current = this.getItemChoice(item);
    this.itemChoices.set(item.id, {
      sizeId: current.sizeId,
      halfWith: current.halfWith,
      extraId: current.extraId,
      ...patch
    });
    if (typeof this.options.onUpdate === 'function') this.options.onUpdate(this);
    this.render();
  }

  /** Preço de uma unidade do item com as escolhas feitas. */
  getUnitPrice(item) {
    if (!hasItemOptions(item)) return item?.priceCents || 0;
    return itemUnitPriceCents(item, this.getItemChoice(item), this.getAllActiveItems());
  }

  getItemChoiceLabel(item) {
    return hasItemOptions(item) ? describeItemChoice(item, this.getItemChoice(item), this.getAllActiveItems()) : '';
  }

  getDeliveryFee() {
    const fields = this.getResolvedOrderFields();
    return fields.deliveryOrPickup ? deliveryFeeFor(fields, this.customerDetails.deliveryOrPickup) : 0;
  }

  /** Total do pedido: itens de preço fixo mais a taxa de entrega. */
  getOrderTotal() {
    return this.getCartTotal() + this.getDeliveryFee();
  }

  /** Link do ponto marcado no mapa, só na entrega. */
  getDeliveryPointLink() {
    const location = this.customerDetails.location;
    if (!this.getResolvedOrderFields().addressMap || this.customerDetails.deliveryOrPickup !== 'delivery' || !location) return '';
    return mapsPointLink(location.lat, location.lon);
  }

  getPaymentText() {
    if (!this.getResolvedOrderFields().payment) return '';
    const digits = String(this.customerDetails.changeFor || '').replace(/\D/g, '');
    return describePayment(
      { method: this.customerDetails.paymentMethod, changeForCents: digits ? parseInt(digits, 10) : 0 },
      (cents) => this.formatPrice(cents)
    );
  }

  getItemPriceMode(item) {
    if (this.getCatalogType() === 'booking') return 'fixed';
    const raw = typeof item?.priceMode === 'string' ? item.priceMode.trim() : 'fixed';
    if (raw === 'offer' || raw === 'donation' || raw === 'trade') {
      return raw;
    }
    if (raw === 'quota' && Number.isSafeInteger(item?.quotaTotal) && item.quotaTotal > 0) {
      return 'quota';
    }
    return 'fixed';
  }

  getQuotaSelectionLimit(item) {
    return Math.min(getQuotaRemaining(item), QUOTA_MAX_PER_SELECTION);
  }

  /** Item que pode entrar na seleção: visível e fora do estado "Em breve" (#133). */
  isSelectable(item) {
    return Boolean(item) && item.active !== false && !isItemSoon(item);
  }

  setQuotaQuantity(item, delta) {
    if (!this.isSelectable(item) || this.getItemPriceMode(item) !== 'quota') return false;
    const limit = this.getQuotaSelectionLimit(item);
    const current = this.cart.get(item.id) || 0;
    const next = Math.max(0, Math.min(current + delta, limit));
    if (next === current) {
      if (delta > 0 && limit > 0 && current >= limit) {
        this.itemErrors.set(
          item.id,
          limit === 1 ? 'Resta apenas 1 cota disponível.' : `Restam apenas ${limit} cotas disponíveis.`
        );
        this.render();
      }
      return false;
    }
    this.itemErrors.delete(item.id);
    if (next === 0) {
      this.cart.delete(item.id);
    } else {
      this.cart.set(item.id, next);
    }
    if (
      next > current &&
      this.options.isPublicPage &&
      typeof globalThis.recordStorefrontEvent === 'function'
    ) {
      globalThis.recordStorefrontEvent('item_select', {
        itemId: item.id,
        count: next - current
      });
    }
    if (typeof this.options.onUpdate === 'function') {
      this.options.onUpdate(this);
    }
    this.render();
    return true;
  }

  getQuotaTotal() {
    let total = 0;
    for (const item of this.getAllActiveItems()) {
      if (this.cart.has(item.id) && this.getItemPriceMode(item) === 'quota') {
        total += (item.priceCents || 0) * this.cart.get(item.id);
      }
    }
    return total;
  }

  getQuotaCount() {
    let count = 0;
    for (const item of this.getAllActiveItems()) {
      if (this.cart.has(item.id) && this.getItemPriceMode(item) === 'quota') {
        count += this.cart.get(item.id);
      }
    }
    return count;
  }

  formatQuotaCount(count) {
    return count === 1 ? '1 cota' : `${count} cotas`;
  }

  hasSelectedOffers() {
    for (const item of this.getAllActiveItems()) {
      if (this.cart.has(item.id) && this.getItemPriceMode(item) === 'offer') {
        return true;
      }
    }
    return false;
  }

  hasSelectedFixedPriceItems() {
    for (const item of this.getAllActiveItems()) {
      if (this.cart.has(item.id) && this.getItemPriceMode(item) === 'fixed') {
        return true;
      }
    }
    return false;
  }

  getCatalogType() {
    const raw = this.menu?.catalogType;
    if (raw === 'booking' || raw === 'quote' || raw === 'products') {
      return raw;
    }
    if (this.menu?.template === 'booking-v1') return 'booking';
    if (this.menu?.template === 'quote-v1') return 'quote';
    return 'products';
  }

  getResolvedComponents() {
    const catalogType = this.getCatalogType();
    const defaults =
      catalogType === 'booking'
        ? {
            name: true,
            description: true,
            photo: true,
            price: true,
            minQuantity: false,
            quantitySelector: false,
            durationMinutes: true
          }
        : catalogType === 'quote'
          ? {
              name: true,
              description: true,
              photo: true,
              price: false,
              minQuantity: false,
              quantitySelector: true,
              durationMinutes: false
            }
          : {
              name: true,
              description: true,
              photo: this.menu?.template !== 'pizzeria-v1',
              price: true,
              minQuantity: false,
              quantitySelector: true,
              durationMinutes: false
            };

    return {
      ...defaults,
      ...(this.menu?.components && typeof this.menu.components === 'object'
        ? this.menu.components
        : {}),
      name: true
    };
  }

  getResolvedOrderFields() {
    const catalogType = this.getCatalogType();
    const defaults =
      catalogType === 'booking'
        ? {
            date: true,
            timeSlots: ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00', '17:00'],
            deliveryOrPickup: false,
            customerName: true,
            notes: true
          }
        : catalogType === 'quote'
          ? {
              date: false,
              timeSlots: [],
              deliveryOrPickup: false,
              customerName: true,
              notes: true
            }
          : {
              date: false,
              timeSlots: [],
              deliveryOrPickup: true,
              customerName: true,
              notes: true
            };

    const raw =
      this.menu?.orderFields && typeof this.menu.orderFields === 'object'
        ? this.menu.orderFields
        : {};
    return {
      ...defaults,
      ...raw,
      timeSlots: Array.isArray(raw.timeSlots) ? raw.timeSlots : defaults.timeSlots
    };
  }

  hasAnyOrderFields() {
    const f = this.getResolvedOrderFields();
    return Boolean(
      f.customerName ||
        f.date ||
        (Array.isArray(f.timeSlots) && f.timeSlots.length > 0) ||
        f.deliveryOrPickup ||
        f.notes ||
        hasQuoteLead(this.menu)
    );
  }

  getNormalizedCategories() {
    const rawCategories = Array.isArray(this.menu?.categories) ? this.menu.categories : [];
    const normalized = [];

    rawCategories.forEach((cat, idx) => {
      if (!cat || typeof cat !== 'object') return;
      const rawItems = Array.isArray(cat.items) ? cat.items : [];
      const visibleItems = this.options.isPreview
        ? rawItems
        : rawItems.filter((item) => item && item.active !== false);

      if (!cat.name && visibleItems.length === 0) return;
      if (!this.options.isPreview && visibleItems.length === 0) return;

      normalized.push({
        id: cat.id ? slugifyCategoryId(String(cat.id), idx) : slugifyCategoryId(cat.name, idx),
        name: (cat.name && String(cat.name).trim()) || `Categoria ${idx + 1}`,
        ...(cat.imageUrl ? { imageUrl: cat.imageUrl } : {}),
        items: visibleItems
      });
    });

    if (normalized.length === 0 && Array.isArray(this.menu?.items) && this.menu.items.length > 0) {
      const visibleFlat = this.options.isPreview
        ? this.menu.items
        : this.menu.items.filter((item) => item && item.active !== false);
      if (visibleFlat.length > 0) {
        normalized.push({
          id: 'vitrine',
          name: 'Vitrine',
          items: visibleFlat
        });
      }
    }

    return normalized;
  }

  /** Itens que entram na seleção, no total e na mensagem: sem os ocultos e os "Em breve". */
  getAllActiveItems() {
    return this.getVisibleItems().filter((item) => this.isSelectable(item));
  }

  getVisibleItems() {
    const list = [];
    for (const cat of this.getNormalizedCategories()) {
      for (const item of cat.items) {
        if (item && item.active !== false) {
          list.push(item);
        }
      }
    }
    return list;
  }

  formatPrice(cents) {
    return formatPriceBRL(cents);
  }

  getCartTotal() {
    let total = 0;
    for (const item of this.getAllActiveItems()) {
      if (this.cart.has(item.id) && this.getItemPriceMode(item) === 'fixed') {
        total += this.getUnitPrice(item) * this.cart.get(item.id);
      }
    }
    return total;
  }

  getCartTotalDuration() {
    let total = 0;
    for (const item of this.getAllActiveItems()) {
      if (this.cart.has(item.id)) {
        total += (item.durationMinutes || 0) * this.cart.get(item.id);
      }
    }
    return total;
  }

  getCartCount() {
    let count = 0;
    for (const qty of this.cart.values()) {
      count += qty;
    }
    return count;
  }

  getMinQuantity(item) {
    const components = this.getResolvedComponents();
    return components.minQuantity && Number.isInteger(item?.minQuantity) && item.minQuantity > 1
      ? item.minQuantity
      : 1;
  }

  getSelectedEntries() {
    const entries = [];
    for (const item of this.getAllActiveItems()) {
      if (!this.cart.has(item.id)) continue;
      entries.push({ item, qty: this.cart.get(item.id), priceMode: this.getItemPriceMode(item) });
    }
    return entries;
  }

  /**
   * Resumo da seleção usado pela barra inferior e pela gaveta "Sua seleção":
   * os mesmos textos de quantidade, total (sem lances) e cotas nos dois lugares.
   */
  getSelectionSummary() {
    const catalogType = this.getCatalogType();
    const resolvedComponents = this.getResolvedComponents();
    const count = this.getCartCount();
    const quotaCount = this.getQuotaCount();
    const otherCount = count - quotaCount;
    const countText =
      catalogType === 'booking'
        ? count === 1
          ? '1 serviço selecionado'
          : `${count} serviços selecionados`
        : quotaCount > 0
          ? [
              otherCount > 0 ? (otherCount === 1 ? '1 item' : `${otherCount} itens`) : '',
              `${this.formatQuotaCount(quotaCount)} reservada${quotaCount === 1 ? '' : 's'}`
            ]
              .filter(Boolean)
              .join(' e ')
          : count === 1
            ? '1 item selecionado'
            : `${count} itens selecionados`;

    const cartTotal = this.getCartTotal();
    const quotaTotal = this.getQuotaTotal();
    let totalText = '';
    let quotaText = '';
    let durationText = '';
    if (
      resolvedComponents.price &&
      (cartTotal > 0 || (catalogType !== 'quote' && this.hasSelectedFixedPriceItems()))
    ) {
      totalText = this.hasSelectedOffers()
        ? `${this.formatPrice(cartTotal)} (sem os lances)`
        : this.formatPrice(cartTotal);
      if (quotaTotal > 0) quotaText = `+ ${this.formatPrice(quotaTotal)} em cotas`;
    } else if (quotaTotal > 0) {
      quotaText = `${this.formatPrice(quotaTotal)} em cotas`;
    } else if (resolvedComponents.durationMinutes && this.getCartTotalDuration() > 0) {
      durationText = `${this.getCartTotalDuration()} min`;
    }
    return { count, countText, totalText, quotaText, durationText };
  }

  /** Só itemId → quantidade dos itens sem valor digitado (lance e troca ficam na memória). */
  getPersistableSelection() {
    const selection = {};
    for (const { item, qty, priceMode } of this.getSelectedEntries()) {
      if (priceMode === 'fixed' || priceMode === 'quota' || priceMode === 'donation') {
        selection[String(item.id)] = qty;
      }
    }
    return selection;
  }

  getPersistableChoices() {
    return Object.fromEntries(this.getSelectedEntries()
      .filter(({ item }) => this.canConfigureItem(item) && this.itemChoices.has(item.id))
      .map(({ item }) => [String(item.id), this.itemChoices.get(item.id)]));
  }

  /** Restaura quantidades e revalida as opções nos itens publicados. */
  restoreSelection(saved, choices) {
    const result = { restored: 0, discarded: 0 };
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return result;
    const allItems = this.getAllActiveItems();
    const byId = new Map(allItems.map((item) => [String(item.id), item]));
    for (const [id, rawQty] of Object.entries(saved)) {
      const item = byId.get(id);
      const qty = Number.isSafeInteger(rawQty) ? rawQty : 0;
      const priceMode = item ? this.getItemPriceMode(item) : '';
      let next = 0;
      if (item && qty > 0) {
        if (priceMode === 'fixed') next = Math.min(Math.max(qty, this.getMinQuantity(item)), 99);
        else if (priceMode === 'quota') next = Math.min(qty, this.getQuotaSelectionLimit(item));
        else if (priceMode === 'donation') next = 1;
      }
      if (next > 0) {
        this.cart.set(item.id, next);
        const savedChoice = choices && Object.hasOwn(choices, id) ? choices[id] : null;
        if (savedChoice && this.canConfigureItem(item)) {
          const { sizeId, halfWith, extraId } = resolveItemChoice(item, savedChoice, allItems);
          this.itemChoices.set(item.id, { sizeId, halfWith, extraId });
        }
        result.restored += 1;
      } else {
        result.discarded += 1;
      }
    }
    return result;
  }

  removeItem(item) {
    if (!item || !this.cart.has(item.id)) return false;
    this.cart.delete(item.id);
    this.itemChoices.delete(item.id);
    this.offers.delete(item.id);
    this.tradeProposals.delete(item.id);
    this.itemErrors.delete(item.id);
    if (typeof this.options.onUpdate === 'function') {
      this.options.onUpdate(this);
    }
    this.render();
    return true;
  }

  setQuantity(item, delta) {
    if (!this.isSelectable(item)) return;
    const minQty = this.getMinQuantity(item);
    const current = this.cart.get(item.id) || 0;

    if (current === 0 && delta > 0) {
      this.cart.set(item.id, minQty);
      if (this.options.isPublicPage && typeof globalThis.recordStorefrontEvent === 'function') {
        globalThis.recordStorefrontEvent('item_select', {
          itemId: item.id,
          count: minQty
        });
      }
    } else {
      const next = current + delta;
      if (next < minQty && delta < 0) {
        this.cart.delete(item.id);
      } else if (next <= 0) {
        this.cart.delete(item.id);
      } else {
        const clampedNext = Math.min(next, 99);
        const addedCount = clampedNext - current;
        this.cart.set(item.id, clampedNext);
        if (
          addedCount > 0 &&
          this.options.isPublicPage &&
          typeof globalThis.recordStorefrontEvent === 'function'
        ) {
          globalThis.recordStorefrontEvent('item_select', {
            itemId: item.id,
            count: addedCount
          });
        }
      }
    }

    if (typeof this.options.onUpdate === 'function') {
      this.options.onUpdate(this);
    }
    this.render();
  }

  toggleSingleSelect(item) {
    if (!this.isSelectable(item)) return;
    if (this.cart.has(item.id)) {
      this.cart.delete(item.id);
    } else {
      const minQty = this.getMinQuantity(item);
      this.cart.set(item.id, minQty);
      if (this.options.isPublicPage && typeof globalThis.recordStorefrontEvent === 'function') {
        globalThis.recordStorefrontEvent('item_select', {
          itemId: item.id,
          count: minQty
        });
      }
    }
    if (typeof this.options.onUpdate === 'function') {
      this.options.onUpdate(this);
    }
    this.render();
  }

  goToStage(nextStage) {
    this.validationMessage = '';
    this.activePartnerCheckout = null;
    this.stage = nextStage;
    if (typeof this.options.onUpdate === 'function') {
      this.options.onUpdate(this);
    }
    this.render();
    if (this.usesCartFlow()) {
      const heading = this.container?.querySelector?.(nextStage === 1 ? '.menu-category-title' : '.sf-stage-title');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus();
    }
  }

  renderStepper(parent) {
    const nav = document.createElement('nav');
    nav.className = this.usesCartFlow() ? 'sf-stepper sf-order-progress' : 'sf-stepper';
    nav.setAttribute('aria-label', 'Etapas do atendimento');

    const catalogType = this.getCatalogType();
    const step1Label =
      catalogType === 'booking'
        ? '1. Serviços'
        : catalogType === 'quote'
          ? '1. Itens'
          : this.usesCartFlow() ? '1. Itens' : '1. Vitrine';
    const steps = this.hasAnyOrderFields()
      ? [
          { num: 1, label: step1Label },
          { num: 2, label: '2. Seus dados' },
          { num: 3, label: '3. Revisar e enviar' }
        ]
      : [
          { num: 1, label: step1Label },
          { num: 3, label: '2. Revisar e enviar' }
        ];

    for (const step of steps) {
      const isActive = this.stage === step.num;
      const isCompleted = this.stage > step.num;
      const btn = document.createElement(this.usesCartFlow() && !isCompleted ? 'span' : 'button');
      if (!this.usesCartFlow() || isCompleted) btn.type = 'button';
      btn.className = isActive
        ? 'sf-step-pill is-active'
        : isCompleted
          ? 'sf-step-pill is-done'
          : 'sf-step-pill';
      btn.textContent = step.label;
      btn.disabled = !isCompleted && !isActive;
      if (isActive) {
        btn.setAttribute('aria-current', 'step');
      }
      if (isCompleted) {
        btn.addEventListener('click', () => this.goToStage(step.num));
      }
      nav.appendChild(btn);
    }

    parent.appendChild(nav);
  }

  render() {
    if (!this.container) return;
    if (this.options.isPreview) applyPreviewPalette(this.container, this.menu);
    this.likeButtons = [];
    if (typeof this.container.replaceChildren === 'function') {
      this.container.replaceChildren();
    } else {
      this.container.innerHTML = '';
    }

    const wrap = document.createElement('div');
    wrap.className = 'storefront-render-wrap';

    if (
      this.activePartnerCheckout &&
      (this.getCartCount() === 0 || !this.getCheckoutPlatforms().some((entry) => entry.id === this.activePartnerCheckout))
    ) {
      this.activePartnerCheckout = null;
    }

    if (this.activePartnerCheckout) {
      this.renderPartnerCheckout(wrap, this.activePartnerCheckout);
    } else {
      const focusItem = this.getFocusItem();
      if (!(this.stage === 1 && (focusItem || this.usesCartFlow()))) this.renderStepper(wrap);

      if (focusItem && this.stage === 1) {
        this.renderFocusedItem(focusItem, wrap);
      } else if (this.stage === 1) {
        this.renderStage1(wrap);
      } else if (this.stage === 2) {
        this.renderStage2(wrap);
      } else {
        this.renderStage3(wrap);
      }
    }

    this.container.appendChild(wrap);
    if (typeof this.options.onRender === 'function') {
      this.options.onRender(this);
    }
  }

  renderStage1(parent) {
    const catalogType = this.getCatalogType();
    const resolvedComponents = this.getResolvedComponents();
    const normCategories = this.getNormalizedCategories();
    const messages = this.menu?.messages || {};
    const displayTitle =
      messages.heroTitle || this.menu?.businessName || this.menu?.name || 'Vitrine';
    const displayWelcome =
      messages.welcomeText ||
      this.menu?.welcomeText ||
      'Escolha os itens desejados abaixo para continuar pelo WhatsApp.';

    if (!this.options.isPublicPage) {
      const heroSec = document.createElement('section');
      heroSec.className = 'storefront-hero';

      const eyebrow = document.createElement('p');
      eyebrow.className = 'storefront-eyebrow';
      eyebrow.textContent =
        catalogType === 'booking'
          ? 'Agendamento pelo WhatsApp'
          : catalogType === 'quote'
            ? 'Orçamento pelo WhatsApp'
            : 'Atendimento direto no WhatsApp';
      heroSec.appendChild(eyebrow);

      const h1 = document.createElement('h3');
      h1.className = 'sf-preview-hero-title';
      h1.textContent = displayTitle;
      heroSec.appendChild(h1);

      const subtitle = document.createElement('p');
      subtitle.className = 'storefront-subtitle';
      subtitle.textContent = displayWelcome;
      heroSec.appendChild(subtitle);

      if (normCategories.length > 0) {
        const chipsDiv = document.createElement('nav');
        chipsDiv.className = 'category-chips';
        chipsDiv.setAttribute('aria-label', 'Categorias');

        for (const cat of normCategories) {
          const a = document.createElement('a');
          a.className = 'category-chip';
          a.href = `#${this.idPrefix}-cat-${cat.id}`;
          a.textContent = cat.name;
          chipsDiv.appendChild(a);
        }
        heroSec.appendChild(chipsDiv);
      }

      parent.appendChild(heroSec);
    }

    const catalogContainer = document.createElement('div');
    catalogContainer.className = 'storefront-catalog';

    if (normCategories.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'storefront-status';
      empty.textContent = this.options.isPreview
        ? 'Adicione categorias e itens para visualizar sua vitrine ao vivo aqui.'
        : 'Nenhum item ativo disponível neste momento.';
      catalogContainer.appendChild(empty);
      parent.appendChild(catalogContainer);
      return;
    }

    for (const cat of normCategories) {
      const catSec = document.createElement('section');
      catSec.className = 'menu-category';
      catSec.id = this.options.isPublicPage ? `cat-${cat.id}` : `${this.idPrefix}-cat-${cat.id}`;

      const catHeader = document.createElement('div');
      catHeader.className = 'menu-category-header';

      const h2 = document.createElement('h2');
      h2.className = 'menu-category-title';
      h2.textContent = cat.name;

      const countSpan = document.createElement('span');
      countSpan.className = 'menu-category-count';
      countSpan.textContent =
        cat.items.length === 1 ? '1 opção' : `${cat.items.length} opções`;

      if (cat.imageUrl && /^https:\/\//i.test(cat.imageUrl)) {
        const photo = document.createElement('img');
        photo.className = 'category-photo';
        photo.width = photo.height = 48;
        photo.loading = 'lazy';
        photo.alt = '';
        photo.src = cat.imageUrl;
        catHeader.appendChild(photo);
      }
      catHeader.appendChild(h2);
      catHeader.appendChild(countSpan);
      catSec.appendChild(catHeader);

      const hasSections = cat.items.some(item => item && typeof item.section === 'string' && item.section.trim());

      if (hasSections) {
        const sectionsMap = new Map();
        const defaultSectionKey = '';
        
        for (const item of cat.items) {
          if (!item) continue;
          const secName = (typeof item.section === 'string' && item.section.trim()) || defaultSectionKey;
          if (!sectionsMap.has(secName)) {
            sectionsMap.set(secName, []);
          }
          sectionsMap.get(secName).push(item);
        }
        
        for (const [secName, secItems] of sectionsMap.entries()) {
          if (secName) {
            const secHeader = document.createElement('h3');
            secHeader.className = 'menu-section-title';
            secHeader.textContent = secName;
            catSec.appendChild(secHeader);
          }
          
          const secGrid = document.createElement('div');
          secGrid.className = 'menu-items-grid';
          
          for (const item of secItems) {
            this.renderItemCard(item, secGrid, resolvedComponents, catalogType);
          }
          
          catSec.appendChild(secGrid);
        }
      } else {
        const grid = document.createElement('div');
        grid.className = 'menu-items-grid';
        for (const item of cat.items) {
          this.renderItemCard(item, grid, resolvedComponents, catalogType);
        }
        catSec.appendChild(grid);
      }

      catalogContainer.appendChild(catSec);
    }

    parent.appendChild(catalogContainer);
    this.renderCartBar(parent);
  }

  /** Item em foco (página do item): `options.focusItemId` presente entre os itens ativos. */
  getFocusItem() {
    const focusId = this.options.focusItemId;
    if (!focusId) return null;
    return this.getVisibleItems().find((item) => String(item.id) === String(focusId)) ?? null;
  }

  /** Página do item: só o controle de seleção do cartão e a barra da seleção. */
  renderFocusedItem(item, parent) {
    const holder = document.createElement('div');
    holder.className = 'sf-focus-item';
    holder.setAttribute('data-item-id', String(item.id));
    holder.appendChild(this.renderItemFooter(item, this.getResolvedComponents(), this.getCatalogType()));
    parent.appendChild(holder);
    this.renderCartBar(parent);
  }

  renderCartBar(parent) {
    const catalogType = this.getCatalogType();
    const cartCount = this.getCartCount();
    if (cartCount > 0) {
      const cartBar = document.createElement('div');
      cartBar.className = this.usesCartFlow() ? 'storefront-cart-bar sf-menu-cart' : 'storefront-cart-bar';
      cartBar.setAttribute('role', 'region');
      cartBar.setAttribute('aria-label', 'Resumo da seleção');

      const info = document.createElement('div');
      info.className = 'cart-bar-info';

      const summary = this.getSelectionSummary();
      const countStrong = document.createElement('strong');
      countStrong.textContent = this.usesCartFlow()
        ? `${cartCount} ${cartCount === 1 ? 'item' : 'itens'}`
        : summary.countText;
      info.appendChild(countStrong);

      for (const [text, className] of [
        [summary.totalText, 'cart-bar-total'],
        [summary.quotaText, 'cart-bar-total sf-cart-quota-total'],
        [summary.durationText, 'cart-bar-total']
      ]) {
        if (!text) continue;
        const value = document.createElement('span');
        value.className = className;
        value.textContent = text;
        info.appendChild(value);
      }

      const advBtn = document.createElement('button');
      advBtn.type = 'button';
      advBtn.className = 'whatsapp-order-button sf-cart-advance-btn';
      advBtn.textContent = this.hasAnyOrderFields()
        ? catalogType === 'booking'
          ? 'Escolher dia e horário'
          : 'Preencher dados'
        : 'Revisar pedido';
      if (this.usesCartFlow()) advBtn.textContent = 'Ver carrinho';
      advBtn.addEventListener('click', () => {
        if (this.usesCartFlow() && this.options.openCart?.(advBtn)) return;
        this.goToStage(this.hasAnyOrderFields() ? 2 : 3);
      });

      cartBar.appendChild(info);
      cartBar.appendChild(advBtn);
      parent.appendChild(cartBar);
    }
  }

  getAuctionNowMs() {
    return Date.now() + this.auctionClockOffsetMs;
  }

  setAuctionBoard(board) {
    if (!board || !Array.isArray(board.lots)) return;
    const serverNowMs = Date.parse(board.serverNow);
    if (Number.isFinite(serverNowMs)) {
      this.auctionClockOffsetMs = serverNowMs - Date.now();
    }
    for (const lot of board.lots) {
      if (lot && typeof lot.itemId === 'string') this.auctionBoard.set(lot.itemId, lot);
    }
    this.requestAuctionRender();
  }

  isAuctionInteractionActive() {
    if (this.bidDialog?.open) return true;
    const active = globalThis.document?.activeElement;
    return Boolean(active && typeof active.closest === 'function' && active.closest('.sf-auction'));
  }

  requestAuctionRender() {
    if (this.stage !== 1) return;
    if (this.isAuctionInteractionActive()) {
      this.auctionRenderPending = true;
      return;
    }
    this.auctionRenderPending = false;
    this.render();
  }

  getAuctionLot(item) {
    const fromBoard = this.auctionBoard.get(item.id);
    if (fromBoard) return fromBoard;
    const terms = getAuctionTerms(item);
    return {
      itemId: item.id,
      status: Date.parse(terms.scheduledEndsAt) > this.getAuctionNowMs() ? 'open' : 'closed',
      endsAt: terms.scheduledEndsAt,
      scheduledEndsAt: terms.scheduledEndsAt,
      startCents: terms.startCents,
      incrementCents: terms.incrementCents,
      currentCents: null,
      nextMinCents: terms.startCents,
      bidCount: 0,
      leadingRef: null,
      recentBids: []
    };
  }

  renderAuctionFooter(item, footer, isInactive) {
    footer.classList.add('sf-footer-stacked', 'sf-auction');
    const lot = this.getAuctionLot(item);
    const remainingMs = Date.parse(lot.endsAt) - this.getAuctionNowMs();
    const isOpen = lot.status === 'open' && remainingMs > 0;
    const hasBids = Number.isSafeInteger(lot.currentCents) && lot.currentCents > 0;
    const bidCountText = lot.bidCount === 1 ? '1 lance' : `${lot.bidCount || 0} lances`;

    const header = document.createElement('div');
    header.className = 'sf-offer-header';
    const headline = document.createElement('span');
    headline.className = 'menu-item-price sf-offer-headline';
    headline.textContent = isOpen
      ? hasBids
        ? `Lance atual ${this.formatPrice(lot.currentCents)}`
        : `Lance inicial ${this.formatPrice(lot.startCents)}`
      : hasBids
        ? `Arrematado por ${this.formatPrice(lot.currentCents)}`
        : 'Encerrado sem lances';
    header.appendChild(headline);
    const statusPill = document.createElement('span');
    statusPill.className = isOpen ? 'sf-auction-status is-open' : 'sf-auction-status is-closed';
    statusPill.textContent = isOpen ? 'Aberto' : 'Encerrado';
    header.appendChild(statusPill);
    footer.appendChild(header);

    const meta = document.createElement('p');
    meta.className = 'sf-auction-meta';
    meta.textContent = isOpen
      ? `${bidCountText} · encerra ${formatAuctionDeadline(lot.endsAt)} · faltam ${formatRemaining(remainingMs)}`
      : `${bidCountText} · encerrado ${formatAuctionDeadline(lot.endsAt)}`;
    footer.appendChild(meta);

    const mine = this.myAuctionBids.get(item.id);
    if (mine?.refs.size) {
      const standing = document.createElement('p');
      standing.setAttribute('role', 'status');
      const leading = lot.leadingRef && mine.refs.has(lot.leadingRef);
      standing.className = leading ? 'sf-auction-standing is-leading' : 'sf-auction-standing';
      standing.textContent = leading
        ? isOpen
          ? 'Você está na frente.'
          : 'Seu lance venceu. A vitrine vai combinar com você pelo WhatsApp.'
        : isOpen
          ? `Seu lance foi superado. Próximo mínimo: ${this.formatPrice(lot.nextMinCents)}.`
          : 'O leilão encerrou com outro lance vencedor.';
      footer.appendChild(standing);
    }

    if (Array.isArray(lot.recentBids) && lot.recentBids.length > 0) {
      const history = document.createElement('ul');
      history.className = 'sf-auction-history';
      history.setAttribute('aria-label', `Últimos lances em ${item.name || 'item'}`);
      for (const entry of lot.recentBids.slice(0, 3)) {
        const li = document.createElement('li');
        const placed = new Date(entry.placedAt);
        const time = Number.isNaN(placed.getTime())
          ? ''
          : ` · ${String(placed.getHours()).padStart(2, '0')}:${String(placed.getMinutes()).padStart(2, '0')}`;
        li.textContent = `${this.formatPrice(entry.amountCents)}${time}`;
        history.appendChild(li);
      }
      footer.appendChild(history);
    }

    if (!isOpen) return;

    const minNote = document.createElement('span');
    minNote.className = 'sf-offer-min';
    minNote.textContent = `Próximo lance: a partir de ${this.formatPrice(lot.nextMinCents)} · incremento ${this.formatPrice(lot.incrementCents)}`;
    footer.appendChild(minNote);

    const canBid = Boolean(this.options.auctionClient) && !isInactive;
    const row = document.createElement('div');
    row.className = 'sf-inline-interaction';
    const inputId = `${this.idPrefix}-bid-${item.id}`;
    const label = document.createElement('label');
    label.className = 'sf-field-label';
    label.setAttribute('for', inputId);
    label.textContent = 'Seu lance';
    const input = document.createElement('input');
    input.type = 'text';
    input.id = inputId;
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.className = 'sf-input sf-offer-input';
    input.placeholder = `Mínimo ${this.formatPrice(lot.nextMinCents)}`;
    input.disabled = !canBid;
    input.value = this.auctionInputs.get(item.id) || '';
    input.addEventListener('input', () => {
      const digits = input.value.replace(/\D/g, '').slice(0, 11);
      input.value = digits
        ? `R$ ${parseInt(digits.slice(0, -2) || '0', 10).toLocaleString('pt-BR')},${digits.slice(-2).padStart(2, '0')}`
        : '';
      this.auctionInputs.set(item.id, input.value);
    });
    input.addEventListener('blur', () => {
      if (this.auctionRenderPending && !this.bidDialog?.open) {
        setTimeout(() => this.requestAuctionRender(), 0);
      }
    });
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'whatsapp-order-button';
    button.disabled = !canBid;
    button.textContent = 'Dar lance';
    button.addEventListener('click', () => this.startBid(item, input.value));
    row.appendChild(label);
    row.appendChild(input);
    row.appendChild(button);
    footer.appendChild(row);

    if (!this.options.auctionClient) {
      const previewNote = document.createElement('p');
      previewNote.className = 'sf-auction-meta';
      previewNote.textContent = 'Os lances ficam disponíveis na vitrine publicada.';
      footer.appendChild(previewNote);
    }

    const errText = this.itemErrors.get(item.id);
    if (errText) {
      const errEl = document.createElement('p');
      errEl.className = 'sf-item-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = errText;
      footer.appendChild(errEl);
    }

    const notice = this.auctionNotices.get(item.id);
    if (notice) {
      const ok = document.createElement('p');
      ok.className = 'sf-auction-success';
      ok.setAttribute('role', 'status');
      ok.textContent = notice;
      footer.appendChild(ok);
      const href = buildWhatsappHref(
        this.options.targetWhatsapp || this.menu?.whatsapp,
        withMilaRelayPrefix(
          `Olá! Dei um lance de ${this.formatPrice(mine?.lastAmountCents || 0)} no item "${item.name || 'Item'}" da vitrine. Meu nome é ${this.bidderProfile.name}.`,
          this.getOrderRelay(),
          this.menu?.name || this.menu?.businessName || ''
        )
      );
      if (href) {
        const link = document.createElement('a');
        link.className = 'sf-secondary-button sf-auction-whatsapp';
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Avisar pelo WhatsApp';
        footer.appendChild(link);
      }
    }
  }

  startBid(item, rawValue) {
    const lot = this.getAuctionLot(item);
    const digits = String(rawValue ?? '').replace(/\D/g, '');
    const cents = parseInt(digits, 10) || 0;
    this.auctionNotices.delete(item.id);
    if (cents < lot.nextMinCents) {
      this.itemErrors.set(item.id, auctionErrorMessage('BID_TOO_LOW', { requiredCents: lot.nextMinCents }));
      this.render();
      return false;
    }
    this.itemErrors.delete(item.id);
    this.openBidDialog(item, cents);
    return true;
  }

  ensureBidDialog() {
    if (this.bidDialog) return this.bidDialog;
    const doc = globalThis.document;
    const dialog = doc.createElement('dialog');
    dialog.className = 'sf-bid-dialog';
    dialog.setAttribute('aria-labelledby', `${this.idPrefix}-bid-title`);

    const form = doc.createElement('form');
    form.className = 'sf-bid-form';
    form.noValidate = true;

    const title = doc.createElement('h2');
    title.id = `${this.idPrefix}-bid-title`;
    title.className = 'sf-bid-title';
    title.textContent = 'Confirmar lance';
    form.appendChild(title);

    const summary = doc.createElement('p');
    summary.className = 'sf-bid-summary';
    form.appendChild(summary);

    const field = (id, labelText, attrs) => {
      const group = doc.createElement('div');
      group.className = 'sf-field-group';
      const label = doc.createElement('label');
      label.className = 'sf-field-label';
      label.setAttribute('for', id);
      label.textContent = labelText;
      const input = doc.createElement('input');
      input.id = id;
      input.className = 'sf-input';
      Object.assign(input, attrs);
      group.appendChild(label);
      group.appendChild(input);
      form.appendChild(group);
      return input;
    };
    const nameInput = field(`${this.idPrefix}-bid-name`, 'Seu nome', {
      type: 'text',
      autocomplete: 'name',
      maxLength: 60,
      required: true
    });
    const phoneInput = field(`${this.idPrefix}-bid-whatsapp`, 'Seu WhatsApp', {
      type: 'tel',
      inputMode: 'tel',
      autocomplete: 'tel',
      maxLength: 20,
      placeholder: '(51) 99999-9999',
      required: true
    });

    const consentLabel = doc.createElement('label');
    consentLabel.className = 'sf-bid-consent';
    const consent = doc.createElement('input');
    consent.type = 'checkbox';
    consent.id = `${this.idPrefix}-bid-consent`;
    const consentText = doc.createElement('span');
    consentText.textContent =
      'Autorizo enviar meu nome e WhatsApp à vitrine para combinar este leilão. Eles não aparecem para outros visitantes.';
    consentLabel.appendChild(consent);
    consentLabel.appendChild(consentText);
    form.appendChild(consentLabel);

    const trap = doc.createElement('div');
    trap.className = 'sf-bid-trap';
    trap.setAttribute('aria-hidden', 'true');
    const trapInput = doc.createElement('input');
    trapInput.type = 'text';
    trapInput.name = 'website';
    trapInput.tabIndex = -1;
    trapInput.autocomplete = 'off';
    trap.appendChild(trapInput);
    form.appendChild(trap);

    const error = doc.createElement('p');
    error.className = 'sf-item-error';
    error.setAttribute('role', 'alert');
    form.appendChild(error);

    const actions = doc.createElement('div');
    actions.className = 'sf-bid-actions';
    const cancel = doc.createElement('button');
    cancel.type = 'button';
    cancel.className = 'sf-secondary-button';
    cancel.textContent = 'Cancelar';
    const confirm = doc.createElement('button');
    confirm.type = 'submit';
    confirm.className = 'whatsapp-order-button';
    confirm.textContent = 'Confirmar lance';
    actions.appendChild(cancel);
    actions.appendChild(confirm);
    form.appendChild(actions);
    dialog.appendChild(form);

    cancel.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (this.auctionRenderPending) this.requestAuctionRender();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submitBidDialog();
    });

    doc.body.appendChild(dialog);
    this.bidDialog = dialog;
    this.bidDialogParts = { summary, nameInput, phoneInput, consent, trapInput, error, confirm };
    return dialog;
  }

  openBidDialog(item, amountCents) {
    const dialog = this.ensureBidDialog();
    const parts = this.bidDialogParts;
    this.pendingBid = { item, amountCents };
    parts.summary.textContent = `Lance de ${this.formatPrice(amountCents)} em ${item.name || 'item'}.`;
    parts.nameInput.value = this.bidderProfile.name;
    parts.phoneInput.value = this.bidderProfile.whatsapp;
    parts.error.textContent = '';
    parts.confirm.disabled = false;
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    parts.nameInput.focus?.();
  }

  async submitBidDialog() {
    const parts = this.bidDialogParts;
    const pending = this.pendingBid;
    if (!parts || !pending || !this.options.auctionClient) return false;
    const name = normalizeBidderName(parts.nameInput.value);
    const whatsapp = normalizeBidderWhatsapp(parts.phoneInput.value);
    if (!name) {
      parts.error.textContent = 'Informe seu nome (2 a 60 caracteres).';
      return false;
    }
    if (!whatsapp) {
      parts.error.textContent = 'Informe um WhatsApp válido com DDD.';
      return false;
    }
    if (!parts.consent.checked) {
      parts.error.textContent = 'Marque a autorização para enviar seu contato à vitrine.';
      return false;
    }
    parts.confirm.disabled = true;
    parts.error.textContent = '';
    this.bidderProfile = { name, whatsapp: parts.phoneInput.value };
    const result = await this.options.auctionClient.placeBid({
      itemId: pending.item.id,
      amountCents: pending.amountCents,
      name,
      whatsapp,
      consent: true,
      website: parts.trapInput.value
    });
    parts.confirm.disabled = false;
    if (!result?.ok) {
      const code = result?.error?.code;
      parts.error.textContent = auctionErrorMessage(code, result?.error ?? {});
      if (code === 'BID_TOO_LOW' || code === 'AUCTION_CLOSED') {
        this.options.auctionClient.refresh?.();
      }
      return false;
    }
    const itemId = pending.item.id;
    if (result.lot) this.auctionBoard.set(itemId, result.lot);
    const mine = this.myAuctionBids.get(itemId) ?? { refs: new Set(), lastAmountCents: 0 };
    if (result.bid?.ref) mine.refs.add(result.bid.ref);
    mine.lastAmountCents = pending.amountCents;
    this.myAuctionBids.set(itemId, mine);
    this.auctionInputs.delete(itemId);
    this.itemErrors.delete(itemId);
    this.auctionNotices.set(itemId, `Lance de ${this.formatPrice(pending.amountCents)} registrado.`);
    this.pendingBid = null;
    if (this.options.isPublicPage && typeof globalThis.recordStorefrontEvent === 'function') {
      globalThis.recordStorefrontEvent('item_select', { itemId, count: 1 });
    }
    this.bidDialog.close?.();
    this.auctionRenderPending = false;
    this.render();
    return true;
  }

  submitOffer(item, rawText) {
    if (!this.isSelectable(item)) return false;
    const digits = String(rawText ?? '').replace(/\D/g, '');
    const cents = parseInt(digits, 10) || 0;
    const minCents = Number.isInteger(item.priceCents) && item.priceCents > 0 ? item.priceCents : 0;

    if (cents <= 0) {
      this.itemErrors.set(item.id, 'Informe o valor do seu lance.');
      this.cart.delete(item.id);
      this.render();
      return false;
    }

    if (minCents > 0 && cents < minCents) {
      this.itemErrors.set(
        item.id,
        `O lance mínimo para este item é ${this.formatPrice(minCents)}.`
      );
      this.cart.delete(item.id);
      this.render();
      return false;
    }

    this.itemErrors.delete(item.id);
    this.offers.set(item.id, cents);
    this.cart.set(item.id, 1);
    if (this.options.isPublicPage && typeof globalThis.recordStorefrontEvent === 'function') {
      globalThis.recordStorefrontEvent('item_select', {
        itemId: item.id,
        count: 1
      });
    }
    if (typeof this.options.onUpdate === 'function') {
      this.options.onUpdate(this);
    }
    this.render();
    return true;
  }

  submitTrade(item, proposalText) {
    if (!this.isSelectable(item)) return false;
    const cleaned = String(proposalText ?? '').trim();
    if (!cleaned) {
      this.itemErrors.set(item.id, 'Informe o que você oferece em troca.');
      this.cart.delete(item.id);
      this.render();
      return false;
    }
    this.itemErrors.delete(item.id);
    this.tradeProposals.set(item.id, cleaned);
    this.cart.set(item.id, 1);
    if (this.options.isPublicPage && typeof globalThis.recordStorefrontEvent === 'function') {
      globalThis.recordStorefrontEvent('item_select', {
        itemId: item.id,
        count: 1
      });
    }
    if (typeof this.options.onUpdate === 'function') {
      this.options.onUpdate(this);
    }
    this.render();
    return true;
  }

  renderLikeButton(item, parent, cardBody) {
    const likes = this.options.likes;
    if (!this.options.isPublicPage || !likes || !item?.id || item.active === false) return;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sf-like-button';
    button.setAttribute('data-like-item-id', String(item.id));

    if (typeof document.createElementNS === 'function') {
      const svgNs = 'http://www.w3.org/2000/svg';
      const icon = document.createElementNS(svgNs, 'svg');
      icon.setAttribute('class', 'sf-like-icon');
      icon.setAttribute('width', '20');
      icon.setAttribute('height', '20');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.setAttribute('aria-hidden', 'true');
      icon.setAttribute('focusable', 'false');
      const path = document.createElementNS(svgNs, 'path');
      path.setAttribute(
        'd',
        'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z'
      );
      icon.appendChild(path);
      button.appendChild(icon);
    }

    const countSpan = document.createElement('span');
    countSpan.className = 'sf-like-count';
    countSpan.setAttribute('aria-hidden', 'true');
    button.appendChild(countSpan);

    const entry = {
      itemId: String(item.id),
      name: item.name || 'este item',
      button,
      countSpan,
      cardBody,
      notice: null
    };
    button.addEventListener('click', () => {
      likes.toggle(entry.itemId);
    });

    this.likeButtons.push(entry);
    this.updateLikeButton(entry);
    parent.appendChild(button);
  }

  updateLikeButton(entry) {
    const state = this.options.likes.getState(entry.itemId);
    const { button } = entry;
    const countLabel = state.count === 1 ? '1 curtida' : `${state.count} curtidas`;

    button.hidden = !state.available;
    if (state.liked) button.classList.add('is-liked');
    else button.classList.remove('is-liked');
    button.setAttribute('aria-pressed', state.liked ? 'true' : 'false');
    button.setAttribute('aria-busy', state.pending ? 'true' : 'false');
    button.setAttribute('aria-label', `Curtir ${entry.name} (${countLabel})`);
    button.title = state.liked ? 'Remover curtida' : 'Curtir';
    entry.countSpan.textContent = state.count > 0 ? String(state.count) : '';
    return state;
  }

  syncLikeButtons(itemId = null, message = '') {
    for (const entry of this.likeButtons) {
      if (itemId !== null && entry.itemId !== itemId) continue;
      const state = this.updateLikeButton(entry);
      if (itemId === null) continue;

      if (state.pending && state.liked) {
        entry.button.classList.add('is-popping');
        entry.button.addEventListener(
          'animationend',
          () => entry.button.classList.remove('is-popping'),
          { once: true }
        );
      }

      if (message && entry.cardBody && !entry.notice) {
        entry.notice = document.createElement('p');
        entry.notice.className = 'sf-item-error sf-like-error';
        entry.notice.setAttribute('role', 'status');
        entry.cardBody.appendChild(entry.notice);
      }
      if (entry.notice) {
        entry.notice.textContent = message;
        entry.notice.hidden = !message;
      }
    }
  }

  renderItemCard(item, grid, resolvedComponents, catalogType) {
    if (!item) return;
    const isInactive = item.active === false;
    if (isInactive && !this.options.isPreview) return;

    const priceMode = this.getItemPriceMode(item);
    const qty = this.cart.get(item.id) || 0;
    const soon = isItemSoon(item);
    const card = document.createElement('article');
    card.className = isInactive
      ? 'menu-item-card is-inactive'
      : soon
        ? 'menu-item-card is-soon'
        : qty > 0
          ? 'menu-item-card is-selected'
          : 'menu-item-card';
    if (item.id) {
      card.setAttribute('data-item-id', String(item.id));
    }

    const body = document.createElement('div');
    body.className = 'menu-item-body';

    if (resolvedComponents.photo && typeof item.imageUrl === 'string' && item.imageUrl.trim()) {
      const img = document.createElement('img');
      img.src = item.imageUrl.trim();
      img.alt = item.name || 'Foto do item';
      img.width = 640;
      img.height = 360;
      img.loading = 'lazy';
      img.className = 'menu-item-photo';
      body.appendChild(img);
    }

    if (resolvedComponents.name !== false) {
      const titleRow = document.createElement('div');
      titleRow.className = 'sf-item-title-row';

      const title = document.createElement('h3');
      title.className = 'menu-item-title';
      title.textContent = item.name || 'Item sem nome';
      titleRow.appendChild(title);

      if (priceMode !== 'fixed') {
        const modeBadge = document.createElement('span');
        modeBadge.className = `sf-mode-badge sf-mode-${priceMode}`;
        modeBadge.textContent =
          priceMode === 'offer'
            ? isAuctionItem(item) ? 'Leilão' : 'Lance'
            : priceMode === 'donation'
              ? 'Doação'
              : priceMode === 'quota'
                ? 'Cotas'
                : 'Troca';
        titleRow.appendChild(modeBadge);
      }

      if (soon) {
        const soonBadge = document.createElement('span');
        soonBadge.className = 'sf-soon-badge';
        soonBadge.textContent = soonBadgeText(item);
        titleRow.appendChild(soonBadge);
      }

      if (isInactive) {
        const hiddenBadge = document.createElement('span');
        hiddenBadge.className = 'sf-hidden-badge';
        hiddenBadge.textContent = 'Oculto';
        titleRow.appendChild(hiddenBadge);
      }

      this.renderLikeButton(item, titleRow, body);
      body.appendChild(titleRow);
    } else {
      this.renderLikeButton(item, body, body);
    }

    if (resolvedComponents.description && typeof item.description === 'string' && item.description.trim()) {
      const desc = document.createElement('p');
      desc.className = 'menu-item-description';
      desc.textContent = item.description.trim();
      body.appendChild(desc);
    }

    const detailsHref = typeof this.options.itemHref === 'function' && hasItemPageContent(item)
      ? this.options.itemHref(item)
      : '';
    if (detailsHref) {
      const detailsLink = document.createElement('a');
      detailsLink.className = 'sf-item-details-link';
      detailsLink.href = detailsHref;
      detailsLink.textContent = 'Ver detalhes';
      detailsLink.setAttribute('aria-label', `Ver detalhes de ${item.name || 'item'}`);
      body.appendChild(detailsLink);
    }

    if (priceMode === 'fixed' && hasItemOptions(item) && !this.canConfigureItem(item) && !soon) {
      this.renderItemOptions(item, body, isInactive);
    }

    if (priceMode === 'donation' && typeof item.conditions === 'string' && item.conditions.trim()) {
      const condP = document.createElement('p');
      condP.className = 'sf-item-condition-note';
      condP.textContent = `Condições: ${item.conditions.trim()}`;
      body.appendChild(condP);
    }

    if (priceMode === 'trade' && typeof item.tradeFor === 'string' && item.tradeFor.trim()) {
      const tradeP = document.createElement('p');
      tradeP.className = 'sf-item-condition-note';
      tradeP.textContent = `Aceito em troca: ${item.tradeFor.trim()}`;
      body.appendChild(tradeP);
    }

    if (priceMode === 'quota') {
      this.renderQuotaDetails(item, body);
    }

    const showDuration = Boolean(resolvedComponents.durationMinutes && item.durationMinutes > 0);
    const showMinQty = Boolean(
      priceMode === 'fixed' && resolvedComponents.minQuantity && item.minQuantity > 1
    );
    if (showDuration || showMinQty) {
      const metaRow = document.createElement('div');
      metaRow.className = 'sf-item-meta-row';
      if (showDuration) {
        const durPill = document.createElement('span');
        durPill.className = 'sf-meta-pill';
        durPill.textContent = `Duração: ${item.durationMinutes} min`;
        metaRow.appendChild(durPill);
      }
      if (showMinQty) {
        const minPill = document.createElement('span');
        minPill.className = 'sf-meta-pill';
        minPill.textContent = `Pedido mínimo: ${item.minQuantity} un.`;
        metaRow.appendChild(minPill);
      }
      body.appendChild(metaRow);
    }

    card.appendChild(body);
    card.appendChild(this.renderItemFooter(item, resolvedComponents, catalogType));
    grid.appendChild(card);
  }

  /** Item "Em breve": sem quantidade nem seleção; só o "Avise-me pelo WhatsApp". */
  renderSoonFooter(item, resolvedComponents, catalogType) {
    const footer = document.createElement('div');
    footer.className = 'menu-item-footer sf-footer-stacked sf-soon-footer';
    const priceMode = this.getItemPriceMode(item);
    const focused = Boolean(this.options.focusItemId);
    if (
      !focused &&
      priceMode === 'fixed' &&
      resolvedComponents.price &&
      (catalogType !== 'quote' || item.priceCents > 0)
    ) {
      const price = document.createElement('span');
      price.className = 'menu-item-price';
      price.textContent = this.formatPrice(item.priceCents);
      footer.appendChild(price);
    }
    if (focused) {
      const note = document.createElement('p');
      note.className = 'sf-soon-note';
      note.textContent = 'Ainda não dá para escolher este item. Peça para ser avisado(a) quando estiver disponível.';
      footer.appendChild(note);
    }
    const href = buildNotifyHref(this.menu, item);
    if (!href) return footer;
    const link = document.createElement('a');
    link.className = 'whatsapp-order-button sf-notify-button';
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('data-notify-item', String(item.id));
    link.setAttribute('aria-label', `${NOTIFY_BUTTON_LABEL}: ${item.name || 'item'}`);
    link.textContent = NOTIFY_BUTTON_LABEL;
    link.addEventListener('click', () => {
      if (this.options.isPublicPage && typeof globalThis.recordStorefrontEvent === 'function') {
        globalThis.recordStorefrontEvent(NOTIFY_CLICK_METRIC);
      }
    });
    footer.appendChild(link);
    return footer;
  }

  /** Controle de seleção do item (rodapé do cartão), também usado na página do item. */
  renderItemFooter(item, resolvedComponents, catalogType) {
    if (isItemSoon(item)) return this.renderSoonFooter(item, resolvedComponents, catalogType);
    const isInactive = item.active === false;
    const priceMode = this.getItemPriceMode(item);
    const qty = this.cart.get(item.id) || 0;
    const footer = document.createElement('div');
    footer.className = 'menu-item-footer';

    const hasPositivePrice = Number.isInteger(item.priceCents) && item.priceCents > 0;

    if (this.canConfigureItem(item)) {
      footer.classList.add('sf-configurable-footer');
      if (resolvedComponents.price) {
        const price = document.createElement('span');
        price.className = 'menu-item-price';
        const startingPrice = item.sizes?.length ? Math.min(...item.sizes.map((size) => size.priceCents)) : item.priceCents;
        price.textContent = qty > 0 ? this.formatPrice(this.getUnitPrice(item))
          : `${item.sizes?.length ? 'A partir de ' : ''}${this.formatPrice(startingPrice)}`;
        footer.appendChild(price);
      }
      const choose = document.createElement('button');
      choose.type = 'button';
      choose.className = 'whatsapp-order-button sf-configure-item';
      choose.textContent = qty ? `Editar · ${qty} no carrinho` : 'Escolher opções';
      choose.setAttribute('aria-label', `${choose.textContent} · ${item.name || 'Item'}`);
      choose.setAttribute('aria-haspopup', 'dialog');
      choose.dataset.focusKey = `configure:${item.id}`;
      choose.addEventListener('click', () => this.openItemConfiguration(item, choose));
      footer.appendChild(choose);
      if (qty) {
        const summary = document.createElement('p');
        summary.className = 'sf-config-summary';
        summary.textContent = this.getItemChoiceLabel(item);
        footer.appendChild(summary);
      }
      return footer;
    }

    if (priceMode === 'offer' && isAuctionItem(item)) {
      this.renderAuctionFooter(item, footer, isInactive);
    } else if (priceMode === 'offer') {
      footer.classList.add('sf-footer-stacked');
      const offerHeader = document.createElement('div');
      offerHeader.className = 'sf-offer-header';

      const offerLabel = document.createElement('span');
      offerLabel.className = 'menu-item-price sf-offer-headline';
      offerLabel.textContent = 'Faça sua oferta';
      offerHeader.appendChild(offerLabel);

      if (hasPositivePrice) {
        const minSpan = document.createElement('span');
        minSpan.className = 'sf-offer-min';
        minSpan.textContent = `a partir de ${this.formatPrice(item.priceCents)}`;
        offerHeader.appendChild(minSpan);
      }
      footer.appendChild(offerHeader);

      const offerFormRow = document.createElement('div');
      offerFormRow.className = 'sf-inline-interaction';

      const inputId = `${this.idPrefix}-offer-${item.id}`;
      const inputLabel = document.createElement('label');
      inputLabel.className = 'sf-field-label';
      inputLabel.setAttribute('for', inputId);
      inputLabel.textContent = 'Seu lance';

      const offerInput = document.createElement('input');
      offerInput.type = 'text';
      offerInput.id = inputId;
      offerInput.inputMode = 'numeric';
      offerInput.className = 'sf-input sf-offer-input';
      offerInput.placeholder = hasPositivePrice
        ? `Ex.: ${this.formatPrice(item.priceCents)}`
        : 'Ex.: R$ 50,00';
      offerInput.disabled = isInactive;
      const savedOffer = this.offers.get(item.id);
      if (savedOffer > 0) {
        offerInput.value = this.formatPrice(savedOffer);
      }
      offerInput.addEventListener('input', () => {
        const rawDigits = offerInput.value.replace(/\D/g, '');
        if (!rawDigits) {
          offerInput.value = '';
          return;
        }
        const intPart = parseInt(rawDigits.slice(0, -2) || '0', 10).toLocaleString('pt-BR');
        const decPart = rawDigits.slice(-2).padStart(2, '0');
        offerInput.value = `R$ ${intPart},${decPart}`;
      });

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = qty > 0 ? 'whatsapp-order-button is-selected' : 'whatsapp-order-button';
      actionBtn.disabled = isInactive;
      actionBtn.textContent = qty > 0 ? 'Atualizar lance' : 'Incluir lance';
      actionBtn.addEventListener('click', () => {
        this.submitOffer(item, offerInput.value);
      });

      offerFormRow.appendChild(inputLabel);
      offerFormRow.appendChild(offerInput);
      offerFormRow.appendChild(actionBtn);

      if (qty > 0) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'sf-secondary-button sf-remove-inline-btn';
        removeBtn.textContent = 'Remover';
        removeBtn.addEventListener('click', () => {
          this.cart.delete(item.id);
          this.offers.delete(item.id);
          this.itemErrors.delete(item.id);
          this.render();
        });
        offerFormRow.appendChild(removeBtn);
      }

      footer.appendChild(offerFormRow);

      const errText = this.itemErrors.get(item.id);
      if (errText) {
        const errEl = document.createElement('p');
        errEl.className = 'sf-item-error';
        errEl.setAttribute('role', 'alert');
        errEl.textContent = errText;
        footer.appendChild(errEl);
      }
    } else if (priceMode === 'donation') {
      const donationBadge = document.createElement('span');
      donationBadge.className = 'sf-quote-tag sf-donation-tag';
      donationBadge.textContent = 'Doação';
      footer.appendChild(donationBadge);

      const donateBtn = document.createElement('button');
      donateBtn.type = 'button';
      donateBtn.className = qty > 0 ? 'whatsapp-order-button is-selected' : 'whatsapp-order-button';
      donateBtn.disabled = isInactive;
      donateBtn.setAttribute('aria-pressed', qty > 0 ? 'true' : 'false');
      donateBtn.textContent = qty > 0 ? 'Selecionado' : 'Quero receber';
      donateBtn.addEventListener('click', () => this.toggleSingleSelect(item));
      footer.appendChild(donateBtn);
    } else if (priceMode === 'quota') {
      this.renderQuotaFooter(item, footer, qty, isInactive);
    } else if (priceMode === 'trade') {
      footer.classList.add('sf-footer-stacked');
      const tradeHeader = document.createElement('div');
      tradeHeader.className = 'sf-offer-header';

      const tradeBadge = document.createElement('span');
      tradeBadge.className = 'sf-quote-tag sf-trade-tag';
      tradeBadge.textContent = 'Troca';
      tradeHeader.appendChild(tradeBadge);
      footer.appendChild(tradeHeader);

      const tradeFormRow = document.createElement('div');
      tradeFormRow.className = 'sf-inline-interaction';

      const inputId = `${this.idPrefix}-trade-${item.id}`;
      const inputLabel = document.createElement('label');
      inputLabel.className = 'sf-field-label';
      inputLabel.setAttribute('for', inputId);
      inputLabel.textContent = 'O que você oferece?';

      const tradeInput = document.createElement('input');
      tradeInput.type = 'text';
      tradeInput.id = inputId;
      tradeInput.maxLength = 160;
      tradeInput.className = 'sf-input sf-trade-input';
      tradeInput.placeholder = 'Ex.: Livros ou mudas de plantas';
      tradeInput.disabled = isInactive;
      tradeInput.value = this.tradeProposals.get(item.id) || '';
      tradeInput.addEventListener('input', () => {
        this.tradeProposals.set(item.id, tradeInput.value);
      });

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = qty > 0 ? 'whatsapp-order-button is-selected' : 'whatsapp-order-button';
      actionBtn.disabled = isInactive;
      actionBtn.textContent = qty > 0 ? 'Atualizar proposta' : 'Propor troca';
      actionBtn.addEventListener('click', () => {
        this.submitTrade(item, tradeInput.value);
      });

      tradeFormRow.appendChild(inputLabel);
      tradeFormRow.appendChild(tradeInput);
      tradeFormRow.appendChild(actionBtn);

      if (qty > 0) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'sf-secondary-button sf-remove-inline-btn';
        removeBtn.textContent = 'Remover';
        removeBtn.addEventListener('click', () => {
          this.cart.delete(item.id);
          this.tradeProposals.delete(item.id);
          this.itemErrors.delete(item.id);
          this.render();
        });
        tradeFormRow.appendChild(removeBtn);
      }

      footer.appendChild(tradeFormRow);

      const errText = this.itemErrors.get(item.id);
      if (errText) {
        const errEl = document.createElement('p');
        errEl.className = 'sf-item-error';
        errEl.setAttribute('role', 'alert');
        errEl.textContent = errText;
        footer.appendChild(errEl);
      }
    } else {
      if (resolvedComponents.price && (catalogType !== 'quote' || hasPositivePrice)) {
        const price = document.createElement('span');
        price.className = 'menu-item-price';
        price.textContent = this.formatPrice(this.getUnitPrice(item));
        footer.appendChild(price);
      } else if (catalogType === 'quote') {
        const quoteLabel = document.createElement('span');
        quoteLabel.className = 'sf-quote-tag';
        quoteLabel.textContent = 'Sob consulta';
        footer.appendChild(quoteLabel);
      }

      const useStepper = Boolean(
        resolvedComponents.quantitySelector ||
          (resolvedComponents.minQuantity && item.minQuantity > 1)
      );

      if (this.usesCartFlow() && qty === 0 && !isInactive) {
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'whatsapp-order-button';
        add.textContent = 'Adicionar';
        add.setAttribute('aria-label', `Adicionar ${item.name || 'item'}`);
        add.addEventListener('click', () => {
          this.setQuantity(item, 1);
          this.container.querySelector?.('.sf-cart-advance-btn')?.focus({ preventScroll: true });
        });
        footer.appendChild(add);
      } else if (useStepper) {
        const qtyDiv = document.createElement('div');
        qtyDiv.className = 'qty-selector';
        qtyDiv.setAttribute('role', 'group');
        qtyDiv.setAttribute('aria-label', `Quantidade de ${item.name || 'item'}`);

        const decBtn = document.createElement('button');
        decBtn.type = 'button';
        decBtn.className = 'btn-qty';
        decBtn.textContent = '−';
        decBtn.disabled = qty === 0 || isInactive;
        decBtn.setAttribute('aria-label', `Diminuir quantidade de ${item.name || 'item'}`);
        decBtn.addEventListener('click', () => this.setQuantity(item, -1));

        const qtyVal = document.createElement('span');
        qtyVal.className = 'qty-val';
        qtyVal.textContent = String(qty);

        const incBtn = document.createElement('button');
        incBtn.type = 'button';
        incBtn.className = 'btn-qty';
        incBtn.textContent = '+';
        incBtn.disabled = isInactive;
        incBtn.setAttribute('aria-label', `Adicionar ${item.name || 'item'}`);
        incBtn.addEventListener('click', () => this.setQuantity(item, 1));

        qtyDiv.appendChild(decBtn);
        qtyDiv.appendChild(qtyVal);
        qtyDiv.appendChild(incBtn);
        footer.appendChild(qtyDiv);
      } else {
        const selectBtn = document.createElement('button');
        selectBtn.type = 'button';
        selectBtn.className = qty > 0 ? 'whatsapp-order-button is-selected' : 'whatsapp-order-button';
        selectBtn.disabled = isInactive;
        selectBtn.setAttribute('aria-pressed', qty > 0 ? 'true' : 'false');
        selectBtn.textContent =
          qty > 0
            ? 'Selecionado'
            : catalogType === 'booking'
              ? 'Escolher serviço'
              : 'Selecionar';
        selectBtn.addEventListener('click', () => this.toggleSingleSelect(item));
        footer.appendChild(selectBtn);
      }
    }

    return footer;
  }

  openItemConfiguration(item, trigger) {
    if (!this.canConfigureItem(item)) return;
    const quantity = this.cart.get(item.id) || 0;
    showItemConfiguration({
      item,
      idPrefix: this.idPrefix,
      components: this.getResolvedComponents(),
      quantity,
      minQuantity: this.getMinQuantity(item),
      allItems: this.getAllActiveItems().filter((candidate) => this.isSelectable(candidate)),
      initialChoice: this.getItemChoice(item),
      formatPrice: (cents) => this.formatPrice(cents),
      renderOptions: (fields, options) => this.renderItemOptions(item, fields, false, options),
      onApply: (choice) => {
        if (quantity) this.setItemChoice(item, choice);
        else {
          this.itemChoices.set(item.id, choice);
          this.setQuantity(item, 1);
        }
      },
      restoreFocus: () => {
        if (trigger?.isConnected) {
          trigger.focus({ preventScroll: true });
          return;
        }
        const id = trigger?.dataset.focusKey ?? `configure:${item.id}`;
        const scope = document.querySelector('.selection-drawer[open]') ?? this.container;
        [...(scope?.querySelectorAll?.('[data-focus-key]') ?? [])]
          .find((button) => button.dataset.focusKey === id)?.focus({ preventScroll: true });
      }
    });
  }

  /** Tamanho, meio a meio e adicional no cartão ou na configuração do item. */
  renderItemOptions(item, body, isInactive, {
    choice = this.getItemChoice(item),
    allItems = this.getAllActiveItems(),
    onChange = (patch) => this.setItemChoice(item, patch)
  } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'sf-item-options';
    const fieldId = (suffix) => `${this.idPrefix}-opt-${suffix}-${item.id}`;

    if (Array.isArray(item.sizes) && item.sizes.length) {
      const sizes = document.createElement('div');
      sizes.className = 'sf-option-row';
      const label = document.createElement('span');
      label.className = 'sf-field-label';
      label.textContent = 'Tamanho';
      sizes.appendChild(label);
      const group = document.createElement('div');
      group.className = 'sf-option-sizes';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', `Tamanho de ${item.name || 'item'}`);
      for (const size of item.sizes) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const chosen = size.id === choice.sizeId;
        btn.className = chosen ? 'sf-slot-pill sf-size-pill is-selected' : 'sf-slot-pill sf-size-pill';
        btn.setAttribute('aria-pressed', chosen ? 'true' : 'false');
        btn.disabled = isInactive;
        const sizeLabel = document.createElement('span');
        sizeLabel.textContent = size.label;
        const sizePrice = document.createElement('span');
        sizePrice.className = 'sf-size-price';
        sizePrice.textContent = this.formatPrice(size.priceCents);
        btn.appendChild(sizeLabel);
        btn.appendChild(sizePrice);
        btn.dataset.optionKey = `size:${size.id}`;
        btn.addEventListener('click', () => onChange({ sizeId: size.id }));
        group.appendChild(btn);
      }
      sizes.appendChild(group);
      wrap.appendChild(sizes);
    }

    const partners = halfAndHalfPartners(item, allItems, choice.sizeId);
    if (item.halfAndHalf && partners.length) {
      const halfId = fieldId('half');
      const label = document.createElement('label');
      label.className = 'sf-field-label';
      label.setAttribute('for', halfId);
      label.textContent = 'Meio a meio com';
      const select = document.createElement('select');
      select.id = halfId;
      select.className = 'sf-input sf-option-select';
      select.disabled = isInactive;
      const none = document.createElement('option');
      none.value = '';
      none.textContent = 'Sabor inteiro';
      select.appendChild(none);
      for (const other of partners) {
        const option = document.createElement('option');
        option.value = String(other.id);
        option.textContent = other.name || 'Sabor';
        option.selected = other.id === choice.halfWith;
        select.appendChild(option);
      }
      select.dataset.optionKey = 'half';
      select.addEventListener('change', () => onChange({ halfWith: select.value || null }));
      const row = document.createElement('div');
      row.className = 'sf-option-row';
      row.appendChild(label);
      row.appendChild(select);
      wrap.appendChild(row);
    }

    if (item.extras?.choices?.length) {
      const extraId = fieldId('extra');
      const label = document.createElement('label');
      label.className = 'sf-field-label';
      label.setAttribute('for', extraId);
      label.textContent = item.extras.label;
      const select = document.createElement('select');
      select.id = extraId;
      select.className = 'sf-input sf-option-select';
      select.disabled = isInactive;
      const none = document.createElement('option');
      none.value = '';
      none.textContent = item.extras.label.toLowerCase() === 'borda' ? 'Sem borda recheada' : 'Sem adicional';
      select.appendChild(none);
      for (const extra of item.extras.choices) {
        const option = document.createElement('option');
        option.value = extra.id;
        const cents = extraChoicePriceCents(extra, choice.sizeId);
        option.textContent = cents > 0 ? `${extra.label} (+ ${this.formatPrice(cents)})` : extra.label;
        option.selected = extra.id === choice.extraId;
        select.appendChild(option);
      }
      select.dataset.optionKey = 'extra';
      select.addEventListener('change', () => onChange({ extraId: select.value || null }));
      const row = document.createElement('div');
      row.className = 'sf-option-row';
      row.appendChild(label);
      row.appendChild(select);
      wrap.appendChild(row);
    }

    body.appendChild(wrap);
  }

  /** "Prefere pedir pelo app?": links das lojas no iFood e no 99Food, quando existem. */
  renderPlatformLinks(parent) {
    const links = deliveryPlatformLinks(this.menu);
    if (!links.length) return;
    const box = document.createElement('p');
    box.className = 'sf-field-help sf-platform-links';
    box.appendChild(document.createTextNode('Prefere pedir pelo app? '));
    links.forEach((link, index) => {
      if (index > 0) box.appendChild(document.createTextNode(' ou '));
      const anchor = document.createElement('a');
      anchor.href = link.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = link.label;
      box.appendChild(anchor);
    });
    parent.appendChild(box);
  }

  /** Forma de pagamento: Pix, cartão na entrega ou dinheiro, com troco opcional. */
  renderPaymentField(form) {
    const group = document.createElement('div');
    group.className = 'sf-field-group';
    const label = document.createElement('span');
    label.className = 'sf-field-label';
    label.textContent = 'Forma de pagamento';
    group.appendChild(label);
    const row = document.createElement('div');
    row.className = 'sf-delivery-toggle sf-payment-toggle';
    for (const method of PAYMENT_METHODS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const chosen = this.customerDetails.paymentMethod === method.id;
      btn.className = chosen ? 'sf-slot-pill is-selected' : 'sf-slot-pill';
      btn.setAttribute('aria-pressed', chosen ? 'true' : 'false');
      if (typeof document.createElementNS === 'function') {
        const svgNs = 'http://www.w3.org/2000/svg';
        const icon = document.createElementNS(svgNs, 'svg');
        icon.setAttribute('class', 'sf-pay-icon');
        icon.setAttribute('width', '20');
        icon.setAttribute('height', '20');
        icon.setAttribute('viewBox', '0 0 24 24');
        icon.setAttribute('aria-hidden', 'true');
        icon.setAttribute('focusable', 'false');
        const path = document.createElementNS(svgNs, 'path');
        path.setAttribute('d', method.icon);
        icon.appendChild(path);
        btn.appendChild(icon);
      }
      const text = document.createElement('span');
      text.textContent = method.label;
      btn.appendChild(text);
      btn.addEventListener('click', () => {
        this.customerDetails.paymentMethod = method.id;
        this.render();
      });
      row.appendChild(btn);
    }
    group.appendChild(row);
    if (this.customerDetails.paymentMethod === 'cash') {
      const changeId = `${this.idPrefix}-change-for`;
      const changeLabel = document.createElement('label');
      changeLabel.className = 'sf-field-label';
      changeLabel.setAttribute('for', changeId);
      changeLabel.textContent = 'Troco para quanto? (opcional)';
      const changeInput = document.createElement('input');
      changeInput.type = 'text';
      changeInput.id = changeId;
      changeInput.inputMode = 'numeric';
      changeInput.className = 'sf-input';
      changeInput.placeholder = 'Ex.: R$ 100,00';
      changeInput.value = this.customerDetails.changeFor
        ? this.formatPrice(parseInt(this.customerDetails.changeFor, 10))
        : '';
      changeInput.addEventListener('input', () => {
        const digits = changeInput.value.replace(/\D/g, '').slice(0, 8);
        changeInput.value = digits
          ? `R$ ${parseInt(digits.slice(0, -2) || '0', 10).toLocaleString('pt-BR')},${digits.slice(-2).padStart(2, '0')}`
          : '';
        this.customerDetails.changeFor = digits;
      });
      group.appendChild(changeLabel);
      group.appendChild(changeInput);
    }
    form.appendChild(group);
  }

  renderQuotaDetails(item, body) {
    const total = item.quotaTotal;
    const remaining = getQuotaRemaining(item);
    const filled = total - remaining;

    if (typeof item.quotaReward === 'string' && item.quotaReward.trim()) {
      const rewardP = document.createElement('p');
      rewardP.className = 'sf-item-condition-note';
      rewardP.textContent = `Cada cota garante: ${item.quotaReward.trim()}`;
      body.appendChild(rewardP);
    }

    if (typeof item.conditions === 'string' && item.conditions.trim()) {
      const condP = document.createElement('p');
      condP.className = 'sf-item-condition-note';
      condP.textContent = `Condições: ${item.conditions.trim()}`;
      body.appendChild(condP);
    }

    const progressWrap = document.createElement('div');
    progressWrap.className = 'sf-quota-progress';

    const progressId = `${this.idPrefix}-quota-progress-${item.id}`;
    const progressLabel = document.createElement('label');
    progressLabel.className = 'sf-quota-progress-label';
    progressLabel.setAttribute('for', progressId);
    progressLabel.textContent = `${filled} de ${total} cotas confirmadas`;

    const progressBar = document.createElement('progress');
    progressBar.id = progressId;
    progressBar.className = 'sf-quota-bar';
    progressBar.max = total;
    progressBar.value = filled;
    progressBar.setAttribute('max', String(total));
    progressBar.setAttribute('value', String(filled));

    const goalP = document.createElement('p');
    goalP.className = 'sf-quota-goal';
    goalP.textContent = `Meta: ${this.formatPrice((item.priceCents || 0) * total)} · ${
      remaining === 0 ? 'meta atingida' : `${this.formatQuotaCount(remaining)} disponíve${remaining === 1 ? 'l' : 'is'}`
    }`;

    progressWrap.appendChild(progressLabel);
    progressWrap.appendChild(progressBar);
    progressWrap.appendChild(goalP);
    body.appendChild(progressWrap);

    const legal = document.createElement('p');
    legal.className = 'sf-quota-legal';
    legal.textContent = `${QUOTA_NO_DRAW_NOTICE} ${QUOTA_PAYMENT_NOTICE}`;
    body.appendChild(legal);
  }

  renderQuotaFooter(item, footer, qty, isInactive) {
    const remaining = getQuotaRemaining(item);

    const price = document.createElement('span');
    price.className = 'menu-item-price sf-quota-price';
    price.textContent = `${this.formatPrice(item.priceCents || 0)} por cota`;
    footer.appendChild(price);

    if (remaining === 0) {
      const soldOut = document.createElement('span');
      soldOut.className = 'sf-quote-tag sf-quota-soldout';
      soldOut.textContent = 'Cotas esgotadas';
      footer.appendChild(soldOut);
      return;
    }

    const name = item.name || 'item';
    const qtyDiv = document.createElement('div');
    qtyDiv.className = 'qty-selector';
    qtyDiv.setAttribute('role', 'group');
    qtyDiv.setAttribute('aria-label', `Cotas de ${name}`);

    const decBtn = document.createElement('button');
    decBtn.type = 'button';
    decBtn.className = 'btn-qty';
    decBtn.textContent = '−';
    decBtn.disabled = qty === 0 || isInactive;
    decBtn.setAttribute('aria-label', `Remover uma cota de ${name}`);
    decBtn.addEventListener('click', () => this.setQuotaQuantity(item, -1));

    const qtyVal = document.createElement('span');
    qtyVal.className = 'qty-val';
    qtyVal.textContent = String(qty);
    qtyVal.setAttribute('aria-live', 'polite');

    const incBtn = document.createElement('button');
    incBtn.type = 'button';
    incBtn.className = 'btn-qty';
    incBtn.textContent = '+';
    incBtn.disabled = isInactive || qty >= this.getQuotaSelectionLimit(item);
    incBtn.setAttribute('aria-label', `Reservar mais uma cota de ${name}`);
    incBtn.addEventListener('click', () => this.setQuotaQuantity(item, 1));

    qtyDiv.appendChild(decBtn);
    qtyDiv.appendChild(qtyVal);
    qtyDiv.appendChild(incBtn);
    footer.appendChild(qtyDiv);

    const errText = this.itemErrors.get(item.id);
    if (errText) {
      footer.classList.add('sf-footer-stacked');
      const errEl = document.createElement('p');
      errEl.className = 'sf-item-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = errText;
      footer.appendChild(errEl);
    }
  }

  renderStage2(parent) {
    const catalogType = this.getCatalogType();
    const resolvedFields = this.getResolvedOrderFields();

    const card = document.createElement('section');
    card.className = 'sf-stage-card';

    const h2 = document.createElement('h2');
    h2.className = 'sf-stage-title';
    h2.textContent =
      catalogType === 'booking'
        ? 'Dia, horário e identificação'
        : catalogType === 'quote'
          ? 'Dados para o orçamento'
          : 'Dados do seu pedido';
    card.appendChild(h2);

    const helper = document.createElement('p');
    helper.className = 'sf-stage-subtitle';
    helper.textContent =
      catalogType === 'booking'
        ? 'Informe sua preferência de data e horário. A confirmação final é combinada direto no WhatsApp.'
        : 'Preencha as informações abaixo para montarmos sua mensagem pronta no WhatsApp.';
    card.appendChild(helper);

    if (this.validationMessage) {
      const alertBox = document.createElement('p');
      alertBox.className = 'sf-validation-msg';
      alertBox.setAttribute('role', 'alert');
      alertBox.textContent = this.validationMessage;
      card.appendChild(alertBox);
    }

    const form = document.createElement('form');
    form.className = 'sf-order-form';
    form.noValidate = true;

    if (resolvedFields.customerName) {
      const group = document.createElement('div');
      group.className = 'sf-field-group';

      const nameId = `${this.idPrefix}-cust-name`;
      const label = document.createElement('label');
      label.className = 'sf-field-label';
      label.setAttribute('for', nameId);
      label.textContent = 'Seu nome';

      const input = document.createElement('input');
      input.type = 'text';
      input.id = nameId;
      input.required = true;
      input.maxLength = 120;
      input.placeholder = 'Ex.: Mariana Costa';
      input.className = 'sf-input';
      input.value = this.customerDetails.customerName;
      input.addEventListener('input', () => {
        this.customerDetails.customerName = input.value;
      });

      group.appendChild(label);
      group.appendChild(input);
      form.appendChild(group);
    }

    if (resolvedFields.date) {
      const group = document.createElement('div');
      group.className = 'sf-field-group';

      const dateId = `${this.idPrefix}-cust-date`;
      const label = document.createElement('label');
      label.className = 'sf-field-label';
      label.setAttribute('for', dateId);
      label.textContent = 'Data de preferência';

      const input = document.createElement('input');
      input.type = 'date';
      input.id = dateId;
      input.required = true;
      input.className = 'sf-input';
      input.value = this.customerDetails.date;
      input.addEventListener('input', () => {
        this.customerDetails.date = input.value;
      });

      group.appendChild(label);
      group.appendChild(input);
      form.appendChild(group);
    }

    if (Array.isArray(resolvedFields.timeSlots) && resolvedFields.timeSlots.length > 0) {
      const group = document.createElement('div');
      group.className = 'sf-field-group';

      const label = document.createElement('span');
      label.className = 'sf-field-label';
      label.textContent = 'Horário de preferência';
      group.appendChild(label);

      const slotsGrid = document.createElement('div');
      slotsGrid.className = 'sf-timeslots-grid';
      slotsGrid.setAttribute('role', 'group');
      slotsGrid.setAttribute('aria-label', 'Horários disponíveis para preferência');

      for (const slot of resolvedFields.timeSlots) {
        const slotBtn = document.createElement('button');
        slotBtn.type = 'button';
        const isChosen = this.customerDetails.timeSlot === slot;
        slotBtn.className = isChosen ? 'sf-slot-pill is-selected' : 'sf-slot-pill';
        slotBtn.textContent = slot;
        slotBtn.setAttribute('aria-pressed', isChosen ? 'true' : 'false');
        slotBtn.addEventListener('click', () => {
          this.customerDetails.timeSlot = slot;
          this.render();
        });
        slotsGrid.appendChild(slotBtn);
      }

      group.appendChild(slotsGrid);
      form.appendChild(group);
    }

    if (resolvedFields.deliveryOrPickup) {
      if (!this.customerDetails.deliveryOrPickup) {
        this.customerDetails.deliveryOrPickup = 'pickup';
      }
      const group = document.createElement('div');
      group.className = 'sf-field-group';

      const label = document.createElement('span');
      label.className = 'sf-field-label';
      label.textContent = 'Forma de recebimento';
      group.appendChild(label);

      const modeRow = document.createElement('div');
      modeRow.className = 'sf-delivery-toggle';

      const pickupBtn = document.createElement('button');
      pickupBtn.type = 'button';
      pickupBtn.className =
        this.customerDetails.deliveryOrPickup === 'pickup'
          ? 'sf-slot-pill is-selected'
          : 'sf-slot-pill';
      pickupBtn.textContent = 'Retirada no local';
      pickupBtn.setAttribute(
        'aria-pressed',
        this.customerDetails.deliveryOrPickup === 'pickup' ? 'true' : 'false'
      );

      const deliveryBtn = document.createElement('button');
      deliveryBtn.type = 'button';
      deliveryBtn.className =
        this.customerDetails.deliveryOrPickup === 'delivery'
          ? 'sf-slot-pill is-selected'
          : 'sf-slot-pill';
      deliveryBtn.textContent = 'Entrega no endereço';
      deliveryBtn.setAttribute(
        'aria-pressed',
        this.customerDetails.deliveryOrPickup === 'delivery' ? 'true' : 'false'
      );

      const addrGroup = document.createElement('div');
      addrGroup.className = 'sf-field-group sf-address-group';
      addrGroup.hidden = this.customerDetails.deliveryOrPickup !== 'delivery';

      const addrId = `${this.idPrefix}-cust-address`;
      const addrLabel = document.createElement('label');
      addrLabel.className = 'sf-field-label';
      addrLabel.setAttribute('for', addrId);
      addrLabel.textContent = 'Endereço completo para entrega';

      const addrInput = document.createElement('input');
      addrInput.type = 'text';
      addrInput.id = addrId;
      addrInput.maxLength = 240;
      addrInput.className = 'sf-input';
      addrInput.placeholder = 'Rua, número, complemento e bairro';
      addrInput.value = this.customerDetails.address;
      addrInput.addEventListener('input', () => {
        this.customerDetails.address = addrInput.value;
      });

      pickupBtn.addEventListener('click', () => {
        this.customerDetails.deliveryOrPickup = 'pickup';
        this.render();
      });

      deliveryBtn.addEventListener('click', () => {
        this.customerDetails.deliveryOrPickup = 'delivery';
        this.render();
      });

      modeRow.appendChild(pickupBtn);
      modeRow.appendChild(deliveryBtn);
      group.appendChild(modeRow);

      const feeCents = deliveryFeeFor(resolvedFields, 'delivery');
      if (feeCents > 0) {
        const feeNote = document.createElement('p');
        feeNote.className = 'sf-field-help sf-delivery-fee-note';
        feeNote.textContent = `Taxa de entrega: ${this.formatPrice(feeCents)}, somada ao total.`;
        group.appendChild(feeNote);
      }

      addrGroup.appendChild(addrLabel);
      addrGroup.appendChild(addrInput);
      if (resolvedFields.addressMap) renderAddressMap(this, addrGroup, addrInput, { area: deliverySearchArea(this.menu) });
      group.appendChild(addrGroup);
      this.renderPlatformLinks(group);
      form.appendChild(group);
    }

    if (resolvedFields.payment) {
      this.renderPaymentField(form);
    }

    if (resolvedFields.notes) {
      const group = document.createElement('div');
      group.className = 'sf-field-group';

      const notesId = `${this.idPrefix}-cust-notes`;
      const label = document.createElement('label');
      label.className = 'sf-field-label';
      label.setAttribute('for', notesId);
      label.textContent = 'Observações (opcional)';

      const textarea = document.createElement('textarea');
      textarea.id = notesId;
      textarea.rows = 3;
      textarea.maxLength = 400;
      textarea.className = 'sf-textarea';
      textarea.placeholder = 'Ex.: Sem cebola, ponto da carne, referência de entrega...';
      textarea.value = this.customerDetails.notes;
      textarea.addEventListener('input', () => {
        this.customerDetails.notes = textarea.value;
      });

      group.appendChild(label);
      group.appendChild(textarea);
      form.appendChild(group);
    }

    renderQuoteLeadFields(form, this);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (resolvedFields.customerName && !this.customerDetails.customerName.trim()) {
        this.validationMessage = 'Por favor, informe seu nome para continuar.';
        this.render();
        return;
      }
      if (resolvedFields.date && !this.customerDetails.date.trim()) {
        this.validationMessage = 'Por favor, escolha a data de preferência.';
        this.render();
        return;
      }
      if (
        Array.isArray(resolvedFields.timeSlots) &&
        resolvedFields.timeSlots.length > 0 &&
        !this.customerDetails.timeSlot
      ) {
        this.validationMessage = 'Por favor, selecione um horário de preferência.';
        this.render();
        return;
      }
      if (
        resolvedFields.deliveryOrPickup &&
        this.customerDetails.deliveryOrPickup === 'delivery' &&
        !this.customerDetails.address.trim()
      ) {
        this.validationMessage = 'Por favor, informe o endereço para entrega.';
        this.render();
        return;
      }
      if (resolvedFields.payment && !this.customerDetails.paymentMethod) {
        this.validationMessage = 'Por favor, escolha a forma de pagamento.';
        this.render();
        return;
      }
      this.goToStage(3);
    });

    const actions = document.createElement('div');
    actions.className = 'sf-stage-actions';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'sf-secondary-button';
    backBtn.textContent = 'Voltar aos itens';
    backBtn.addEventListener('click', () => this.goToStage(1));

    const nextBtn = document.createElement('button');
    nextBtn.type = 'submit';
    nextBtn.className = 'whatsapp-order-button';
    nextBtn.textContent = 'Revisar resumo';

    actions.appendChild(backBtn);
    actions.appendChild(nextBtn);
    form.appendChild(actions);

    card.appendChild(form);
    parent.appendChild(card);
  }

  getOrderRelay() {
    const relay = this.menu?.orderRelay;
    return relay?.via === ORDER_RELAY_MILA && isMilaRelayCode(relay.code) ? relay : null;
  }

  buildOrderMessage() {
    const leadLines = quoteLeadMessageLines(this.menu, this.quoteLead?.values, {
      skipDate: Boolean(this.getResolvedOrderFields().date)
    });
    return withMilaRelayPrefix(
      [this.buildOrderBody(), ...leadLines].join('\n'),
      this.getOrderRelay(),
      this.menu?.name || this.menu?.businessName || ''
    );
  }

  buildOrderBody() {
    const catalogType = this.getCatalogType();
    const resolvedComponents = this.getResolvedComponents();
    const resolvedFields = this.getResolvedOrderFields();
    const messages = this.menu?.messages || {};

    const itemLines = [];
    for (const item of this.getAllActiveItems()) {
      if (!this.cart.has(item.id)) continue;
      const qty = this.cart.get(item.id);
      const priceMode = this.getItemPriceMode(item);

      if (priceMode === 'offer') {
        const offerCents = this.offers.get(item.id) || item.priceCents || 0;
        itemLines.push(`- ${item.name || 'Item'} — Lance: ${this.formatPrice(offerCents)}`);
      } else if (priceMode === 'donation') {
        itemLines.push(`- Doação: ${item.name || 'Item'}`);
      } else if (priceMode === 'quota') {
        itemLines.push(
          `- ${this.formatQuotaCount(qty)} de apoio: ${item.name || 'Item'} (${qty} × ${this.formatPrice(item.priceCents || 0)} = ${this.formatPrice((item.priceCents || 0) * qty)})`
        );
      } else if (priceMode === 'trade') {
        const proposal = (this.tradeProposals.get(item.id) || '').trim();
        itemLines.push(
          proposal
            ? `- Troca: ${item.name || 'Item'}, ofereço: ${proposal}`
            : `- Troca: ${item.name || 'Item'}`
        );
      } else {
        const parts = [`- ${qty}x ${item.name || 'Item'}`];
        const choiceLabel = this.getItemChoiceLabel(item);
        if (choiceLabel) parts.push(`(${choiceLabel})`);
        if (resolvedComponents.durationMinutes && item.durationMinutes > 0) {
          parts.push(`(${item.durationMinutes} min)`);
        }
        const hasPrice = Number.isInteger(item.priceCents) && item.priceCents > 0;
        if (resolvedComponents.price && (catalogType !== 'quote' || hasPrice)) {
          parts.push(`— ${this.formatPrice(this.getUnitPrice(item) * qty)}`);
        }
        itemLines.push(parts.join(' '));
      }
    }

    const deliveryFee = this.getDeliveryFee();
    if (deliveryFee > 0 && resolvedComponents.price) {
      itemLines.push(`- Taxa de entrega — ${this.formatPrice(deliveryFee)}`);
    }
    const cartTotal = this.getOrderTotal();
    const hasOffers = this.hasSelectedOffers();
    const quotaTotal = this.getQuotaTotal();
    const quotaOnly = quotaTotal > 0 && !hasOffers && !this.hasSelectedFixedPriceItems();
    if (quotaTotal > 0) {
      if (!quotaOnly) {
        itemLines.push(`Cotas reservadas (à parte do total): ${this.formatPrice(quotaTotal)}`);
      }
      itemLines.push('Cotas: reserva sem sorteio; o pagamento é combinado diretamente com o negócio.');
    }
    const totalStr = quotaOnly
      ? `${this.formatPrice(quotaTotal)} em cotas`
      : resolvedComponents.price && (catalogType !== 'quote' || cartTotal > 0 || hasOffers)
        ? hasOffers
          ? `${this.formatPrice(cartTotal)} (sem os lances)`
          : this.formatPrice(cartTotal)
        : resolvedComponents.durationMinutes && this.getCartTotalDuration() > 0
          ? `${this.getCartTotalDuration()} min`
          : 'Sob orçamento';

    const pointLink = this.getDeliveryPointLink();
    const enderecoStr = resolvedFields.deliveryOrPickup
      ? this.customerDetails.deliveryOrPickup === 'delivery'
        ? `Entrega: ${this.customerDetails.address.trim()}${pointLink ? `\nLocalização: ${pointLink}` : ''}`
        : 'Retirada no local'
      : '';

    let rawTemplate =
      typeof messages.whatsappTemplate === 'string' && messages.whatsappTemplate.trim()
        ? messages.whatsappTemplate
        : 'Olá! Tenho interesse nestes itens:\n{itens}\nTotal estimado: {total}';

    if (hasOffers) {
      rawTemplate = rawTemplate
        .replace(/Total estimado:/gi, 'Total (sem os lances):')
        .replace(/Total:/gi, 'Total (sem os lances):');
      const totalForOfferTemplate = this.formatPrice(cartTotal);
      return interpolateWhatsappTemplate(rawTemplate, {
        itens: itemLines.join('\n'),
        total: rawTemplate.includes('Total (sem os lances):')
          ? totalForOfferTemplate
          : `${totalForOfferTemplate} (sem os lances)`,
        data: resolvedFields.date ? formatDateBR(this.customerDetails.date) : '',
        horario:
          Array.isArray(resolvedFields.timeSlots) && resolvedFields.timeSlots.length > 0
            ? this.customerDetails.timeSlot
            : '',
        endereco: enderecoStr,
        nome: resolvedFields.customerName ? this.customerDetails.customerName.trim() : '',
        pagamento: this.getPaymentText(),
        observacoes: resolvedFields.notes ? this.customerDetails.notes.trim() : ''
      });
    }

    return interpolateWhatsappTemplate(rawTemplate, {
      itens: itemLines.join('\n'),
      total: totalStr,
      data: resolvedFields.date ? formatDateBR(this.customerDetails.date) : '',
      horario:
        Array.isArray(resolvedFields.timeSlots) && resolvedFields.timeSlots.length > 0
          ? this.customerDetails.timeSlot
          : '',
      endereco: enderecoStr,
      nome: resolvedFields.customerName ? this.customerDetails.customerName.trim() : '',
      pagamento: this.getPaymentText(),
      observacoes: resolvedFields.notes ? this.customerDetails.notes.trim() : ''
    });
  }

  /**
   * Links de pagamento do próprio negócio (#134) dos itens escolhidos, como ação
   * secundária: não mudam o total nem a mensagem, e o WhatsApp segue como envio.
   */
  renderReviewPaymentLinks(card) {
    const entries = [];
    for (const item of this.getAllActiveItems()) {
      if (!this.cart.has(item.id)) continue;
      const link = publicPaymentLink(item, this.getItemPriceMode(item));
      if (link) entries.push({ item, link });
    }
    if (!entries.length) return;
    const section = document.createElement('section');
    section.className = 'sf-payment-link-box review-payment-links';
    const noteId = `${this.idPrefix}-payment-note`;
    const title = document.createElement('h3');
    title.textContent = entries.length === 1 ? 'Pagamento no site do negócio (opcional)' : 'Pagamentos no site do negócio (opcionais)';
    section.appendChild(title);
    const list = document.createElement('ul');
    list.className = 'review-payment-list';
    for (const { item, link } of entries) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'review-payment-item';
      name.textContent = item.name || 'Item';
      const anchor = document.createElement('a');
      anchor.className = 'sf-secondary-button sf-payment-link';
      anchor.href = link.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.setAttribute('data-payment-link', '');
      anchor.setAttribute('aria-label', `${link.label}: ${item.name || 'item'} (abre em nova aba)`);
      anchor.setAttribute('aria-describedby', noteId);
      anchor.textContent = link.label;
      if (typeof document.createElementNS === 'function') {
        const svgNs = 'http://www.w3.org/2000/svg';
        const icon = document.createElementNS(svgNs, 'svg');
        icon.setAttribute('class', 'sf-payment-link-icon');
        icon.setAttribute('width', '16');
        icon.setAttribute('height', '16');
        icon.setAttribute('viewBox', '0 0 24 24');
        icon.setAttribute('aria-hidden', 'true');
        icon.setAttribute('focusable', 'false');
        const path = document.createElementNS(svgNs, 'path');
        path.setAttribute('d', PAYMENT_LINK_ICON_PATH);
        icon.appendChild(path);
        anchor.appendChild(icon);
      }
      li.append(name, anchor);
      list.appendChild(li);
    }
    section.appendChild(list);
    const note = document.createElement('p');
    note.className = 'sf-payment-note';
    note.id = noteId;
    note.textContent = PAYMENT_LINK_NOTICE;
    section.appendChild(note);
    card.appendChild(section);
  }

  renderStage3(parent) {
    const catalogType = this.getCatalogType();
    const resolvedComponents = this.getResolvedComponents();
    const resolvedFields = this.getResolvedOrderFields();
    const messages = this.menu?.messages || {};

    const card = document.createElement('section');
    card.className = 'sf-stage-card';

    const h2 = document.createElement('h2');
    h2.className = 'sf-stage-title';
    h2.textContent = 'Revise antes de enviar no WhatsApp';
    card.appendChild(h2);

    const summaryList = document.createElement('div');
    summaryList.className = 'review-items-container';

    for (const item of this.getAllActiveItems()) {
      if (!this.cart.has(item.id)) continue;
      const qty = this.cart.get(item.id);
      const priceMode = this.getItemPriceMode(item);

      const itemRow = document.createElement('div');
      itemRow.className = 'review-item-row';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'review-item-title-qty';

      if (priceMode === 'offer') {
        titleSpan.textContent = item.name || 'Item';
        itemRow.appendChild(titleSpan);
        const priceSpan = document.createElement('span');
        priceSpan.className = 'review-item-price';
        priceSpan.textContent = `Lance: ${this.formatPrice(this.offers.get(item.id) || item.priceCents || 0)}`;
        itemRow.appendChild(priceSpan);
      } else if (priceMode === 'donation') {
        titleSpan.textContent = `Doação: ${item.name || 'Item'}`;
        itemRow.appendChild(titleSpan);
      } else if (priceMode === 'quota') {
        titleSpan.textContent = `${this.formatQuotaCount(qty)} de apoio: ${item.name || 'Item'}`;
        itemRow.appendChild(titleSpan);
        const priceSpan = document.createElement('span');
        priceSpan.className = 'review-item-price';
        priceSpan.textContent = this.formatPrice((item.priceCents || 0) * qty);
        itemRow.appendChild(priceSpan);
      } else if (priceMode === 'trade') {
        const proposal = (this.tradeProposals.get(item.id) || '').trim();
        titleSpan.textContent = proposal
          ? `Troca: ${item.name || 'Item'} (ofereço: ${proposal})`
          : `Troca: ${item.name || 'Item'}`;
        itemRow.appendChild(titleSpan);
      } else {
        let labelText = `${qty}x ${item.name || 'Item'}`;
        const choiceLabel = this.getItemChoiceLabel(item);
        if (choiceLabel) labelText += ` (${choiceLabel})`;
        if (resolvedComponents.durationMinutes && item.durationMinutes > 0) {
          labelText += ` (${item.durationMinutes} min)`;
        }
        titleSpan.textContent = labelText;
        itemRow.appendChild(titleSpan);

        const hasPrice = Number.isInteger(item.priceCents) && item.priceCents > 0;
        if (resolvedComponents.price && (catalogType !== 'quote' || hasPrice)) {
          const priceSpan = document.createElement('span');
          priceSpan.className = 'review-item-price';
          priceSpan.textContent = this.formatPrice(this.getUnitPrice(item) * qty);
          itemRow.appendChild(priceSpan);
        }
      }

      summaryList.appendChild(itemRow);
    }
    const reviewFee = this.getDeliveryFee();
    if (reviewFee > 0 && resolvedComponents.price) {
      const feeRow = document.createElement('div');
      feeRow.className = 'review-item-row';
      const feeLabel = document.createElement('span');
      feeLabel.className = 'review-item-title-qty';
      feeLabel.textContent = 'Taxa de entrega';
      const feePrice = document.createElement('span');
      feePrice.className = 'review-item-price';
      feePrice.textContent = this.formatPrice(reviewFee);
      feeRow.appendChild(feeLabel);
      feeRow.appendChild(feePrice);
      summaryList.appendChild(feeRow);
    }
    card.appendChild(summaryList);
    this.renderReviewPaymentLinks(card);

    const cartTotal = this.getOrderTotal();
    const hasOffers = this.hasSelectedOffers();
    const quotaTotal = this.getQuotaTotal();
    const quotaOnly = quotaTotal > 0 && !hasOffers && !this.hasSelectedFixedPriceItems();
    if (
      !quotaOnly &&
      ((resolvedComponents.price && (catalogType !== 'quote' || cartTotal > 0 || hasOffers)) ||
        (resolvedComponents.durationMinutes && this.getCartTotalDuration() > 0))
    ) {
      const totalDiv = document.createElement('div');
      totalDiv.className = 'review-total-divider';

      const totalLabel = document.createElement('strong');
      totalLabel.textContent =
        resolvedComponents.price && (catalogType !== 'quote' || cartTotal > 0 || hasOffers)
          ? hasOffers
            ? 'Total (sem os lances)'
            : 'Total estimado'
          : 'Duração estimada';
      totalDiv.appendChild(totalLabel);

      const totalVal = document.createElement('span');
      totalVal.className = 'review-total-val';
      totalVal.textContent =
        resolvedComponents.price && (catalogType !== 'quote' || cartTotal > 0 || hasOffers)
          ? this.formatPrice(cartTotal)
          : `${this.getCartTotalDuration()} min`;
      totalDiv.appendChild(totalVal);
      card.appendChild(totalDiv);
    }

    if (quotaTotal > 0) {
      const quotaDiv = document.createElement('div');
      quotaDiv.className = 'review-total-divider';
      const quotaLabel = document.createElement('strong');
      quotaLabel.textContent = 'Total em cotas (reserva)';
      const quotaVal = document.createElement('span');
      quotaVal.className = 'review-total-val';
      quotaVal.textContent = this.formatPrice(quotaTotal);
      quotaDiv.appendChild(quotaLabel);
      quotaDiv.appendChild(quotaVal);
      card.appendChild(quotaDiv);

      const quotaNote = document.createElement('p');
      quotaNote.className = 'sf-quota-legal';
      quotaNote.textContent = `${QUOTA_NO_DRAW_NOTICE} ${QUOTA_PAYMENT_NOTICE}`;
      card.appendChild(quotaNote);
    }

    const detailPairs = [];
    if (resolvedFields.customerName && this.customerDetails.customerName.trim()) {
      detailPairs.push(['Nome', this.customerDetails.customerName.trim()]);
    }
    if (resolvedFields.date && this.customerDetails.date.trim()) {
      detailPairs.push(['Data', formatDateBR(this.customerDetails.date)]);
    }
    if (
      Array.isArray(resolvedFields.timeSlots) &&
      resolvedFields.timeSlots.length > 0 &&
      this.customerDetails.timeSlot
    ) {
      detailPairs.push(['Horário', this.customerDetails.timeSlot]);
    }
    if (resolvedFields.deliveryOrPickup) {
      detailPairs.push([
        'Recebimento',
        this.customerDetails.deliveryOrPickup === 'delivery'
          ? `Entrega em ${this.customerDetails.address.trim()}`
          : 'Retirada no local'
      ]);
    }
    const reviewPointLink = this.getDeliveryPointLink();
    if (reviewPointLink) detailPairs.push(['Ponto no mapa', reviewPointLink]);
    const paymentText = this.getPaymentText();
    if (paymentText) detailPairs.push(['Pagamento', paymentText]);
    if (resolvedFields.notes && this.customerDetails.notes.trim()) {
      detailPairs.push(['Observações', this.customerDetails.notes.trim()]);
    }

    if (detailPairs.length > 0) {
      const detailsSec = document.createElement('div');
      detailsSec.className = 'review-details-section';

      const detailsTitle = document.createElement('h3');
      detailsTitle.textContent = 'Seus dados';
      detailsSec.appendChild(detailsTitle);

      const detailsList = document.createElement('ul');
      detailsList.className = 'review-details-list';

      for (const [label, value] of detailPairs) {
        const li = document.createElement('li');
        const strong = document.createElement('strong');
        strong.textContent = `${label}: `;
        li.appendChild(strong);
        li.appendChild(document.createTextNode(value));
        detailsList.appendChild(li);
      }

      detailsSec.appendChild(detailsList);
      card.appendChild(detailsSec);
    }

    const compiledMessage = this.buildOrderMessage();
    const previewMsgBox = document.createElement('div');
    previewMsgBox.className = 'sf-wa-message-preview';

    const previewMsgLabel = document.createElement('span');
    previewMsgLabel.className = 'sf-wa-message-label';
    previewMsgLabel.textContent = 'Mensagem que será aberta no WhatsApp';
    previewMsgBox.appendChild(previewMsgLabel);

    const previewMsgPre = document.createElement('pre');
    previewMsgPre.className = 'sf-wa-message-body';
    previewMsgPre.textContent = compiledMessage;
    previewMsgBox.appendChild(previewMsgPre);
    card.appendChild(previewMsgBox);

    if (this.getOrderRelay()) {
      const relayNote = document.createElement('p');
      relayNote.className = 'sf-relay-note';
      relayNote.textContent =
        'Seu pedido vai para a Mila, da equipe Vitrine Inspira, que repassa ao negócio pelo WhatsApp. Mantenha o código no começo da mensagem.';
      card.appendChild(relayNote);
    }

    const rawPhone = String(
      this.options.targetWhatsapp || this.menu?.whatsapp || '5511999999999'
    ).replace(/\D/g, '');
    const waHref = `https://wa.me/${rawPhone}?text=${encodeURIComponent(compiledMessage)}`;

    const partners = this.getCheckoutPlatforms();
    const actions = document.createElement('div');
    actions.className = 'sf-stage-actions';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'sf-secondary-button';
    backBtn.textContent = this.hasAnyOrderFields() ? 'Editar dados' : 'Voltar aos itens';
    backBtn.addEventListener('click', () => {
      this.goToStage(this.hasAnyOrderFields() ? 2 : 1);
    });

    const sendBtn = document.createElement('a');
    sendBtn.className = 'whatsapp-order-button';
    sendBtn.textContent =
      (typeof messages.ctaLabel === 'string' && messages.ctaLabel.trim()) ||
      (partners.length
        ? 'Continuar pelo WhatsApp'
        : catalogType === 'booking'
          ? 'Confirmar agendamento no WhatsApp'
          : catalogType === 'quote'
            ? 'Solicitar orçamento no WhatsApp'
            : 'Enviar pedido no WhatsApp');
    sendBtn.href = waHref;
    sendBtn.target = '_blank';
    sendBtn.rel = 'noopener noreferrer';

    sendBtn.addEventListener('click', () => {
      if (!this.options.isPreview) sendQuoteLead(this);
      if (typeof globalThis.recordStorefrontEvent === 'function') {
        globalThis.recordStorefrontEvent('whatsapp_order', {
          estimatedCents: this.getCartTotal()
        });
      }
    });

    actions.appendChild(backBtn);
    actions.appendChild(sendBtn);
    card.appendChild(actions);

    if (partners.length > 0) {
      const partnerBox = document.createElement('div');
      partnerBox.className = 'sf-partner-actions';
      partnerBox.setAttribute('role', 'group');
      partnerBox.setAttribute('aria-label', 'Finalizar em app parceiro');
      for (const platform of partners) {
        const label = platform.id === 'food99' ? 'Finalizar pela 99Food' : `Finalizar pelo ${platform.label}`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = platform.preferredForCheckout
          ? 'sf-secondary-button sf-partner-btn is-preferred'
          : 'sf-secondary-button sf-partner-btn';
        btn.dataset.partnerCheckout = platform.id;
        btn.textContent = label;
        if (platform.preferredForCheckout) {
          btn.setAttribute('aria-label', `${label} (opção preferida)`);
          const badge = document.createElement('span');
          badge.className = 'sf-partner-badge';
          badge.textContent = 'Preferido';
          btn.appendChild(badge);
        }
        btn.addEventListener('click', () => this.openPartnerCheckout(platform.id, { fromStage: 3 }));
        partnerBox.appendChild(btn);
      }
      card.appendChild(partnerBox);
    }

    parent.appendChild(card);
  }

  getCheckoutPlatforms() {
    return checkoutEnabledPlatforms(this.menu);
  }

  recordPartnerMetric(platformId) {
    const eventType =
      platformId === 'ifood'
        ? 'integration_checkout_ifood'
        : platformId === 'food99'
          ? 'integration_checkout_food99'
          : '';
    if (!eventType) return;
    if (typeof this.options.recordMetric === 'function') {
      this.options.recordMetric(eventType);
    } else if (!this.options.isPreview && typeof globalThis.recordStorefrontEvent === 'function') {
      globalThis.recordStorefrontEvent(eventType);
    }
  }

  getPartnerCheckoutItems() {
    const resolvedComponents = this.getResolvedComponents();
    const catalogType = this.getCatalogType();
    return this.getSelectedEntries().map(({ item, qty, priceMode }) => {
      let choiceLabel = '';
      let lineTotal = '';
      if (priceMode === 'offer') {
        choiceLabel = `Lance: ${this.formatPrice(this.offers.get(item.id) || item.priceCents || 0)}`;
      } else if (priceMode === 'donation') {
        choiceLabel = 'Doação';
      } else if (priceMode === 'quota') {
        choiceLabel = 'Reserva de cota';
        lineTotal = this.formatPrice((item.priceCents || 0) * qty);
      } else if (priceMode === 'trade') {
        const proposal = (this.tradeProposals.get(item.id) || '').trim();
        choiceLabel = proposal ? `Troca: ${proposal}` : 'Troca';
      } else {
        choiceLabel = this.getItemChoiceLabel(item);
        const hasPrice = Number.isInteger(item.priceCents) && item.priceCents > 0;
        if (resolvedComponents.price && (catalogType !== 'quote' || hasPrice)) {
          lineTotal = this.formatPrice(this.getUnitPrice(item) * qty);
        }
      }
      return {
        id: item.id,
        name: item.name || 'Item',
        quantity: qty,
        choiceLabel,
        lineTotal,
        externalBridge: item.externalBridge
      };
    });
  }

  getPartnerCheckoutPlan(platformId) {
    const platform = this.getCheckoutPlatforms().find((entry) => entry.id === platformId);
    if (!platform) return null;
    return buildPartnerCheckoutPlan({
      platform,
      items: this.getPartnerCheckoutItems(),
      totalCents: this.getCartTotal(),
      formatPrice: (cents) => this.formatPrice(cents),
      businessName: this.menu?.businessName || this.menu?.name || '',
      registry: this.options.checkoutRegistry
    });
  }

  openPartnerCheckout(platformId, { record = true, fromStage } = {}) {
    if (this.getCartCount() === 0) return false;
    if (!this.getCheckoutPlatforms().some((entry) => entry.id === platformId)) return false;
    if (record) this.recordPartnerMetric(platformId);
    this.partnerReturnStage = Number.isInteger(fromStage) ? fromStage : this.stage;
    this.activePartnerCheckout = platformId;
    this.partnerOpenerId = platformId;
    this.render();
    this.container?.querySelector?.('.sf-handoff-title')?.focus?.();
    return true;
  }

  closePartnerCheckout() {
    const openerId = this.partnerOpenerId;
    this.activePartnerCheckout = null;
    this.stage = this.partnerReturnStage || (this.hasAnyOrderFields() ? 3 : 1);
    this.render();
    const target =
      (openerId && this.container?.querySelector?.(`[data-partner-checkout="${openerId}"]`)) ||
      this.container?.querySelector?.('.sf-stage-title') ||
      this.container?.querySelector?.('.menu-category-title');
    if (target) {
      if (!target.hasAttribute?.('tabindex') && target.tagName !== 'BUTTON' && target.tagName !== 'A') {
        target.setAttribute?.('tabindex', '-1');
      }
      target.focus?.();
    }
  }

  renderPartnerCheckout(parent, platformId) {
    const plan = this.getPartnerCheckoutPlan(platformId);
    if (!plan) return;
    const placeText = platformId === 'food99' ? 'na 99Food' : `no ${plan.label}`;
    const titleId = `${this.idPrefix}-handoff-title`;
    const card = document.createElement('section');
    card.className = 'sf-stage-card sf-handoff-panel';
    card.setAttribute('role', 'region');
    card.setAttribute('aria-labelledby', titleId);
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closePartnerCheckout();
      }
    });

    const heading = document.createElement('h2');
    heading.id = titleId;
    heading.className = 'sf-stage-title sf-handoff-title';
    heading.setAttribute('tabindex', '-1');
    heading.textContent = plan.mode === 'direct_url'
      ? `Abrir item ${placeText}`
      : `Finalizar pedido ${placeText}`;
    card.appendChild(heading);

    if (plan.notice) {
      const notice = document.createElement('p');
      notice.className = 'sf-validation-msg sf-handoff-notice';
      notice.setAttribute('role', 'status');
      notice.textContent = plan.notice;
      card.appendChild(notice);
    }

    const list = document.createElement('ul');
    list.className = 'sf-handoff-list';
    list.setAttribute('aria-label', 'Itens selecionados para o app parceiro');
    for (const item of plan.items) {
      const li = document.createElement('li');
      li.className = 'sf-handoff-item';
      const info = document.createElement('div');
      info.className = 'sf-handoff-item-info';
      const title = document.createElement('span');
      title.className = 'review-item-title-qty';
      title.textContent = `${item.quantity}x ${item.name}`;
      info.appendChild(title);
      if (item.choiceLabel) {
        const opt = document.createElement('span');
        opt.className = 'sf-handoff-item-choice';
        opt.textContent = item.choiceLabel;
        info.appendChild(opt);
      }
      li.appendChild(info);
      if (item.lineTotal) {
        const price = document.createElement('span');
        price.className = 'review-item-price';
        price.textContent = item.lineTotal;
        li.appendChild(price);
      }
      if (item.itemUrl && item.itemUrl.startsWith('https://')) {
        const itemLink = document.createElement('a');
        itemLink.className = 'sf-handoff-item-link';
        itemLink.href = item.itemUrl;
        itemLink.target = '_blank';
        itemLink.rel = 'noopener noreferrer';
        itemLink.textContent = `Abrir ${placeText}`;
        itemLink.setAttribute('aria-label', `Abrir ${item.name} ${placeText} (abre em nova aba)`);
        li.appendChild(itemLink);
      }
      list.appendChild(li);
    }
    card.appendChild(list);

    const totalCents = this.getCartTotal();
    if (totalCents > 0 && this.getResolvedComponents().price) {
      const totalDiv = document.createElement('div');
      totalDiv.className = 'review-total-divider';
      const totalLabel = document.createElement('strong');
      totalLabel.textContent = 'Total estimado na vitrine';
      const totalVal = document.createElement('span');
      totalVal.className = 'review-total-val';
      totalVal.textContent = this.formatPrice(totalCents);
      totalDiv.append(totalLabel, totalVal);
      card.appendChild(totalDiv);
    }

    const statusEl = document.createElement('p');
    statusEl.className = 'sf-handoff-status';
    statusEl.setAttribute('role', 'status');
    statusEl.hidden = true;

    const fallbackWrap = document.createElement('div');
    fallbackWrap.className = 'sf-handoff-fallback';
    fallbackWrap.hidden = true;
    const textId = `${this.idPrefix}-handoff-copy`;
    const fallbackLabel = document.createElement('label');
    fallbackLabel.className = 'sf-field-label';
    fallbackLabel.setAttribute('for', textId);
    fallbackLabel.textContent = 'Copie manualmente a lista abaixo:';
    const textarea = document.createElement('textarea');
    textarea.id = textId;
    textarea.className = 'sf-textarea sf-handoff-textarea';
    textarea.readOnly = true;
    textarea.rows = Math.min(8, Math.max(3, plan.items.length + 2));
    textarea.value = plan.copyText;
    fallbackWrap.append(fallbackLabel, textarea);

    const actions = document.createElement('div');
    actions.className = 'sf-stage-actions sf-handoff-actions';

    if (plan.primaryUrl && plan.primaryUrl.startsWith('https://')) {
      const openLink = document.createElement('a');
      openLink.className = 'whatsapp-order-button sf-handoff-primary';
      openLink.href = plan.primaryUrl;
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.textContent = plan.mode === 'direct_url'
        ? `Abrir este item ${placeText}`
        : `Abrir loja ${placeText}`;
      actions.appendChild(openLink);
    }

    if (plan.fallbackUrl && plan.fallbackUrl.startsWith('https://') && plan.fallbackUrl !== plan.primaryUrl) {
      const fallbackLink = document.createElement('a');
      fallbackLink.className = 'sf-secondary-button sf-handoff-store-link';
      fallbackLink.href = plan.fallbackUrl;
      fallbackLink.target = '_blank';
      fallbackLink.rel = 'noopener noreferrer';
      fallbackLink.textContent = `Abrir loja ${placeText} (se o app não abrir)`;
      actions.appendChild(fallbackLink);
    }

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'sf-secondary-button sf-handoff-copy';
    copyBtn.textContent = 'Copiar lista do pedido';
    copyBtn.addEventListener('click', async () => {
      const writeText = globalThis.navigator?.clipboard?.writeText;
      let copied = false;
      if (typeof writeText === 'function') {
        try {
          await writeText.call(globalThis.navigator.clipboard, plan.copyText);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (copied) {
        statusEl.textContent = 'Lista do pedido copiada. Cole ou consulte ao adicionar os itens no app.';
        statusEl.hidden = false;
        fallbackWrap.hidden = true;
      } else {
        statusEl.textContent = 'Não foi possível copiar automaticamente. Selecione e copie a lista abaixo.';
        statusEl.hidden = false;
        fallbackWrap.hidden = false;
        textarea.value = plan.copyText;
        textarea.focus?.();
        textarea.select?.();
      }
    });
    actions.appendChild(copyBtn);

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'sf-secondary-button sf-handoff-back';
    backBtn.textContent = 'Voltar para sua seleção';
    backBtn.addEventListener('click', () => this.closePartnerCheckout());
    actions.appendChild(backBtn);

    card.append(actions, statusEl, fallbackWrap);
    parent.appendChild(card);
  }
}
