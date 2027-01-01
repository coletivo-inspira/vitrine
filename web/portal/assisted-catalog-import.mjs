/**
 * Importador assistido de catálogo (sem OAuth) para o painel da Vitrine Inspira.
 * Módulo puro, sem dependências externas de Node ou DOM — executa em Node e no navegador.
 * Suporta JSON (exportações iFood, 99Food e Vitrine) e CSV/TSV (ou cola de planilha).
 * Nunca publica: apenas prepara a revisão (diff) e devolve um novo rascunho clonado.
 */
import { normalizeKey, parseActiveFlag } from './csv-catalog.js';

export const ASSISTED_PROVIDERS = Object.freeze(['ifood', 'food99']);

export const PROVIDER_DOMAINS = Object.freeze({
  ifood: 'ifood.com.br',
  food99: '99app.com'
});

export const PROVIDER_LABELS = Object.freeze({
  ifood: 'iFood',
  food99: '99Food'
});

export const PROTECTED_FIELD_KEYS = Object.freeze([
  'name',
  'description',
  'priceCents',
  'imageUrl',
  'sizes',
  'extras',
  'halfAndHalf'
]);

export const DIFF_STATUS_LABELS = Object.freeze({
  new: 'Novo',
  updated: 'Atualizado',
  conflict: 'Conflito protegido',
  unchanged: 'Sem alterações',
  skipped: 'Ignorado'
});

const FIELD_LABELS = Object.freeze({
  name: 'Nome',
  description: 'Descrição',
  priceCents: 'Preço',
  active: 'Ativo na vitrine',
  sizes: 'Tamanhos',
  extras: 'Adicionais',
  halfAndHalf: 'Meio a meio',
  externalRef: 'Vínculo externo'
});

// Proteção anti-XSS alinhada a csv-catalog.js e portal-validation.mjs.
const DANGEROUS_TEXT_PATTERN =
  /\b(?:javascript|vbscript)\s*:|(?:^|[\s"'=(])data\s*:|<\s*\/?\s*(?:script|iframe|object|embed|svg|img|style|link|meta|form|input|button|body|html|head|video|audio|a)\b|<\s*[a-z/!][^>]*>|\bon[a-z]+\s*=/i;

const EXTERNAL_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_IMPORT_ROWS = 200;
const MAX_NAME_LEN = 160;
const MAX_DESC_LEN = 280;
const MAX_PRICE_CENTS = 10_000_000;
const MAX_URL_LEN = 500;
const MIN_SIZES = 2;
const MAX_SIZES = 4;
const MAX_SIZE_LABEL = 30;
const MAX_EXTRAS_LABEL = 30;
const MAX_EXTRA_CHOICE_LABEL = 40;
const MAX_EXTRA_CHOICES = 6;

const HEADER_ALIASES = Object.freeze({
  categoria: 'categoria',
  category: 'categoria',
  secao: 'categoria',
  grupo: 'categoria',
  nome: 'nome',
  name: 'nome',
  item: 'nome',
  produto: 'nome',
  titulo: 'nome',
  prato: 'nome',
  descricao: 'descricao',
  description: 'descricao',
  desc: 'descricao',
  preco: 'preco',
  price: 'preco',
  valor: 'preco',
  preco_reais: 'preco',
  price_cents: 'price_cents',
  preco_centavos: 'price_cents',
  ativo: 'ativo',
  active: 'ativo',
  disponivel: 'ativo',
  status: 'ativo',
  visivel: 'ativo',
  external_id: 'external_id',
  prato_id: 'external_id',
  id_externo: 'external_id',
  codigo_externo: 'external_id',
  dish_id: 'external_id',
  item_id: 'external_id',
  sku: 'external_id',
  plataforma: 'plataforma',
  provider: 'plataforma',
  origem: 'plataforma',
  canal: 'plataforma',
  tamanhos: 'tamanhos',
  sizes: 'tamanhos',
  opcoes_tamanho: 'tamanhos',
  adicionais: 'adicionais',
  extras: 'adicionais',
  complementos: 'adicionais',
  bordas: 'adicionais',
  borda: 'adicionais',
  meio_a_meio: 'meio_a_meio',
  half_and_half: 'meio_a_meio',
  meioameio: 'meio_a_meio',
  permite_meio_a_meio: 'meio_a_meio',
  link_item: 'link_item',
  external_item_url: 'link_item',
  url_item: 'link_item',
  link: 'link_item',
  url: 'link_item'
});

function hasDangerousText(value) {
  return typeof value === 'string' && DANGEROUS_TEXT_PATTERN.test(value);
}

function normalizeHeader(raw) {
  return String(raw ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function slugId(value, fallback = 'opcao') {
  const slug = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || fallback;
}

function normalizeProvider(raw, fallback = 'ifood') {
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (clean === 'ifood') return 'ifood';
  if (clean === 'food99' || clean === '99food' || clean === '99app') return 'food99';
  if (!clean) return ASSISTED_PROVIDERS.includes(fallback) ? fallback : 'ifood';
  return null;
}

function validateExternalItemUrl(rawUrl, provider) {
  if (rawUrl === undefined || rawUrl === null || String(rawUrl).trim() === '') return { ok: true, url: null };
  const raw = String(rawUrl).trim();
  if (hasDangerousText(raw)) {
    return { ok: false, url: null, message: 'O link do item contém conteúdo não permitido.' };
  }
  if (raw.length > MAX_URL_LEN) {
    return { ok: false, url: null, message: 'O link do item ultrapassa o tamanho máximo permitido.' };
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, url: null, message: 'Use um link completo começando com https://.' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { ok: false, url: null, message: 'O link precisa usar https://, sem usuário, senha ou porta.' };
  }
  const domain = PROVIDER_DOMAINS[provider];
  const host = parsed.hostname.toLowerCase();
  if (domain && host !== domain && !host.endsWith(`.${domain}`)) {
    return {
      ok: false,
      url: null,
      message: `O link precisa pertencer ao domínio oficial (${domain}).`
    };
  }
  return { ok: true, url: parsed.href };
}

function formatCentsPtBr(cents) {
  if (!Number.isSafeInteger(cents)) return '—';
  const reais = Math.floor(cents / 100);
  const centavos = String(Math.abs(cents % 100)).padStart(2, '0');
  return `R$ ${reais.toLocaleString('pt-BR')},${centavos}`;
}

/**
 * Converte preço em texto ("25,00", "R$ 1.234,56", "25.00") ou número para centavos inteiros.
 * Retorna `null` quando o formato é inválido ou negativo.
 */
function parseFlexiblePriceToCents(raw, { isCents = false } = {}) {
  if (raw === undefined || raw === null || raw === '') return { empty: true, cents: 0 };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return { empty: false, cents: null };
    const cents = isCents ? Math.round(raw) : Math.round(raw * 100);
    return cents <= MAX_PRICE_CENTS ? { empty: false, cents } : { empty: false, cents: null };
  }
  const text = String(raw).trim();
  if (!text) return { empty: true, cents: 0 };
  if (hasDangerousText(text)) return { empty: false, cents: null };
  const cleaned = text.replace(/^R\$\s*/i, '').replace(/\s+/g, '');
  if (!cleaned) return { empty: true, cents: 0 };
  if (isCents) {
    if (!/^\d+$/.test(cleaned)) return { empty: false, cents: null };
    const cents = parseInt(cleaned, 10);
    return cents >= 0 && cents <= MAX_PRICE_CENTS ? { empty: false, cents } : { empty: false, cents: null };
  }
  // Aceita 1.234,56, 25,00, 25.00, 1234.56 ou inteiro simples 25
  if (/^\d{1,3}(?:\.\d{3})*(?:,\d{1,2})$/.test(cleaned)) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    const cents = Math.round(Number(normalized) * 100);
    return cents >= 0 && cents <= MAX_PRICE_CENTS ? { empty: false, cents } : { empty: false, cents: null };
  }
  if (/^\d+(?:,\d{1,2})?$/.test(cleaned)) {
    const [reaisStr, fracStr = ''] = cleaned.split(',');
    const cents = parseInt(reaisStr, 10) * 100 + parseInt(fracStr.padEnd(2, '0').slice(0, 2), 10);
    return cents >= 0 && cents <= MAX_PRICE_CENTS ? { empty: false, cents } : { empty: false, cents: null };
  }
  if (/^\d+(?:\.\d{1,2})$/.test(cleaned)) {
    const [reaisStr, fracStr = ''] = cleaned.split('.');
    const cents = parseInt(reaisStr, 10) * 100 + parseInt(fracStr.padEnd(2, '0').slice(0, 2), 10);
    return cents >= 0 && cents <= MAX_PRICE_CENTS ? { empty: false, cents } : { empty: false, cents: null };
  }
  return { empty: false, cents: null };
}

function parseBoolFlag(raw, { defaultValue = true } = {}) {
  if (typeof raw === 'boolean') return raw;
  if (raw === undefined || raw === null) return defaultValue;
  const text = String(raw).trim();
  if (!text) return defaultValue;
  const upper = text.toUpperCase();
  if (['AVAILABLE', 'ACTIVE', 'ENABLED', 'ONLINE', 'ON'].includes(upper)) return true;
  if (['UNAVAILABLE', 'PAUSED', 'INACTIVE', 'DISABLED', 'OFFLINE', 'OFF', 'SOLD_OUT'].includes(upper)) return false;
  return parseActiveFlag(text);
}

function parseSizesInput(raw) {
  if (raw === undefined || raw === null) return { ok: true, sizes: undefined };
  if (typeof raw === 'string' && !raw.trim()) return { ok: true, sizes: undefined };
  let entries = [];
  if (Array.isArray(raw)) {
    entries = raw;
  } else if (typeof raw === 'string') {
    const text = raw.trim();
    if (hasDangerousText(text)) {
      return { ok: false, sizes: undefined, message: 'Os tamanhos contêm conteúdo não permitido.' };
    }
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) throw new Error('não é lista');
        entries = parsed;
      } catch {
        return { ok: false, sizes: undefined, message: 'JSON de tamanhos inválido. Use ex.: Média:29,90|Grande:39,90.' };
      }
    } else {
      entries = text.split('|').map((part) => part.trim()).filter(Boolean).map((part) => {
        const sepIdx = part.search(/[:=]/);
        if (sepIdx <= 0) return { invalid: true, raw: part };
        const label = part.slice(0, sepIdx).trim();
        const pricePart = part.slice(sepIdx + 1).trim();
        const price = parseFlexiblePriceToCents(pricePart);
        return { label, priceCents: price.empty ? null : price.cents };
      });
    }
  } else {
    return { ok: false, sizes: undefined, message: 'Formato de tamanhos inválido.' };
  }

  if (entries.length < MIN_SIZES || entries.length > MAX_SIZES) {
    return {
      ok: false,
      sizes: undefined,
      message: `Informe de ${MIN_SIZES} a ${MAX_SIZES} tamanhos (ex.: Média:29,90|Grande:39,90).`
    };
  }
  const usedIds = new Set();
  const normalized = [];
  for (const entry of entries) {
    if (!entry || entry.invalid) {
      return { ok: false, sizes: undefined, message: 'Use o formato Nome:Preço separados por | (ex.: Média:29,90|Grande:39,90).' };
    }
    const label = String(entry.label ?? entry.name ?? '').trim();
    if (!label || label.length > MAX_SIZE_LABEL || hasDangerousText(label)) {
      return { ok: false, sizes: undefined, message: `Cada tamanho precisa de nome válido (até ${MAX_SIZE_LABEL} caracteres).` };
    }
    let priceCents = null;
    if (Number.isSafeInteger(entry.priceCents)) {
      priceCents = entry.priceCents;
    } else if (entry.price !== undefined) {
      const p = parseFlexiblePriceToCents(entry.price?.value ?? entry.price);
      priceCents = p.empty ? null : p.cents;
    }
    if (!Number.isSafeInteger(priceCents) || priceCents <= 0 || priceCents > MAX_PRICE_CENTS) {
      return { ok: false, sizes: undefined, message: `Preço inválido no tamanho "${label}". Use valor maior que R$ 0,00.` };
    }
    let id = slugId(entry.id || label, 'tamanho');
    if (usedIds.has(id)) {
      return { ok: false, sizes: undefined, message: `Tamanho repetido: "${label}".` };
    }
    usedIds.add(id);
    normalized.push({ id, label, priceCents });
  }
  return { ok: true, sizes: normalized };
}

