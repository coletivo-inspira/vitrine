// Ponte de avanço para apps parceiros (iFood, 99Food e conectores futuros).
// Módulo puro: zero efeitos colaterais no escopo global, sem chamadas de rede.

import { normalizeDeliveryPlatformUrl } from './delivery.mjs';

const SAFE_DISH_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

function defaultFormatPrice(cents) {
  if (typeof cents !== 'number' || Number.isNaN(cents) || cents < 0) return 'R$ 0,00';
  const whole = Math.floor(Math.round(cents) / 100);
  const dec = String(Math.round(cents) % 100).padStart(2, '0');
  return `R$ ${whole.toLocaleString('pt-BR')},${dec}`;
}

function partnerLocationText(id, label) {
  if (id === 'food99' || label === '99Food') return 'na 99Food';
  return `no ${label || 'app parceiro'}`;
}

function sanitizeLineTotal(item, formatPrice) {
  if (typeof item?.lineTotal === 'string' && item.lineTotal.trim()) return item.lineTotal.trim();
  if (typeof item?.lineTotalCents === 'number' && Number.isFinite(item.lineTotalCents) && item.lineTotalCents >= 0) {
    return formatPrice(item.lineTotalCents);
  }
  return '';
}

function resolveItems(items, formatPrice, mapUrl) {
  if (!Array.isArray(items)) return [];
  return items.filter(Boolean).map((item) => {
    const qty = Number.isSafeInteger(item.quantity) && item.quantity > 0 ? item.quantity : 1;
    const choiceLabel = typeof item.choiceLabel === 'string' ? item.choiceLabel.trim() : '';
    const lineTotal = sanitizeLineTotal(item, formatPrice);
    return {
      id: item.id == null ? '' : String(item.id),
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Item',
      quantity: qty,
      choiceLabel,
      lineTotal,
      itemUrl: typeof mapUrl === 'function' ? mapUrl(item) : null
    };
  });
}

/** Gera o link direto de um prato no iFood preservando o caminho da loja. */
export function buildIfoodDishUrl(storeUrl, dishId) {
  const base = normalizeDeliveryPlatformUrl('ifood', storeUrl);
  const id = typeof dishId === 'string' ? dishId.trim() : '';
  if (!base || !SAFE_DISH_ID_PATTERN.test(id)) return null;
  const url = new URL(base);
  url.searchParams.set('prato', id);
  return url.href;
}

/** Formata a lista do pedido em texto simples para conferir ou colar no app parceiro. */
export function formatPartnerOrderList({ businessName = '', items = [], totalCents = 0, formatPrice = defaultFormatPrice, platformLabel = '' } = {}) {
  const fmt = typeof formatPrice === 'function' ? formatPrice : defaultFormatPrice;
  const place = platformLabel ? ` ${partnerLocationText('', platformLabel)}` : '';
  const name = typeof businessName === 'string' && businessName.trim() ? ` — ${businessName.trim()}` : '';
  const lines = [`Pedido para montar${place}${name}:`];
  for (const item of resolveItems(items, fmt)) {
    const parts = [`- ${item.quantity}x ${item.name}`];
    if (item.choiceLabel) parts.push(`(${item.choiceLabel})`);
    if (item.lineTotal) parts.push(`— ${item.lineTotal}`);
    lines.push(parts.join(' '));
  }
  if (typeof totalCents === 'number' && Number.isFinite(totalCents) && totalCents > 0) {
    lines.push(`Total estimado na vitrine: ${fmt(totalCents)}`);
  }
  return lines.join('\n');
}

/** Registro extensível de adaptadores de checkout parceiro. */
export function createCheckoutBridgeRegistry(adapters = []) {
  const map = new Map();
  function register(adapter) {
    if (!adapter || typeof adapter.id !== 'string' || !adapter.id.trim() || typeof adapter.buildCheckoutPlan !== 'function') {
      throw new TypeError('Adaptador de checkout inválido: exige id e buildCheckoutPlan.');
    }
    map.set(adapter.id, adapter);
    return adapter;
  }
  for (const adapter of adapters) register(adapter);
  return {
    register,
    get: (id) => map.get(id) ?? null,
    list: () => [...map.values()],
    has: (id) => map.has(id)
  };
}

