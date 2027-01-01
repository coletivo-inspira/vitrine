import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DIFF_STATUS_LABELS,
  applyAssistedImportToDraft,
  buildAssistedImportDiff,
  parseAssistedCatalogInput,
  validateAssistedRow
} from '../web/portal/assisted-catalog-import.mjs';
import {
  mountIntegrationsPanel,
  readDeliveryPlatformEntry,
  renderIntegrationsSection,
  writeDeliveryPlatformEntry
} from '../web/portal/integrations-panel.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const IFOOD_URL = 'https://www.ifood.com.br/delivery/belo-horizonte-mg/pizzaria-forno-de-minas/0f56a6a1-6301-430f-9544-128f339dc2bc';
const FOOD99_URL = 'https://food.99app.com/pt-BR/store/forno-de-minas';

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
    this.checked = false;
    this.value = '';
    this.type = '';
    this._text = '';
    this.classList = {
      add: (...t) => { this.className = [...new Set([...this.className.split(/\s+/), ...t])].filter(Boolean).join(' '); },
      remove: (...t) => { this.className = this.className.split(/\s+/).filter((c) => c && !t.includes(c)).join(' '); },
      contains: (t) => this.className.split(/\s+/).includes(t),
      toggle: (t, force) => { const on = force ?? !this.classList.contains(t); if (on) this.classList.add(t); else this.classList.remove(t); return on; }
    };
  }
  get id() { return this.attributes.id ?? ''; }
  set id(v) { this.attributes.id = String(v); }
  get textContent() { return this._text + this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(v) { this.childNodes = []; this._text = v == null ? '' : String(v); }
  appendChild(c) { c.parentNode?.removeChild?.(c); c.parentNode = this; this.childNodes.push(c); return c; }
  append(...nodes) { for (const n of nodes) if (n != null) this.appendChild(typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n); }
  removeChild(c) { this.childNodes = this.childNodes.filter((n) => n !== c); c.parentNode = null; }
  replaceChildren(...nodes) { for (const n of this.childNodes) n.parentNode = null; this.childNodes = []; this._text = ''; this.append(...nodes.flat()); }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'id') this.attributes.id = String(v);
  }
  getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; }
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  dispatch(type, init = {}) {
    const event = { type, target: this, currentTarget: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...init };
    for (const fn of this.listeners[type] ?? []) fn(event);
    return event;
  }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() { this.ownerDocument.activeElement = this; }
  matches(selector) {
    return selector.split(',').some((part) => {
      const s = part.trim();
      if (s.startsWith('#')) return this.id === s.slice(1);
      if (s.startsWith('.')) return this.classList.contains(s.slice(1));
      const attrEq = s.match(/^\[([a-z-]+)="([^"]*)"\]$/);
      if (attrEq) return this.getAttribute(attrEq[1]) === attrEq[2];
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
    createTextNode: (text) => { const n = new FakeNode('#text', doc); n.textContent = text; return n; },
    getElementById: (id) => doc.body.querySelector(`#${id}`)
  };
  doc.body = new FakeNode('body', doc);
  return doc;
}

function baseDraft() {
  return {
    schemaVersion: 1,
    template: 'pizzeria-v1',
    slug: 'forno-de-minas',
    businessName: 'Pizzaria Forno de Minas',
    whatsapp: '553135828479',
    categories: [
      {
        id: 'pizzas',
        name: 'Pizzas',
        items: [
          {
            id: 'alho-e-oleo',
            name: '01. Alho e Óleo',
            description: 'Parmesão, alho e mussarela.',
            priceCents: 3990,
            active: true,
            externalRef: { provider: 'ifood', externalItemId: 'dish-01' },
            externalProtectedFields: ['priceCents']
          },
          {
            id: 'calabresa',
            name: '02. Calabresa',
            description: 'Calabresa artesanal.',
            priceCents: 4200,
            active: true,
            externalRef: { provider: 'ifood', externalItemId: 'dish-02' }
          }
        ]
      }
    ]
  };
}

test('Importador assistido: JSON e CSV sem OAuth, validação anti-XSS e correção de linhas inválidas', () => {
  // JSON estruturado (formato Vitrine / iFood)
  const jsonInput = JSON.stringify({
    provider: 'ifood',
    categories: [
      {
        id: 'bebidas',
        name: 'Bebidas',
        items: [
          { id: 'dish-refri', name: 'Guaraná 2L', description: 'Gelado', price: 14.5, active: true },
          { id: 'dish-xss', name: '<script>alert(1)</script>', price: 10, externalItemUrl: 'javascript:alert(1)' }
        ]
      }
    ]
  });
  const parsedJson = parseAssistedCatalogInput(jsonInput, { format: 'json', defaultProvider: 'ifood' });
  assert.equal(parsedJson.format, 'json');
  assert.ok(parsedJson.validRows.length >= 1);
  assert.ok(parsedJson.errors.length >= 1);
  assert.ok(!JSON.stringify(parsedJson.validRows).includes('<script>'));
  assert.ok(!JSON.stringify(parsedJson.validRows).includes('javascript:'));

  // CSV com linha válida e linhas com XSS / esquema proibido
  const csv = [
    'categoria;nome;descricao;preco;ativo;external_id;plataforma;link_item',
    `Pizzas;01. Alho e Óleo;Parmesão e alho;45,90;sim;dish-01;ifood;${IFOOD_URL}?prato=dish-01`,
    'Pizzas;02. Calabresa;Calabresa e cebola;44,00;sim;dish-02;ifood;',
    'Bebidas;Refrigerante 2L;Cola;15,00;sim;dish-03;ifood;https://www.ifood.com.br/delivery/loja?prato=dish-03',
    'Bebidas;<img src=x onerror=alert(1)>;Teste XSS;10,00;sim;dish-bad;ifood;javascript:alert(1)'
  ].join('\n');

  const parsedCsv = parseAssistedCatalogInput(csv, { format: 'csv', defaultProvider: 'ifood' });
  assert.equal(parsedCsv.format, 'csv');
  assert.ok(parsedCsv.errors.length >= 1, 'Linha maliciosa deve ser reportada como erro');

  // Rejeições explícitas anti-XSS em validateAssistedRow
  for (const badRow of [
    { categoria: 'X', nome: 'Item', preco: '10,00', link_item: 'javascript:alert(1)' },
    { categoria: 'X', nome: 'Item', preco: '10,00', link_item: 'vbscript:msgbox(1)' },
    { categoria: 'X', nome: 'Item', preco: '10,00', link_item: 'data:text/html,<script>1</script>' },
    { categoria: 'X', nome: '<b>Invalido</b>', preco: '10,00' },
    { categoria: 'X', nome: 'Item', descricao: 'oi onerror=alert(1)', preco: '10,00' }
  ]) {
    const res = validateAssistedRow(badRow, 1, { defaultProvider: 'ifood' });
    assert.equal(res.ok, false, `Deveria bloquear linha: ${JSON.stringify(badRow)}`);
    assert.ok(res.errors.length >= 1);
  }

  // Corrigir a linha deixa válida
  const fixed = validateAssistedRow(
    { categoria: 'Bebidas', nome: 'Suco Natural', descricao: 'Laranja 500 ml', preco: '12,00', ativo: 'sim', plataforma: 'ifood' },
    1,
    { defaultProvider: 'ifood' }
  );
  assert.equal(fixed.ok, true);
  assert.equal(fixed.item.priceCents, 1200);
});

test('Importador assistido: diff Anterior → Novo, conflitos protegidos e aplicação sem publicar', () => {
  const original = baseDraft();
  const snapshotBefore = JSON.stringify(original);
  const csv = [
    'categoria;nome;descricao;preco;ativo;external_id;plataforma',
    'Pizzas;01. Alho e Óleo;Parmesão, alho e mussarela.;45,90;sim;dish-01;ifood',
    'Pizzas;02. Calabresa;Calabresa artesanal.;44,00;sim;dish-02;ifood',
    'Bebidas;Guaraná 2L;Gelado;14,50;sim;dish-03;ifood'
  ].join('\n');

  const parsed = parseAssistedCatalogInput(csv, { format: 'csv', defaultProvider: 'ifood' });
  const diff = buildAssistedImportDiff(original, parsed);

  assert.equal(DIFF_STATUS_LABELS.new, 'Novo');
  assert.equal(DIFF_STATUS_LABELS.updated, 'Atualizado');
  assert.equal(DIFF_STATUS_LABELS.conflict, 'Conflito protegido');
  assert.equal(DIFF_STATUS_LABELS.unchanged, 'Sem alterações');
  assert.equal(DIFF_STATUS_LABELS.skipped, 'Ignorado');

  const conflictEntry = diff.entries.find((e) => e.status === 'conflict');
  const updatedEntry = diff.entries.find((e) => e.status === 'updated');
  const addedEntry = diff.entries.find((e) => e.status === 'new');
  assert.ok(conflictEntry && updatedEntry && addedEntry);

  // Sem confirmar conflito protegido: não sobrescreve preço protegido e não muta o original
  const nextWithoutConflict = applyAssistedImportToDraft(original, diff, {
    selectedKeys: [addedEntry.key, updatedEntry.key, conflictEntry.key]
  });
  assert.equal(JSON.stringify(original), snapshotBefore);
  assert.equal(nextWithoutConflict.publishedAt, undefined);
  assert.equal(nextWithoutConflict.categories[0].items[0].priceCents, 3990);
  assert.equal(nextWithoutConflict.categories[0].items[1].priceCents, 4400);
  assert.equal(nextWithoutConflict.categories.find((c) => /bebidas/i.test(c.name)).items.length, 1);

  // Confirmando conflito protegido: aplica preço novo apenas ao rascunho retornado
  const nextWithConflict = applyAssistedImportToDraft(original, diff, {
    selectedKeys: [conflictEntry.key],
    confirmProtectedKeys: [conflictEntry.key]
  });
  assert.equal(nextWithConflict.categories[0].items[0].priceCents, 4590);
  assert.equal(original.categories[0].items[0].priceCents, 3990);
});

test('Contrato B e painel: toggle string/objeto, revisão Cancelar vs Aplicar ao rascunho e zero publicação automática', () => {
  const draft = baseDraft();

  // Desligado -> grava string HTTPS pura
  writeDeliveryPlatformEntry(draft, 'ifood', { url: IFOOD_URL, enabled: false });
  assert.equal(typeof draft.deliveryPlatforms.ifood, 'string');
  assert.equal(draft.deliveryPlatforms.ifood, IFOOD_URL);
  assert.equal(readDeliveryPlatformEntry(draft.deliveryPlatforms.ifood).enabled, false);

  // Ligado com preferência -> grava objeto sem provider
  writeDeliveryPlatformEntry(draft, 'ifood', { url: IFOOD_URL, enabled: true, preferredForCheckout: true });
  assert.deepEqual(draft.deliveryPlatforms.ifood, {
    storeUrl: IFOOD_URL,
    enabled: true,
    checkoutMode: 'assisted_handoff',
    preferredForCheckout: true
  });
  assert.equal('provider' in draft.deliveryPlatforms.ifood, false);

  // Ligar preferência na 99Food remove preferência anterior do iFood
  writeDeliveryPlatformEntry(draft, 'food99', { url: FOOD99_URL, enabled: true, preferredForCheckout: true });
  assert.equal(draft.deliveryPlatforms.ifood.preferredForCheckout, undefined);
  assert.equal(draft.deliveryPlatforms.food99.preferredForCheckout, true);

  // Desligar volta para string HTTPS pura
  writeDeliveryPlatformEntry(draft, 'ifood', { url: IFOOD_URL, enabled: false });
  assert.equal(draft.deliveryPlatforms.ifood, IFOOD_URL);

  // Renderização do painel sem OAuth, com diff, Cancelar e Aplicar ao rascunho
  const doc = createFakeDocument();
  const container = doc.createElement('section');
  doc.body.appendChild(container);
  let currentDraft = baseDraft();
  let changes = 0;

  mountIntegrationsPanel({
    container,
    doc,
    getContent: () => currentDraft,
    onChange: (next) => {
      if (next && typeof next === 'object') currentDraft = next;
      changes += 1;
    }
  });

  const text = container.textContent;
  assert.match(text, /iFood/);
  assert.match(text, /99Food/);
  assert.match(text, /Outros PDVs e Open Delivery/);
  assert.match(text, /Ativar redirecionamento no botão Avançar/);

  // Simula revisão direta via renderIntegrationsSection
  const diffHost = doc.createElement('div');
  const parsed = parseAssistedCatalogInput(
    'categoria;nome;descricao;preco;ativo;external_id;plataforma\nPizzas;01. Alho e Óleo;Desc;45,90;sim;dish-01;ifood\nBebidas;Água 500 ml;Sem gás;5,00;sim;dish-agua;ifood',
    { format: 'csv', defaultProvider: 'ifood' }
  );
  const diff = buildAssistedImportDiff(currentDraft, parsed);
  const selectedNewKeys = new Set(diff.entries.filter((e) => e.status === 'new').map((e) => e.key));
  let canceled = false;
  let applied = false;
  renderIntegrationsSection(diffHost, {
    state: {
      draft: currentDraft,
      importState: {
        rawText: 'csv',
        format: 'csv',
        defaultProvider: 'ifood',
        invalidRows: [],
        errors: [],
        warnings: [],
        diff,
        decisions: {
          selectedKeys: selectedNewKeys,
          confirmProtectedKeys: new Set()
        }
      }
    },
    handlers: {
      onCancelImport: () => { canceled = true; },
      onApplyImport: () => { applied = true; }
    }
  }, doc);

  const reviewText = diffHost.textContent;
  assert.match(reviewText, /Revisão da importação \(Anterior → Novo\)/);
  assert.match(reviewText, /Conflito protegido/);
  assert.match(reviewText, /Novo/);

  const buttons = diffHost.querySelectorAll('button');
  const cancelBtn = buttons.find((b) => b.textContent === 'Cancelar');
  const applyBtn = buttons.find((b) => b.textContent === 'Aplicar ao rascunho');
  assert.ok(cancelBtn && applyBtn);
  assert.equal(applyBtn.disabled, false);
  cancelBtn.click();
  assert.equal(canceled, true);
  assert.equal(changes, 0);
  applyBtn.click();
  assert.equal(applied, true);
  assert.equal(currentDraft.publishedAt, undefined);
});

test('Painel e CSS de integrações: segurança CSP e acessibilidade mobile/teclado', async () => {
  const js = await readFile(resolve(root, 'web/portal/integrations-panel.mjs'), 'utf8');
  const css = await readFile(resolve(root, 'web/portal/integrations-panel.css'), 'utf8');

  // Zero sinks inseguros de DOM/HTML/script inline
  assert.doesNotMatch(js, /\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write\(/);
  assert.doesNotMatch(js, /setAttribute\(\s*['"]style['"]|onclick=|onchange=/);

  // Requisitos de acessibilidade e Liquid Glass restrito ao portal
  assert.match(css, /min-height:\s*4[48]px/);
  assert.match(css, /3px solid/);
  assert.match(css, /@supports not/);
  assert.match(css, /prefers-reduced-transparency:\s*reduce/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});