function parseExtrasInput(raw) {
  if (raw === undefined || raw === null) return { ok: true, extras: undefined };
  if (typeof raw === 'string' && !raw.trim()) return { ok: true, extras: undefined };
  let groupLabel = 'Adicionais';
  let rawChoices = [];

  if (typeof raw === 'object' && !Array.isArray(raw)) {
    groupLabel = String(raw.label ?? raw.name ?? 'Adicionais').trim();
    rawChoices = Array.isArray(raw.choices) ? raw.choices : Array.isArray(raw.options) ? raw.options : [];
  } else if (typeof raw === 'string') {
    const text = raw.trim();
    if (hasDangerousText(text)) {
      return { ok: false, extras: undefined, message: 'Os adicionais contêm conteúdo não permitido.' };
    }
    if (text.startsWith('{')) {
      try {
        const parsed = JSON.parse(text);
        groupLabel = String(parsed.label ?? parsed.name ?? 'Adicionais').trim();
        rawChoices = Array.isArray(parsed.choices) ? parsed.choices : Array.isArray(parsed.options) ? parsed.options : [];
      } catch {
        return { ok: false, extras: undefined, message: 'JSON de adicionais inválido. Use ex.: Borda>Catupiry:9,90|Cheddar:8,00.' };
      }
    } else {
      let body = text;
      const groupIdx = text.indexOf('>');
      if (groupIdx > 0) {
        groupLabel = text.slice(0, groupIdx).trim();
        body = text.slice(groupIdx + 1).trim();
      }
      rawChoices = body.split('|').map((part) => part.trim()).filter(Boolean).map((part) => {
        const sepIdx = part.search(/[:=]/);
        if (sepIdx <= 0) return { label: part, priceCents: 0 };
        const label = part.slice(0, sepIdx).trim();
        const pricePart = part.slice(sepIdx + 1).trim();
        const price = parseFlexiblePriceToCents(pricePart);
        return { label, priceCents: price.empty ? 0 : price.cents };
      });
    }
  } else {
    return { ok: false, extras: undefined, message: 'Formato de adicionais inválido.' };
  }

  if (!groupLabel || groupLabel.length > MAX_EXTRAS_LABEL || hasDangerousText(groupLabel)) {
    return { ok: false, extras: undefined, message: `O nome do grupo de adicionais deve ter até ${MAX_EXTRAS_LABEL} caracteres válidos.` };
  }
  if (!rawChoices.length || rawChoices.length > MAX_EXTRA_CHOICES) {
    return {
      ok: false,
      extras: undefined,
      message: `Informe de 1 a ${MAX_EXTRA_CHOICES} opções de adicional (ex.: Borda>Catupiry:9,90|Cheddar:8,00).`
    };
  }
  const usedIds = new Set();
  const choices = [];
  for (const choice of rawChoices) {
    const label = String(choice?.label ?? choice?.name ?? '').trim();
    if (!label || label.length > MAX_EXTRA_CHOICE_LABEL || hasDangerousText(label)) {
      return { ok: false, extras: undefined, message: `Cada adicional precisa de nome válido (até ${MAX_EXTRA_CHOICE_LABEL} caracteres).` };
    }
    let priceCents = null;
    if (Number.isSafeInteger(choice?.priceCents)) {
      priceCents = choice.priceCents;
    } else if (choice?.price !== undefined) {
      const p = parseFlexiblePriceToCents(choice.price?.value ?? choice.price);
      priceCents = p.empty ? 0 : p.cents;
    } else {
      priceCents = 0;
    }
    if (!Number.isSafeInteger(priceCents) || priceCents < 0 || priceCents > MAX_PRICE_CENTS) {
      return { ok: false, extras: undefined, message: `Preço inválido no adicional "${label}".` };
    }
    const id = slugId(choice?.id || label, 'adicional');
    if (usedIds.has(id)) {
      return { ok: false, extras: undefined, message: `Adicional repetido: "${label}".` };
    }
    usedIds.add(id);
    const entry = { id, label, priceCents };
    if (choice?.prices && typeof choice.prices === 'object' && !Array.isArray(choice.prices)) {
      entry.prices = { ...choice.prices };
    }
    choices.push(entry);
  }
  return { ok: true, extras: { label: groupLabel, choices } };
}

