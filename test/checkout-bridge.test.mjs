import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIfoodDishUrl,
  buildPartnerCheckoutPlan,
  createCheckoutBridgeRegistry,
  formatPartnerOrderList
} from '../web/assets/checkout-bridge.mjs';
import {
  checkoutEnabledPlatforms,
  deliveryDraftErrors,
  projectPublicDeliveryPlatforms
} from '../web/assets/delivery.mjs';
import { StorefrontRenderer, formatPriceBRL } from '../web/assets/storefront-renderer.mjs';
import { compilePublicStorefront, renderStorefrontHtml } from '../src/publication-engine.mjs';

const IFOOD_URL = 'https://www.ifood.com.br/delivery/belo-horizonte-mg/pizzaria-forno-de-minas/0f56a6a1-6301-430f-9544-128f339dc2bc';
const FOOD99_URL = 'https://food.99app.com/pt-BR/store/forno-de-minas';
const ENGLISH_FORBIDDEN = ['Cart', 'Checkout', 'Close', 'Search', 'Shop'];

// DOM mínimo compatível com StorefrontRenderer (sem dependências externas).
class FakeNode {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.readOnly = false;
    this.selected = false;
    this._text = '';
    this.classList = {
      add: (...t) => { this.className = [...new Set([...this.className.split(/\s+/), ...t])].filter(Boolean).join(' '); },
      remove: (...t) => { this.className = this.className.split(/\s+/).filter((c) => c && !t.includes(c)).join(' '); },
      contains: (t) => this.className.split(/\s+/).includes(t),
      toggle: (t, force) => { const on = force ?? !this.classList.contains(t); if (on) this.classList.add(t); else this.classList.remove(t); return on; }
    };
  }
  get id() { return this.attributes.id ?? ''; }
  set id(value) { this.attributes.id = String(value); }
  get textContent() { return this._text + this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(value) { this.childNodes = []; this._text = value == null ? '' : String(value); }
  appendChild(child) { child.parentNode?.removeChild(child); child.parentNode = this; this.childNodes.push(child); return child; }
  append(...nodes) { for (const n of nodes) this.appendChild(n); }
  removeChild(child) { this.childNodes = this.childNodes.filter((n) => n !== child); child.parentNode = null; }
  replaceChildren(...nodes) { for (const n of this.childNodes) n.parentNode = null; this.childNodes = []; this._text = ''; this.append(...nodes.flat()); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; }
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  dispatch(type, init = {}) {
    const event = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...init };
    for (let n = this; n; n = n.parentNode) for (const fn of n.listeners[type] ?? []) fn(event);
    return event;
  }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() { this.ownerDocument.activeElement = this; }
  select() { this.selected = true; }
  matches(selector) {
    return selector.split(',').some((part) => {
      const s = part.trim();
      if (s.startsWith('.')) return this.classList.contains(s.slice(1));
      const attrEq = s.match(/^\[([a-z-]+)="([^"]*)"\]$/);
      if (attrEq) return this.getAttribute(attrEq[1]) === attrEq[2];
      const attr = s.match(/^\[([a-z-]+)\]$/);
      if (attr) return this.hasAttribute(attr[1]);
      return this.tagName === s.toUpperCase();
    });
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.matches?.(selector)) found.push(c);
        walk(c);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

function createFakeDocument() {
  const doc = {
    activeElement: null,
    createElement: (tag) => new FakeNode(tag, doc),
    createElementNS: (_ns, tag) => new FakeNode(tag, doc),
    createTextNode: (text) => { const n = new FakeNode('#text', doc); n.textContent = text; return n; },
    getElementById: (id) => doc.body.querySelectorAll('[id]').find((n) => n.id === id) ?? null,
    querySelector: (selector) => doc.body.querySelector(selector)
  };
  doc.body = new FakeNode('body', doc);
  return doc;
}