/** Adaptador do iFood: link direto `?prato=` para 1 item mapeado ou handoff assistido. */
export function createIfoodCheckoutAdapter() {
  return {
    id: 'ifood',
    label: 'iFood',
    supportsDirectCart: false,
    buildCheckoutPlan({ storeConfig, items = [], totalCents = 0, formatPrice = defaultFormatPrice, businessName = '' } = {}) {
      const fmt = typeof formatPrice === 'function' ? formatPrice : defaultFormatPrice;
      const storeUrl = normalizeDeliveryPlatformUrl('ifood', typeof storeConfig === 'string' ? storeConfig : storeConfig?.storeUrl ?? storeConfig?.url);
      const mapped = resolveItems(items, fmt, (item) => {
        const bridge = item?.externalBridge?.ifood;
        const validated = normalizeDeliveryPlatformUrl('ifood', bridge?.itemUrl);
        if (validated) return validated;
        return storeUrl ? buildIfoodDishUrl(storeUrl, bridge?.itemId) : null;
      });
      const copyText = formatPartnerOrderList({ businessName, items: mapped, totalCents, formatPrice: fmt, platformLabel: 'iFood' });
      const singleDirect = mapped.length === 1 && Boolean(mapped[0].itemUrl);
      if (singleDirect) {
        return {
          mode: 'direct_url',
          id: 'ifood',
          label: 'iFood',
          primaryUrl: mapped[0].itemUrl,
          fallbackUrl: storeUrl,
          singleItemDirect: true,
          items: mapped,
          copyText,
          notice: 'O iFood abre este prato diretamente. Confirme tamanho e adicionais no app antes de concluir.'
        };
      }
      return {
        mode: 'assisted_handoff',
        id: 'ifood',
        label: 'iFood',
        primaryUrl: storeUrl,
        fallbackUrl: storeUrl,
        singleItemDirect: false,
        items: mapped,
        copyText,
        notice: 'O iFood não preenche o carrinho por link: adicione os itens no app usando os atalhos ou a lista copiada.'
      };
    }
  };
}

/** Adaptador da 99Food: handoff assistido com lista pronta e links individuais quando houver. */
export function createFood99CheckoutAdapter() {
  return {
    id: 'food99',
    label: '99Food',
    supportsDirectCart: false,
    buildCheckoutPlan({ storeConfig, items = [], totalCents = 0, formatPrice = defaultFormatPrice, businessName = '' } = {}) {
      const fmt = typeof formatPrice === 'function' ? formatPrice : defaultFormatPrice;
      const storeUrl = normalizeDeliveryPlatformUrl('food99', typeof storeConfig === 'string' ? storeConfig : storeConfig?.storeUrl ?? storeConfig?.url);
      const mapped = resolveItems(items, fmt, (item) => normalizeDeliveryPlatformUrl('food99', item?.externalBridge?.food99?.itemUrl));
      const hasLinks = mapped.some((entry) => Boolean(entry.itemUrl));
      const copyText = formatPartnerOrderList({ businessName, items: mapped, totalCents, formatPrice: fmt, platformLabel: '99Food' });
      return {
        mode: 'assisted_handoff',
        id: 'food99',
        label: '99Food',
        primaryUrl: storeUrl,
        fallbackUrl: storeUrl,
        singleItemDirect: false,
        items: mapped,
        copyText,
        notice: hasLinks
          ? 'A 99Food não preenche o carrinho por link: adicione os itens no app usando os atalhos ou a lista copiada.'
          : 'A 99Food não preenche o carrinho por link: adicione os itens no app usando a lista copiada.'
      };
    }
  };
}

const DEFAULT_REGISTRY = createCheckoutBridgeRegistry([createIfoodCheckoutAdapter(), createFood99CheckoutAdapter()]);

/** Monta o plano de avanço para o parceiro usando o registro informado ou o padrão. */
export function buildPartnerCheckoutPlan({ platform, items = [], totalCents = 0, formatPrice = defaultFormatPrice, businessName = '', registry } = {}) {
  const id = typeof platform === 'string' ? platform : platform?.id;
  const adapter = (registry ?? DEFAULT_REGISTRY).get(id);
  if (!adapter) return null;
  const plan = adapter.buildCheckoutPlan({ storeConfig: platform, items, totalCents, formatPrice, businessName });
  if (!plan || typeof plan !== 'object') return null;
  const mode = adapter.supportsDirectCart === true ? plan.mode : plan.mode === 'direct_cart' ? 'assisted_handoff' : plan.mode;
  return { ...plan, mode };
}