function serializeSizes(sizes) {
  if (!Array.isArray(sizes) || !sizes.length) return '';
  return sizes.map((s) => `${s.label}:${(s.priceCents / 100).toFixed(2).replace('.', ',')}`).join('|');
}

function serializeExtras(extras) {
  if (!extras || !Array.isArray(extras.choices) || !extras.choices.length) return '';
  const body = extras.choices.map((c) => `${c.label}:${(c.priceCents / 100).toFixed(2).replace('.', ',')}`).join('|');
  return `${extras.label || 'Adicionais'}>${body}`;
}

function splitDelimitedText(text, forcedDelimiter = null) {
  let clean = String(text ?? '');
  if (clean.charCodeAt(0) === 0xfeff) clean = clean.slice(1);
  clean = clean.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const firstLine = clean.split('\n').find((line) => line.trim() !== '') || '';
  let delimiter = forcedDelimiter;
  if (!delimiter) {
    const tabCount = (firstLine.match(/\t/g) || []).length;
    const semiCount = (firstLine.match(/;/g) || []).length;
    const commaCount = (firstLine.match(/,/g) || []).length;
    if (tabCount > 0 && tabCount >= semiCount && tabCount >= commaCount) delimiter = '\t';
    else if (semiCount > 0 && semiCount >= commaCount) delimiter = ';';
    else if (commaCount > 0) delimiter = ',';
    else delimiter = ';';
  }

  const rows = [];
  let row = [];
  let value = '';
  let inQuotes = false;
  let startLine = 1;
  let currentLine = 1;

  for (let i = 0; i < clean.length; i += 1) {
    const char = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (char === '"') {
        if (next === '"') {
          value += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === '\n') currentLine += 1;
        value += char;
      }
    } else if (char === '"' && value === '') {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(value);
      value = '';
    } else if (char === '\n') {
      row.push(value);
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push({ line: startLine, cells: row });
      }
      row = [];
      value = '';
      currentLine += 1;
      startLine = currentLine;
    } else {
      value += char;
    }
  }
  if (value !== '' || row.length > 0) {
    row.push(value);
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push({ line: startLine, cells: row });
    }
  }

  return { delimiter, rows };
}

function buildIfoodItemUrl(storeUrl, dishId) {
  if (!storeUrl || !dishId) return null;
  const check = validateExternalItemUrl(storeUrl, 'ifood');
  if (!check.ok || !check.url) return null;
  const url = new URL(check.url);
  url.searchParams.set('prato', String(dishId));
  return url.href;
}

function extractOptionsFromPartnerItem(rawItem) {
  let sizes = rawItem?.sizes;
  let extras = rawItem?.extras;
  let halfAndHalf = rawItem?.halfAndHalf ?? rawItem?.half_and_half ?? rawItem?.allowHalfAndHalf;

  const groups = Array.isArray(rawItem?.optionGroups)
    ? rawItem.optionGroups
    : Array.isArray(rawItem?.option_groups)
      ? rawItem.option_groups
      : Array.isArray(rawItem?.specs)
        ? rawItem.specs
        : [];

  for (const group of groups) {
    const groupName = String(group?.name ?? group?.label ?? '').trim();
    const options = Array.isArray(group?.options)
      ? group.options
      : Array.isArray(group?.choices)
        ? group.choices
        : [];
    if (!options.length) continue;

    if (/meio\s*a\s*meio|sabor/i.test(groupName) && Number(group?.max ?? group?.maxSelection ?? 1) >= 2) {
      halfAndHalf = true;
    }
    if (!sizes && /tamanho|size/i.test(groupName) && options.length >= MIN_SIZES) {
      sizes = options.slice(0, MAX_SIZES).map((opt) => {
        const rawPrice = opt?.priceCents ?? opt?.price_cents ?? opt?.price?.value ?? opt?.price ?? 0;
        const p = parseFlexiblePriceToCents(rawPrice, { isCents: Number.isSafeInteger(opt?.priceCents ?? opt?.price_cents) });
        return { id: slugId(opt?.id || opt?.name || opt?.label, 'tamanho'), label: String(opt?.name ?? opt?.label ?? '').trim(), priceCents: p.cents ?? 0 };
      });
    } else if (!extras && /borda|adicion|extra|complement/i.test(groupName)) {
      extras = {
        label: (groupName || 'Adicionais').slice(0, MAX_EXTRAS_LABEL),
        choices: options.slice(0, MAX_EXTRA_CHOICES).map((opt) => {
          const rawPrice = opt?.priceCents ?? opt?.price_cents ?? opt?.price?.value ?? opt?.price ?? 0;
          const p = parseFlexiblePriceToCents(rawPrice, { isCents: Number.isSafeInteger(opt?.priceCents ?? opt?.price_cents) });
          return { id: slugId(opt?.id || opt?.name || opt?.label, 'adicional'), label: String(opt?.name ?? opt?.label ?? '').trim(), priceCents: p.cents ?? 0 };
        })
      };
    }
  }

  return { sizes, extras, halfAndHalf };
}