function buildDraft(deliveryPlatforms) {
  return {
    schemaVersion: 1,
    template: 'pizzeria-v1',
    slug: 'forno-de-minas',
    businessName: 'Pizzaria Forno de Minas',
    whatsapp: '553135828479',
    ...(deliveryPlatforms ? { deliveryPlatforms } : {}),
    categories: [
      {
        id: 'pizzas',
        name: 'Pizzas',
        items: [
          {
            id: 'marguerita',
            name: '15. Marguerita',
            description: 'Mussarela, tomate e manjericão.',
            priceCents: 3990,
            active: true,
            halfAndHalf: true,
            sizes: [
              { id: 'media', label: 'Média', priceCents: 3990 },
              { id: 'grande', label: 'Grande', priceCents: 4990 }
            ],
            extras: {
              label: 'Borda',
              choices: [{ id: 'catupiry', label: 'Catupiry', priceCents: 1290 }]
            },
            externalRef: {
              provider: 'ifood',
              merchantId: '0f56a6a1-6301-430f-9544-128f339dc2bc',
              externalCategoryId: 'cat-pizzas',
              externalItemId: 'dish-marg-01',
              externalItemUrl: `${IFOOD_URL}?prato=dish-marg-01`,
              syncedAt: '2027-01-01T18:00:00.000Z'
            }
          },
          {
            id: 'calabresa',
            name: '02. Calabresa',
            description: 'Calabresa e cebola.',
            priceCents: 4200,
            active: true
          },
          {
            id: 'guarana',
            name: 'Guaraná 2L',
            description: 'Refrigerante gelado.',
            priceCents: 1400,
            active: true
          }
        ]
      }
    ]
  };
}

async function compile(draft) {
  return compilePublicStorefront(
    draft,
    { slug: draft.slug, name: draft.businessName, template: draft.template },
    { revision: 1 }
  );
}

test('Ponte de checkout: sem integração habilitada mantém WhatsApp intacto e formato string legado', async () => {
  const { menu, json } = await compile(buildDraft({ ifood: IFOOD_URL, food99: FOOD99_URL }));
  assert.deepEqual(menu.deliveryPlatforms, { ifood: IFOOD_URL, food99: FOOD99_URL });
  assert.deepEqual(checkoutEnabledPlatforms(menu), []);
  assert.ok(!json.includes('"provider"'));
  assert.ok(!json.includes('"merchantId"'));
  assert.ok(!json.includes('"externalCategoryId"'));
  assert.ok(!json.includes('"syncedAt"'));

  const html = renderStorefrontHtml(menu);
  for (const term of ENGLISH_FORBIDDEN) {
    assert.ok(!new RegExp(`\\b${term}\\b`).test(html), `Termo proibido encontrado no HTML: ${term}`);
  }
  assert.doesNotMatch(html, /sf-partner-actions|sf-handoff-panel/);

  // Rejeita direct_cart para ifood e food99 no rascunho
  const errors = deliveryDraftErrors({
    deliveryPlatforms: {
      ifood: { storeUrl: IFOOD_URL, enabled: true, checkoutMode: 'direct_cart' },
      food99: { storeUrl: FOOD99_URL, enabled: true, checkoutMode: 'direct_cart' }
    }
  });
  assert.equal(errors.length, 2);
});