function extractRawRowsFromJson(payload, defaultProvider) {
  const warnings = [];
  const rows = [];
  let detectedProvider = normalizeProvider(payload?.provider, defaultProvider) || defaultProvider;
  const merchantId = String(payload?.merchantId ?? payload?.merchant_id ?? payload?.app_shop_id ?? payload?.shop_id ?? '').trim() || null;
  if (payload?.app_shop_id || payload?.shop_id) detectedProvider = 'food99';
  const storeUrl = typeof payload?.storeUrl === 'string' ? payload.storeUrl.trim() : '';

  const pushItem = (rawItem, categoryName, categoryId, idx) => {
    if (!rawItem || typeof rawItem !== 'object') return;
    const itemProvider = normalizeProvider(
      rawItem?.externalRef?.provider ?? rawItem?.provider ?? rawItem?.plataforma,
      detectedProvider
    ) || detectedProvider;
    const extId = String(
      rawItem?.externalRef?.externalItemId ??
      rawItem?.external_id ??
      rawItem?.prato_id ??
      rawItem?.dish_id ??
      rawItem?.item_id ??
      rawItem?.productId ??
      rawItem?.externalCode ??
      rawItem?.id ??
      ''
    ).trim();

    const { sizes, extras, halfAndHalf } = extractOptionsFromPartnerItem(rawItem);
    let priceValue = '';
    let priceCents;
    if (Number.isSafeInteger(rawItem?.priceCents)) {
      priceCents = rawItem.priceCents;
      priceValue = (priceCents / 100).toFixed(2).replace('.', ',');
    } else if (Number.isSafeInteger(rawItem?.price_cents)) {
      priceCents = rawItem.price_cents;
      priceValue = (priceCents / 100).toFixed(2).replace('.', ',');
    } else if (rawItem?.price && typeof rawItem.price === 'object') {
      const val = rawItem.price.value ?? rawItem.price.amount ?? rawItem.price.originalValue;
      const p = parseFlexiblePriceToCents(val);
      if (p.cents !== null) priceCents = p.cents;
      priceValue = val !== undefined && val !== null ? String(val) : '';
    } else if (rawItem?.price !== undefined && rawItem?.price !== null) {
      const isLikelyCents = itemProvider === 'food99' && Number.isInteger(rawItem.price) && rawItem.price >= 100 && !String(rawItem.price).includes('.');
      const p = parseFlexiblePriceToCents(rawItem.price, { isCents: isLikelyCents });
      if (p.cents !== null) priceCents = p.cents;
      priceValue = isLikelyCents && p.cents !== null
        ? (p.cents / 100).toFixed(2).replace('.', ',')
        : String(rawItem.price);
    }

    let linkItem = String(
      rawItem?.externalRef?.externalItemUrl ??
      rawItem?.link_item ??
      rawItem?.externalItemUrl ??
      rawItem?.itemUrl ??
      rawItem?.url ??
      ''
    ).trim();
    if (!linkItem && itemProvider === 'ifood' && storeUrl && extId) {
      linkItem = buildIfoodItemUrl(storeUrl, extId) || '';
    }

    const sourceImageUrl = rawItem?.sourceImageUrl ?? rawItem?.imagePath ?? rawItem?.image_url ?? rawItem?.imageUrl ?? null;
    if (sourceImageUrl && /^https?:\/\//i.test(String(sourceImageUrl))) {
      warnings.push({
        line: idx,
        code: 'EXTERNAL_IMAGE_SKIPPED',
        message: `A imagem externa de "${String(rawItem?.name ?? rawItem?.dish_name ?? `Item ${idx}`)}" não é aplicada diretamente na importação assistida (envie uma foto própria ou use a sincronização oficial).`
      });
    }

    const activeRaw = rawItem?.active !== undefined
      ? rawItem.active
      : rawItem?.available !== undefined
        ? rawItem.available
        : rawItem?.status !== undefined
          ? rawItem.status
          : true;

    rows.push({
      line: idx,
      categoria: String(categoryName || rawItem?.categoria || rawItem?.category || 'Geral').trim(),
      nome: String(rawItem?.name ?? rawItem?.nome ?? rawItem?.dish_name ?? '').trim(),
      descricao: String(rawItem?.description ?? rawItem?.descricao ?? '').trim(),
      preco: priceValue,
      priceCents,
      ativo: typeof activeRaw === 'boolean' ? (activeRaw ? 'sim' : 'nao') : String(activeRaw),
      active: parseBoolFlag(activeRaw, { defaultValue: true }),
      external_id: extId,
      externalCategoryId: categoryId || rawItem?.externalRef?.externalCategoryId || '',
      merchantId: merchantId || rawItem?.externalRef?.merchantId || '',
      plataforma: itemProvider,
      tamanhos: Array.isArray(sizes) ? serializeSizes(sizes) : (typeof sizes === 'string' ? sizes : ''),
      sizes: Array.isArray(sizes) ? sizes : undefined,
      adicionais: extras && typeof extras === 'object' ? serializeExtras(extras) : (typeof extras === 'string' ? extras : ''),
      extras: extras && typeof extras === 'object' ? extras : undefined,
      meio_a_meio: halfAndHalf === true ? 'sim' : halfAndHalf === false ? 'nao' : String(halfAndHalf ?? ''),
      link_item: linkItem
    });
  };

  let idx = 1;
  if (Array.isArray(payload)) {
    for (const item of payload) {
      pushItem(item, item?.categoria || item?.category || 'Geral', item?.categoryId || '', idx);
      idx += 1;
    }
  } else if (payload && typeof payload === 'object') {
    const catalogs = Array.isArray(payload.catalogs) ? payload.catalogs : null;
    if (catalogs) {
      for (const catalog of catalogs) {
        const cats = Array.isArray(catalog?.categories) ? catalog.categories : [];
        for (const cat of cats) {
          const items = Array.isArray(cat?.items) ? cat.items : Array.isArray(cat?.dishes) ? cat.dishes : [];
          for (const item of items) {
            pushItem(item, cat?.name ?? cat?.category_name ?? 'Geral', cat?.id ?? cat?.category_id ?? '', idx);
            idx += 1;
          }
        }
      }
    } else if (Array.isArray(payload.categories) || Array.isArray(payload.menus)) {
      const cats = Array.isArray(payload.categories) ? payload.categories : payload.menus;
      for (const cat of cats) {
        const items = Array.isArray(cat?.items) ? cat.items : Array.isArray(cat?.dishes) ? cat.dishes : [];
        for (const item of items) {
          pushItem(item, cat?.name ?? cat?.category_name ?? 'Geral', cat?.id ?? cat?.category_id ?? '', idx);
          idx += 1;
        }
      }
    } else if (Array.isArray(payload.items) || Array.isArray(payload.dishes)) {
      const items = Array.isArray(payload.items) ? payload.items : payload.dishes;
      for (const item of items) {
        pushItem(item, item?.categoria ?? item?.category ?? 'Geral', item?.categoryId ?? '', idx);
        idx += 1;
      }
    }
  }

  return { provider: detectedProvider, merchantId, rows, warnings };
}

/**
 * Valida uma linha individual do importador assistido (inclusive após edição inline).
 * Retorna `{ ok, line, errors, warnings, item, raw }`.
 */
export function validateAssistedRow(row, index = 0, { defaultProvider = 'ifood', catalogType = 'products' } = {}) {
  const line = Number.isSafeInteger(row?.line) && row.line > 0 ? row.line : index + 1;
  const errors = [];
  const warnings = [];
  const addError = (field, message) => errors.push({ line, field, message });

  const categoria = String(row?.categoria ?? row?.category ?? '').trim();
  const nome = String(row?.nome ?? row?.name ?? '').trim();
  const descricao = String(row?.descricao ?? row?.description ?? '').trim();
  const externalId = String(row?.external_id ?? row?.prato_id ?? row?.externalRef?.externalItemId ?? '').trim();
  const plataformaRaw = String(row?.plataforma ?? row?.provider ?? row?.externalRef?.provider ?? defaultProvider ?? 'ifood').trim();
  const linkItemRaw = String(row?.link_item ?? row?.externalItemUrl ?? row?.externalRef?.externalItemUrl ?? '').trim();

  if (!categoria) {
    addError('categoria', 'Informe a categoria do item.');
  } else if (categoria.length > MAX_NAME_LEN) {
    addError('categoria', `A categoria deve ter no máximo ${MAX_NAME_LEN} caracteres.`);
  } else if (hasDangerousText(categoria)) {
    addError('categoria', 'A categoria contém código ou link não permitido.');
  }

  if (!nome) {
    addError('nome', 'Informe o nome do item.');
  } else if (nome.length > MAX_NAME_LEN) {
    addError('nome', `O nome deve ter no máximo ${MAX_NAME_LEN} caracteres.`);
  } else if (hasDangerousText(nome)) {
    addError('nome', 'O nome contém código ou link não permitido.');
  }

  if (descricao.length > MAX_DESC_LEN) {
    addError('descricao', `A descrição deve ter no máximo ${MAX_DESC_LEN} caracteres.`);
  } else if (hasDangerousText(descricao)) {
    addError('descricao', 'A descrição contém código ou link não permitido.');
  }

  const provider = normalizeProvider(plataformaRaw, defaultProvider);
  if (!provider) {
    addError('plataforma', 'Use "ifood" ou "food99".');
  }

  if (externalId) {
    if (hasDangerousText(externalId) || !EXTERNAL_ID_PATTERN.test(externalId)) {
      addError('external_id', 'Use apenas letras, números, ponto, hífen ou sublinhado (até 128 caracteres).');
    }
  }

  const urlResult = validateExternalItemUrl(linkItemRaw, provider || defaultProvider);
  if (!urlResult.ok) {
    addError('link_item', urlResult.message);
  }

  const sizesSource = row?.tamanhos !== undefined && String(row.tamanhos).trim() !== ''
    ? row.tamanhos
    : row?.sizes;
  const sizesResult = parseSizesInput(sizesSource);
  if (!sizesResult.ok) {
    addError('tamanhos', sizesResult.message);
  }

  const extrasSource = row?.adicionais !== undefined && String(row.adicionais).trim() !== ''
    ? row.adicionais
    : row?.extras;
  const extrasResult = parseExtrasInput(extrasSource);
  if (!extrasResult.ok) {
    addError('adicionais', extrasResult.message);
  }

  const halfRaw = row?.meio_a_meio !== undefined ? row.meio_a_meio : row?.halfAndHalf;
  const halfParsed = parseBoolFlag(halfRaw, { defaultValue: false });
  if (halfParsed === null) {
    addError('meio_a_meio', 'Use "sim" ou "nao".');
  }

  const activeRaw = row?.ativo !== undefined ? row.ativo : row?.active;
  const activeParsed = parseBoolFlag(activeRaw, { defaultValue: true });
  if (activeParsed === null) {
    addError('ativo', 'Use "sim" ou "nao".');
  }

  let priceCents = null;
  if (row?.preco !== undefined && String(row.preco).trim() !== '') {
    const parsedPrice = parseFlexiblePriceToCents(row.preco);
    priceCents = parsedPrice.cents;
  } else if (Number.isSafeInteger(row?.priceCents)) {
    priceCents = row.priceCents;
  } else if (sizesResult.ok && sizesResult.sizes?.length) {
    priceCents = Math.min(...sizesResult.sizes.map((s) => s.priceCents));
  } else if (catalogType === 'quote') {
    priceCents = 0;
  } else {
    priceCents = 0;
  }

  if (priceCents === null || priceCents < 0 || priceCents > MAX_PRICE_CENTS) {
    addError('preco', 'Informe um preço válido (ex.: 29,90).');
  } else if (priceCents === 0 && catalogType !== 'quote' && !(sizesResult.ok && sizesResult.sizes?.length)) {
    addError('preco', 'Informe um preço maior que R$ 0,00 (ou defina tamanhos com preço).');
  }

  const safeRaw = {
    line,
    categoria: String(row?.categoria ?? row?.category ?? ''),
    nome: String(row?.nome ?? row?.name ?? ''),
    descricao: String(row?.descricao ?? row?.description ?? ''),
    preco: String(row?.preco ?? (Number.isSafeInteger(row?.priceCents) ? (row.priceCents / 100).toFixed(2).replace('.', ',') : '')),
    ativo: typeof activeRaw === 'boolean' ? (activeRaw ? 'sim' : 'nao') : String(row?.ativo ?? 'sim'),
    external_id: externalId,
    plataforma: String(row?.plataforma ?? provider ?? defaultProvider),
    tamanhos: typeof row?.tamanhos === 'string' ? row.tamanhos : serializeSizes(row?.sizes),
    adicionais: typeof row?.adicionais === 'string' ? row.adicionais : serializeExtras(row?.extras),
    meio_a_meio: typeof halfRaw === 'boolean' ? (halfRaw ? 'sim' : 'nao') : String(row?.meio_a_meio ?? ''),
    link_item: linkItemRaw
  };

  if (errors.length > 0) {
    return { ok: false, line, errors, warnings, item: null, raw: safeRaw };
  }

  const item = {
    line,
    categoria,
    nome,
    descricao,
    priceCents,
    active: activeParsed !== false
  };
  if (sizesResult.sizes) item.sizes = sizesResult.sizes;
  if (extrasResult.extras) item.extras = extrasResult.extras;
  if (halfParsed === true) item.halfAndHalf = true;

  if (externalId || urlResult.url) {
    item.externalRef = {
      provider,
      ...(row?.merchantId ? { merchantId: String(row.merchantId).trim().slice(0, 128) } : {}),
      ...(row?.externalCategoryId ? { externalCategoryId: String(row.externalCategoryId).trim().slice(0, 128) } : {}),
      ...(externalId ? { externalItemId: externalId } : {}),
      externalItemName: nome,
      ...(urlResult.url ? { externalItemUrl: urlResult.url } : {})
    };
  }

  return { ok: true, line, errors: [], warnings, item, raw: safeRaw };
}

/**
 * Analisa texto bruto de catálogo (JSON, CSV ou TSV) sem depender de OAuth.
 */