test('Ponte de checkout: 1 item mapeado abre ?prato={dishId}; sem ID cai para HTTPS da loja', () => {
  assert.equal(buildIfoodDishUrl(IFOOD_URL, 'dish-marg-01'), `${IFOOD_URL}?prato=dish-marg-01`);
  assert.equal(buildIfoodDishUrl('http://www.ifood.com.br/loja', 'dish-1'), null);
  assert.equal(buildIfoodDishUrl(IFOOD_URL, '../invalido'), null);

  const ifoodPlatform = { id: 'ifood', label: 'iFood', storeUrl: IFOOD_URL, checkoutMode: 'assisted_handoff' };

  const singleMapped = buildPartnerCheckoutPlan({
    platform: ifoodPlatform,
    items: [{
      id: 'marguerita',
      name: '15. Marguerita',
      quantity: 1,
      choiceLabel: 'Grande • Borda: Catupiry',
      lineTotalCents: 6280,
      externalBridge: { ifood: { itemId: 'dish-marg-01' } }
    }],
    totalCents: 6280,
    formatPrice: formatPriceBRL,
    businessName: 'Pizzaria Forno de Minas'
  });
  assert.equal(singleMapped.mode, 'direct_url');
  assert.equal(singleMapped.singleItemDirect, true);
  assert.equal(singleMapped.primaryUrl, `${IFOOD_URL}?prato=dish-marg-01`);
  assert.equal(singleMapped.fallbackUrl, IFOOD_URL);

  const singleUnmapped = buildPartnerCheckoutPlan({
    platform: ifoodPlatform,
    items: [{ id: 'calabresa', name: '02. Calabresa', quantity: 1, lineTotalCents: 4200 }],
    totalCents: 4200,
    formatPrice: formatPriceBRL,
    businessName: 'Pizzaria Forno de Minas'
  });
  assert.equal(singleUnmapped.mode, 'assisted_handoff');
  assert.equal(singleUnmapped.singleItemDirect, false);
  assert.equal(singleUnmapped.primaryUrl, IFOOD_URL);
  assert.ok(!singleUnmapped.primaryUrl.includes('?prato='));

  // 99Food permanece assisted_handoff e registro aceita futuro conector com direct_cart
  const food99Plan = buildPartnerCheckoutPlan({
    platform: { id: 'food99', label: '99Food', storeUrl: FOOD99_URL, checkoutMode: 'assisted_handoff' },
    items: [{ id: 'guarana', name: 'Guaraná 2L', quantity: 1, lineTotalCents: 1400 }],
    totalCents: 1400,
    formatPrice: formatPriceBRL,
    businessName: 'Pizzaria Forno de Minas'
  });
  assert.equal(food99Plan.mode, 'assisted_handoff');
  assert.equal(food99Plan.primaryUrl, FOOD99_URL);

  const customRegistry = createCheckoutBridgeRegistry([{
    id: 'futuro-pdv',
    label: 'Futuro PDV',
    supportsDirectCart: true,
    buildCheckoutPlan: () => ({ mode: 'direct_cart', id: 'futuro-pdv', label: 'Futuro PDV', items: [] })
  }]);
  assert.equal(buildPartnerCheckoutPlan({ platform: { id: 'futuro-pdv' }, registry: customRegistry }).mode, 'direct_cart');

  const formatted = formatPartnerOrderList({
    businessName: 'Pizzaria Forno de Minas',
    items: [{ name: 'Guaraná 2L', quantity: 2, lineTotalCents: 2800 }],
    totalCents: 2800,
    formatPrice: formatPriceBRL,
    platformLabel: 'iFood'
  });
  assert.match(formatted, /2x Guaraná 2L/);
  assert.match(formatted, /Pizzaria Forno de Minas/);
});