export function parseAssistedCatalogInput(rawText, { format = 'auto', defaultProvider = 'ifood', catalogType = 'products' } = {}) {
  const safeDefaultProvider = normalizeProvider(defaultProvider, 'ifood') || 'ifood';
  const text = String(rawText ?? '').replace(/^\uFEFF/, '').trim();
  if (!text) {
    return {
      format: format === 'auto' ? 'csv' : format,
      provider: safeDefaultProvider,
      merchantId: null,
      rows: [],
      validRows: [],
      invalidRows: [],
      errors: [{ line: 1, field: 'arquivo', message: 'Envie um arquivo ou cole os dados do catálogo antes de analisar.' }],
      warnings: [],
      summary: { totalCount: 0, validCount: 0, errorCount: 1, warningCount: 0 }
    };
  }

  let detectedFormat = format;
  if (detectedFormat === 'auto') {
    detectedFormat = text.startsWith('{') || text.startsWith('[') ? 'json' : 'csv';
  }

  let rawRows = [];
  let provider = safeDefaultProvider;
  let merchantId = null;
  const warnings = [];
  const headerErrors = [];

  if (detectedFormat === 'json') {
    let payload;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      return {
        format: 'json',
        provider: safeDefaultProvider,
        merchantId: null,
        rows: [],
        validRows: [],
        invalidRows: [],
        errors: [{ line: 1, field: 'arquivo', message: `Não foi possível ler o JSON: ${error.message}` }],
        warnings: [],
        summary: { totalCount: 0, validCount: 0, errorCount: 1, warningCount: 0 }
      };
    }
    const extracted = extractRawRowsFromJson(payload, safeDefaultProvider);
    provider = extracted.provider;
    merchantId = extracted.merchantId;
    rawRows = extracted.rows;
    warnings.push(...extracted.warnings);
    if (!rawRows.length) {
      headerErrors.push({ line: 1, field: 'arquivo', message: 'Nenhum item foi encontrado no JSON enviado.' });
    }
  } else {
    const forcedDelimiter = format === 'tsv' ? '\t' : null;
    const { delimiter, rows } = splitDelimitedText(text, forcedDelimiter);
    detectedFormat = delimiter === '\t' ? 'tsv' : 'csv';
    if (rows.length < 2) {
      return {
        format: detectedFormat,
        provider: safeDefaultProvider,
        merchantId: null,
        rows: [],
        validRows: [],
        invalidRows: [],
        errors: [{ line: 1, field: 'cabecalho', message: 'Informe uma linha de cabeçalho e pelo menos uma linha de item.' }],
        warnings: [],
        summary: { totalCount: 0, validCount: 0, errorCount: 1, warningCount: 0 }
      };
    }
    const headerRow = rows[0].cells.map(normalizeHeader);
    const colMap = {};
    headerRow.forEach((col, colIndex) => {
      const canonical = HEADER_ALIASES[col];
      if (canonical && colMap[canonical] === undefined) colMap[canonical] = colIndex;
    });
    const missing = ['categoria', 'nome'].filter((col) => colMap[col] === undefined);
    if (missing.length) {
      return {
        format: detectedFormat,
        provider: safeDefaultProvider,
        merchantId: null,
        rows: [],
        validRows: [],
        invalidRows: [],
        errors: [{ line: rows[0].line, field: 'cabecalho', message: `Colunas obrigatórias ausentes: ${missing.join(', ')}.` }],
        warnings: [],
        summary: { totalCount: 0, validCount: 0, errorCount: 1, warningCount: 0 }
      };
    }
    for (let i = 1; i < rows.length; i += 1) {
      const { line, cells } = rows[i];
      const cell = (key) => (colMap[key] !== undefined ? String(cells[colMap[key]] ?? '').trim() : '');
      const rawPreco = cell('preco');
      const rawPriceCents = cell('price_cents');
      let preco = rawPreco;
      if (!preco && rawPriceCents) {
        const parsedCents = parseFlexiblePriceToCents(rawPriceCents, { isCents: true });
        preco = parsedCents.cents !== null ? (parsedCents.cents / 100).toFixed(2).replace('.', ',') : rawPriceCents;
      }
      rawRows.push({
        line,
        categoria: cell('categoria'),
        nome: cell('nome'),
        descricao: cell('descricao'),
        preco,
        ativo: cell('ativo') || 'sim',
        external_id: cell('external_id'),
        plataforma: cell('plataforma') || safeDefaultProvider,
        tamanhos: cell('tamanhos'),
        adicionais: cell('adicionais'),
        meio_a_meio: cell('meio_a_meio'),
        link_item: cell('link_item')
      });
    }
  }

  if (rawRows.length > MAX_IMPORT_ROWS) {
    warnings.push({
      code: 'ROW_LIMIT_TRUNCATED',
      message: `O arquivo trouxe ${rawRows.length} itens; apenas os primeiros ${MAX_IMPORT_ROWS} foram carregados para revisão.`
    });
    rawRows = rawRows.slice(0, MAX_IMPORT_ROWS);
  }

  const results = rawRows.map((raw, idx) =>
    validateAssistedRow(raw, idx, { defaultProvider: provider, catalogType })
  );
  const validRows = results.filter((r) => r.ok).map((r) => r.item);
  const invalidRows = results.filter((r) => !r.ok).map((r) => ({
    line: r.line,
    errors: r.errors,
    data: r.raw
  }));
  const errors = [...headerErrors, ...invalidRows.flatMap((r) => r.errors)];
  for (const r of results) warnings.push(...r.warnings);

  return {
    format: detectedFormat,
    provider,
    merchantId,
    rows: results,
    validRows,
    invalidRows,
    errors,
    warnings,
    summary: {
      totalCount: rawRows.length,
      validCount: validRows.length,
      errorCount: invalidRows.length + headerErrors.length,
      warningCount: warnings.length
    }
  };
}

function canonicalOptions(value) {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) {
    return value.map((s) => ({ label: String(s.label ?? '').trim(), priceCents: s.priceCents }));
  }
  if (typeof value === 'object') {
    return {
      label: String(value.label ?? '').trim(),
      choices: Array.isArray(value.choices)
        ? value.choices.map((c) => ({ label: String(c.label ?? '').trim(), priceCents: c.priceCents }))
        : []
    };
  }
  return value;
}

function summarizeOptionList(sizes) {
  if (!Array.isArray(sizes) || !sizes.length) return 'Não configurado';
  return sizes.map((s) => `${s.label} (${formatCentsPtBr(s.priceCents)})`).join(', ');
}

function summarizeExtras(extras) {
  if (!extras || !Array.isArray(extras.choices) || !extras.choices.length) return 'Não configurado';
  return `${extras.label}: ${extras.choices.map((c) => `${c.label} (+${formatCentsPtBr(c.priceCents)})`).join(', ')}`;
}

function formatFieldDisplay(field, value) {
  if (field === 'priceCents') return formatCentsPtBr(value);
  if (field === 'active') return value === false ? 'Oculto' : 'Ativo';
  if (field === 'halfAndHalf') return value === true ? 'Sim' : 'Não';
  if (field === 'sizes') return summarizeOptionList(value);
  if (field === 'extras') return summarizeExtras(value);
  if (field === 'externalRef') {
    if (!value) return 'Sem vínculo';
    return [PROVIDER_LABELS[value.provider] || value.provider, value.externalItemId, value.externalItemUrl].filter(Boolean).join(' · ');
  }
  return String(value ?? '').trim() || 'Vazio';
}

function valuesEqual(field, left, right) {
  if (field === 'sizes' || field === 'extras') {
    return JSON.stringify(canonicalOptions(left)) === JSON.stringify(canonicalOptions(right));
  }
  if (field === 'externalRef') {
    const pick = (ref) => ref ? {
      provider: ref.provider ?? '',
      externalItemId: ref.externalItemId ?? '',
      externalItemUrl: ref.externalItemUrl ?? ''
    } : null;
    return JSON.stringify(pick(left)) === JSON.stringify(pick(right));
  }
  if (field === 'halfAndHalf') return Boolean(left) === Boolean(right);
  if (field === 'active') return (left !== false) === (right !== false);
  if (field === 'priceCents') return (left ?? 0) === (right ?? 0);
  return String(left ?? '').trim() === String(right ?? '').trim();
}

function externalMatchKey(ref) {
  const provider = normalizeProvider(ref?.provider, '');
  const id = typeof ref?.externalItemId === 'string' ? ref.externalItemId.trim() : '';
  return provider && id ? `${provider}::${id}` : '';
}

function fallbackMatchKey(categoryName, itemName) {
  const c = normalizeKey(categoryName);
  const n = normalizeKey(itemName);
  return c && n ? `${c}::${n}` : '';
}

/**
 * Gera a revisão estruturada (diff) comparando o rascunho atual com os itens válidos importados.
 * Nunca muta `currentDraft`.
 */
export function buildAssistedImportDiff(currentDraft, parsedCatalog, options = {}) {
  const syncedAt = typeof options.syncedAt === 'string' && options.syncedAt
    ? options.syncedAt
    : new Date().toISOString();
  const provider = normalizeProvider(parsedCatalog?.provider ?? options.defaultProvider, 'ifood') || 'ifood';
  const incomingList = Array.isArray(parsedCatalog)
    ? parsedCatalog
    : Array.isArray(parsedCatalog?.validRows)
      ? parsedCatalog.validRows
      : Array.isArray(parsedCatalog?.rows)
        ? parsedCatalog.rows.filter((r) => r?.ok && r?.item).map((r) => r.item)
        : [];

  const categories = Array.isArray(currentDraft?.categories) ? currentDraft.categories : [];
  const byExternalId = new Map();
  const byCategoryName = new Map();
  const existingCatNames = new Set();

  for (const cat of categories) {
    const cNorm = normalizeKey(cat?.name);
    if (cNorm) existingCatNames.add(cNorm);
    for (const item of cat?.items || []) {
      const refKey = externalMatchKey(item?.externalRef);
      if (refKey && !byExternalId.has(refKey)) byExternalId.set(refKey, { category: cat, item });
      const fbKey = fallbackMatchKey(cat?.name, item?.name);
      if (fbKey && !byCategoryName.has(fbKey)) byCategoryName.set(fbKey, { category: cat, item });
    }
  }

  const seenBatchKeys = new Set();
  const newCategoryNames = new Set();
  const warnings = [...(Array.isArray(parsedCatalog?.warnings) ? parsedCatalog.warnings : [])];
  const entries = [];

  incomingList.forEach((incoming, index) => {
    const extKey = externalMatchKey(incoming?.externalRef);
    const fbKey = fallbackMatchKey(incoming?.categoria, incoming?.nome);
    const batchKey = extKey ? `ext:${extKey}` : `fb:${fbKey}`;
    const entryKey = `imp-${index + 1}-${slugId(incoming?.externalRef?.externalItemId || incoming?.nome, 'item')}`;

    if (batchKey && seenBatchKeys.has(batchKey)) {
      warnings.push({
        line: incoming?.line ?? index + 1,
        code: 'DUPLICATE_IN_BATCH',
        message: `Item duplicado no arquivo ("${incoming?.nome}" em "${incoming?.categoria}") foi marcado como ignorado.`
      });
      entries.push({
        key: entryKey,
        status: 'skipped',
        statusLabel: DIFF_STATUS_LABELS.skipped,
        matchType: 'duplicate',
        categoryName: incoming.categoria,
        isNewCategory: false,
        existingCategoryId: null,
        existingItemId: null,
        name: incoming.nome,
        before: null,
        after: {
          name: incoming.nome,
          description: incoming.descricao,
          priceCents: incoming.priceCents,
          active: incoming.active !== false
        },
        changes: [],
        protectedFields: [],
        incoming
      });
      return;
    }
    if (batchKey) seenBatchKeys.add(batchKey);

    let match = null;
    let matchType = 'none';
    if (extKey && byExternalId.has(extKey)) {
      match = byExternalId.get(extKey);
      matchType = 'external_id';
    } else if (fbKey && byCategoryName.has(fbKey)) {
      match = byCategoryName.get(fbKey);
      matchType = 'category_name';
    }

    const incomingRef = incoming?.externalRef
      ? { ...incoming.externalRef, syncedAt }
      : undefined;

    if (!match) {
      const cNorm = normalizeKey(incoming.categoria);
      const isNewCategory = Boolean(cNorm && !existingCatNames.has(cNorm));
      if (isNewCategory) newCategoryNames.add(cNorm);
      entries.push({
        key: entryKey,
        status: 'new',
        statusLabel: DIFF_STATUS_LABELS.new,
        matchType: 'none',
        categoryName: incoming.categoria,
        isNewCategory,
        existingCategoryId: null,
        existingItemId: null,
        name: incoming.nome,
        before: null,
        after: {
          name: incoming.nome,
          description: incoming.descricao,
          priceCents: incoming.priceCents,
          active: incoming.active !== false,
          sizes: incoming.sizes,
          extras: incoming.extras,
          halfAndHalf: incoming.halfAndHalf === true,
          externalRef: incomingRef
        },
        changes: [
          { field: 'name', label: FIELD_LABELS.name, before: '—', after: incoming.nome, protected: false },
          { field: 'priceCents', label: FIELD_LABELS.priceCents, before: '—', after: formatCentsPtBr(incoming.priceCents), protected: false },
          ...(incoming.descricao ? [{ field: 'description', label: FIELD_LABELS.description, before: '—', after: incoming.descricao, protected: false }] : []),
          ...(incoming.sizes ? [{ field: 'sizes', label: FIELD_LABELS.sizes, before: '—', after: summarizeOptionList(incoming.sizes), protected: false }] : []),
          ...(incoming.extras ? [{ field: 'extras', label: FIELD_LABELS.extras, before: '—', after: summarizeExtras(incoming.extras), protected: false }] : []),
          ...(incoming.halfAndHalf ? [{ field: 'halfAndHalf', label: FIELD_LABELS.halfAndHalf, before: '—', after: 'Sim', protected: false }] : [])
        ],
        protectedFields: [],
        incoming: { ...incoming, ...(incomingRef ? { externalRef: incomingRef } : {}) }
      });
      return;
    }

    const existing = match.item;
    const protectedList = Array.isArray(existing.externalProtectedFields)
      ? existing.externalProtectedFields.filter((f) => PROTECTED_FIELD_KEYS.includes(f))
      : [];
    const protectedSet = new Set(protectedList);
    if (Array.isArray(options.protectedFields)) {
      for (const f of options.protectedFields) if (PROTECTED_FIELD_KEYS.includes(f)) protectedSet.add(f);
    }

    const candidate = {
      name: incoming.nome,
      description: incoming.descricao,
      priceCents: incoming.priceCents,
      active: incoming.active !== false,
      ...(incoming.sizes !== undefined ? { sizes: incoming.sizes } : {}),
      ...(incoming.extras !== undefined ? { extras: incoming.extras } : {}),
      ...(incoming.halfAndHalf !== undefined ? { halfAndHalf: incoming.halfAndHalf === true } : {}),
      ...(incomingRef ? { externalRef: incomingRef } : {})
    };

    const comparableFields = ['name', 'description', 'priceCents', 'active', 'sizes', 'extras', 'halfAndHalf', 'externalRef'];
    const changes = [];
    for (const field of comparableFields) {
      if (field === 'sizes' && incoming.sizes === undefined) continue;
      if (field === 'extras' && incoming.extras === undefined) continue;
      if (field === 'halfAndHalf' && incoming.halfAndHalf === undefined) continue;
      if (field === 'externalRef' && !incomingRef) continue;
      const beforeVal = existing[field];
      const afterVal = candidate[field];
      if (!valuesEqual(field, beforeVal, afterVal)) {
        changes.push({
          field,
          label: FIELD_LABELS[field] || field,
          beforeRaw: beforeVal,
          afterRaw: afterVal,
          before: formatFieldDisplay(field, beforeVal),
          after: formatFieldDisplay(field, afterVal),
          protected: protectedSet.has(field)
        });
      }
    }

    const hasConflict = changes.some((c) => c.protected);
    const status = changes.length === 0 ? 'unchanged' : hasConflict ? 'conflict' : 'updated';

    entries.push({
      key: entryKey,
      status,
      statusLabel: DIFF_STATUS_LABELS[status],
      matchType,
      categoryName: match.category?.name || incoming.categoria,
      isNewCategory: false,
      existingCategoryId: match.category?.id ?? null,
      existingItemId: existing.id ?? null,
      name: existing.name || incoming.nome,
      before: {
        name: existing.name ?? '',
        description: existing.description ?? '',
        priceCents: existing.priceCents ?? 0,
        active: existing.active !== false,
        sizes: existing.sizes,
        extras: existing.extras,
        halfAndHalf: existing.halfAndHalf === true,
        externalRef: existing.externalRef
      },
      after: candidate,
      changes,
      protectedFields: [...protectedSet],
      incoming: { ...incoming, ...(incomingRef ? { externalRef: incomingRef } : {}) }
    });
  });

  const count = (status) => entries.filter((e) => e.status === status).length;
  return {
    provider,
    entries,
    warnings,
    errors: Array.isArray(parsedCatalog?.errors) ? parsedCatalog.errors : [],
    summary: {
      newCount: count('new'),
      updatedCount: count('updated'),
      conflictCount: count('conflict'),
      unchangedCount: count('unchanged'),
      skippedCount: count('skipped'),
      newCategoriesCount: newCategoryNames.size
    }
  };
}