test('Ponte de checkout na UI: múltiplos itens, fallback <textarea>, foco/teclado, métricas sem PII e zero inglês proibido', async () => {
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const doc = createFakeDocument();
  globalThis.document = doc;

  const container = doc.createElement('main');
  doc.body.appendChild(container);
  const recordedMetrics = [];

  try {
    const { menu } = await compile(buildDraft({
      ifood: { storeUrl: IFOOD_URL, enabled: true, checkoutMode: 'assisted_handoff', preferredForCheckout: true },
      food99: { storeUrl: FOOD99_URL, enabled: true, checkoutMode: 'assisted_handoff' }
    }));

    assert.equal(menu.deliveryPlatforms.ifood.enabled, true);
    assert.equal(menu.deliveryPlatforms.ifood.preferredForCheckout, true);
    assert.equal('provider' in menu.deliveryPlatforms.ifood, false);
    assert.deepEqual(projectPublicDeliveryPlatforms({ deliveryPlatforms: { ifood: IFOOD_URL } }), {
      deliveryPlatforms: { ifood: IFOOD_URL }
    });

    const renderer = new StorefrontRenderer(container, menu, {
      recordMetric: (...args) => recordedMetrics.push(args)
    });
    renderer.render();

    // Seleciona pizza (Grande + borda Catupiry) e bebida
    renderer.cart.set('marguerita', 1);
    renderer.itemChoices.set('marguerita', { sizeId: 'grande', halfWith: '', extraId: 'catupiry' });
    renderer.cart.set('guarana', 2);

    // Abre handoff para iFood com múltiplos itens
    const opened = renderer.openPartnerCheckout('ifood', { fromStage: 3 });
    assert.equal(opened, true);

    // Métrica agregada emitida com APENAS o tipo do evento (zero itens, zero PII)
    assert.deepEqual(recordedMetrics, [['integration_checkout_ifood']]);
    // Foco movido ao título da região de handoff
    assert.equal(doc.activeElement?.getAttribute?.('class') ?? doc.activeElement?.className, 'sf-stage-title sf-handoff-title');

    const text = container.textContent;
    assert.match(text, /O iFood não preenche o carrinho por link: adicione os itens no app usando os atalhos ou a lista copiada\./);
    assert.match(text, /1x 15\. Marguerita/);
    assert.match(text, /Grande/);
    assert.match(text, /Catupiry/);
    assert.match(text, /2x Guaraná 2L/);
    for (const term of ENGLISH_FORBIDDEN) {
      assert.ok(!new RegExp(`\\b${term}\\b`).test(text), `Termo proibido encontrado no painel de handoff: ${term}`);
    }

    // Sem clipboard: fallback <textarea readonly> fica visível, focado e selecionado
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    const copyBtn = container.querySelector('.sf-handoff-copy');
    assert.ok(copyBtn);
    copyBtn.click();
    await new Promise((r) => setTimeout(r, 10));

    const fallbackWrap = container.querySelector('.sf-handoff-fallback');
    const textarea = container.querySelector('.sf-handoff-textarea');
    assert.equal(fallbackWrap.hidden, false);
    assert.equal(textarea.readOnly, true);
    assert.equal(textarea.selected, true);
    assert.equal(doc.activeElement, textarea);
    assert.match(textarea.value, /2x Guaraná 2L/);

    // Com clipboard falhando: também aciona o fallback
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText: async () => { throw new Error('negado'); } } }
    });
    copyBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fallbackWrap.hidden, false);

    // Com clipboard funcionando: confirma cópia e oculta fallback
    let copiedValue = '';
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText: async (v) => { copiedValue = v; } } }
    });
    copyBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fallbackWrap.hidden, true);
    assert.match(copiedValue, /1x 15\. Marguerita/);

    // Voltar para seleção preserva quantidades e opções
    const backBtn = container.querySelector('.sf-handoff-back');
    backBtn.click();
    assert.equal(renderer.cart.get('marguerita'), 1);
    assert.deepEqual(renderer.itemChoices.get('marguerita'), { sizeId: 'grande', halfWith: '', extraId: 'catupiry' });
    assert.equal(renderer.cart.get('guarana'), 2);
    assert.equal(renderer.activePartnerCheckout, null);

    // Aciona 99Food e fecha via tecla Escape
    renderer.openPartnerCheckout('food99', { fromStage: 3 });
    assert.deepEqual(recordedMetrics, [['integration_checkout_ifood'], ['integration_checkout_food99']]);
    const panel = container.querySelector('.sf-handoff-panel');
    panel.dispatch('keydown', { key: 'Escape' });
    assert.equal(renderer.activePartnerCheckout, null);
    assert.equal(renderer.cart.get('guarana'), 2);
  } finally {
    globalThis.document = prevDocument;
    if (prevNavigator === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNavigator });
  }
});