function resolveDecision(entry, decisions = {}) {
  if (entry.status === 'unchanged' || entry.status === 'skipped') {
    return { apply: false, confirmProtected: false };
  }
  const selectedSet = decisions?.selectedKeys instanceof Set
    ? decisions.selectedKeys
    : Array.isArray(decisions?.selectedKeys)
      ? new Set(decisions.selectedKeys)
      : null;
  const confirmSet = decisions?.confirmProtectedKeys instanceof Set
    ? decisions.confirmProtectedKeys
    : Array.isArray(decisions?.confirmProtectedKeys)
      ? new Set(decisions.confirmProtectedKeys)
      : null;

  if (selectedSet) {
    return {
      apply: selectedSet.has(entry.key),
      confirmProtected: Boolean(decisions?.confirmAllProtected || confirmSet?.has(entry.key))
    };
  }

  const perKey = decisions?.[entry.key];
  if (typeof perKey === 'boolean') {
    return {
      apply: perKey,
      confirmProtected: Boolean(decisions?.confirmAllProtected || confirmSet?.has(entry.key))
    };
  }
  if (perKey && typeof perKey === 'object') {
    return {
      apply: perKey.apply !== false,
      confirmProtected: perKey.confirmProtected === true || Boolean(decisions?.confirmAllProtected || confirmSet?.has(entry.key))
    };
  }
  if (entry.status === 'new' && decisions?.applyAllNew === true) {
    return { apply: true, confirmProtected: false };
  }
  if (entry.status === 'updated' && decisions?.applyAllUpdated === true) {
    return { apply: true, confirmProtected: false };
  }
  return { apply: false, confirmProtected: false };
}

/**
 * Resume quantas alterações serão aplicadas pelas decisões atuais do lojista.
 */
export function summarizeImportDecisions(diff, decisions = {}) {
  let selectedNew = 0;
  let selectedUpdated = 0;
  let selectedConflictsConfirmed = 0;
  let selectedConflictsPartial = 0;
  for (const entry of diff?.entries || []) {
    const decision = resolveDecision(entry, decisions);
    if (!decision.apply) continue;
    if (entry.status === 'new') selectedNew += 1;
    else if (entry.status === 'updated') selectedUpdated += 1;
    else if (entry.status === 'conflict') {
      if (decision.confirmProtected) selectedConflictsConfirmed += 1;
      else if (entry.changes.some((c) => !c.protected)) selectedConflictsPartial += 1;
    }
  }
  return {
    selectedNew,
    selectedUpdated,
    selectedConflictsConfirmed,
    selectedConflictsPartial,
    totalApplied: selectedNew + selectedUpdated + selectedConflictsConfirmed + selectedConflictsPartial
  };
}

/**
 * Devolve um novo rascunho clonado aplicando apenas os itens selecionados/confirmados.
 * Nunca altera `currentDraft` e nunca publica a vitrine.
 */
export function applyAssistedImportToDraft(currentDraft, diff, decisions = {}) {
  const next = structuredClone(currentDraft ?? {});
  if (!Array.isArray(next.categories)) next.categories = [];

  let seq = 0;
  const now = Date.now();
  const findItemRef = (entry) => {
    for (const cat of next.categories) {
      if (entry.existingCategoryId && cat.id !== entry.existingCategoryId) continue;
      for (const item of cat?.items || []) {
        if (entry.existingItemId && item.id === entry.existingItemId) return item;
      }
    }
    return null;
  };

  for (const entry of diff?.entries || []) {
    const decision = resolveDecision(entry, decisions);
    if (!decision.apply) continue;

    if (entry.status === 'new') {
      seq += 1;
      const catNorm = normalizeKey(entry.categoryName);
      let category = next.categories.find((c) => normalizeKey(c?.name) === catNorm);
      if (!category) {
        category = {
          id: `cat-${slugId(entry.categoryName, 'cat')}-${now}-${seq}`,
          name: entry.categoryName,
          items: []
        };
        next.categories.push(category);
      }
      if (!Array.isArray(category.items)) category.items = [];
      const newItem = {
        id: `item-${slugId(entry.name, 'item')}-${now}-${seq}`,
        name: entry.after.name,
        description: entry.after.description ?? '',
        priceCents: entry.after.priceCents,
        active: entry.after.active !== false
      };
      if (entry.after.sizes) newItem.sizes = structuredClone(entry.after.sizes);
      if (entry.after.extras) newItem.extras = structuredClone(entry.after.extras);
      if (entry.after.halfAndHalf === true) newItem.halfAndHalf = true;
      if (entry.after.externalRef) newItem.externalRef = structuredClone(entry.after.externalRef);
      category.items.push(newItem);
      continue;
    }

    if (entry.status === 'updated' || entry.status === 'conflict') {
      const target = findItemRef(entry);
      if (!target) continue;
      for (const change of entry.changes || []) {
        if (change.protected && !decision.confirmProtected) continue;
        if (change.field === 'externalRef') {
          target.externalRef = structuredClone(entry.after.externalRef);
        } else if (change.field === 'sizes' || change.field === 'extras') {
          target[change.field] = structuredClone(entry.after[change.field]);
        } else {
          target[change.field] = entry.after[change.field];
        }
      }
    }
  }

  return next;
}
