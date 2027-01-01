import { publicMenu } from './public-menu.mjs';
import { ORDER_RELAY_MODES } from '../web/assets/mila-relay.mjs';
import {
  QUOTA_MAX_TOTAL,
  QUOTA_MIN_TOTAL,
  QUOTA_TEXT_MAX_LENGTH,
  findProhibitedQuotaTerm
} from '../web/assets/quota-rules.mjs';
import { AUCTION_RULES, parseAuctionEndsAt } from '../web/assets/auction-rules.mjs';
import { collectPlaceErrors } from './business-hours.mjs';
import { validateLocalSeo } from '../web/assets/local-seo.mjs';
import { validateQuoteLeadConfig } from '../web/assets/quote-lead.mjs';
import { channelDraftErrors } from '../web/assets/channels.mjs';
import { DELIVERY_PLATFORMS, deliveryDraftErrors, isValidDeliveryFeeCents } from '../web/assets/delivery.mjs';
import { itemOptionTexts, normalizeItemOptions } from '../web/assets/item-options.mjs';
import { itemPageTexts, normalizeItemPageFields } from '../web/assets/item-page-fields.mjs';
import {
  ITEM_AVAILABILITY_LABEL_MAX,
  ITEM_AVAILABILITY_VALUES,
  NOTIFY_CLICK_METRIC
} from '../web/assets/item-availability.mjs';
import {
  UNRECORDED_SOURCE,
  normalizeMetricCampaign,
  normalizeMetricSource
} from '../web/assets/metrics-source.mjs';
import { SERVICES_PRODUCTS_TEMPLATE_CODE } from './servicos-produtos-template.mjs';
import { isStorefrontPaletteId } from '../web/assets/storefront-palettes.mjs';
import {
  PAYMENT_LINK_CLICK_METRIC,
  PAYMENT_LINK_LABEL_MAX,
  checkPaymentLinkUrl,
  normalizePaymentLinkLabel,
  paymentLinkHosts
} from '../web/assets/payment-link.mjs';
import paymentLinkConfig from '../content/payment-link-domains.json' with { type: 'json' };

/** Hosts aceitos no link de pagamento do negócio (#134); fonte: content/payment-link-domains.json. */
export const PAYMENT_LINK_HOSTS = paymentLinkHosts(paymentLinkConfig);

export const RESERVED_SLUGS = Object.freeze([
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
  'como-funciona',
  'possibilidades',
  'planos',
  'orcamento',
  'por-cidade',
  'privacidade',
  'termos'
]);

export const DEFAULT_TEMPLATE = 'pizzeria-v1';
export const ALLOWED_TEMPLATES = Object.freeze([
  'pizzeria-v1',
  'products-v1',
  'booking-v1',
  'quote-v1',
  SERVICES_PRODUCTS_TEMPLATE_CODE
]);

export const DEFAULT_STOREFRONT_TYPE = 'food';
export const ALLOWED_STOREFRONT_TYPES = Object.freeze([
  'food',
  'art',
  'photo',
  'health',
  'tech'
]);

export const DEFAULT_CATALOG_TYPE = 'products';
export const ALLOWED_CATALOG_TYPES = Object.freeze([
  'products',
  'booking',
  'quote'
]);

export const DEFAULT_ITEM_PRICE_MODE = 'fixed';
export const ALLOWED_ITEM_PRICE_MODES = Object.freeze([
  'fixed',
  'offer',
  'donation',
  'trade',
  'quota'
]);

export const BRAZIL_UFS = Object.freeze([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'
]);
const LOCALITY_CITY_PATTERN = /^[\p{L}][\p{L}\s.'’-]{0,58}[\p{L}.]$/u;

export function slugifyCity(city, uf) {
  const base = String(city ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const state = String(uf ?? '').trim().toLowerCase();
  return base && state ? `${base}-${state}` : '';
}

export function validateLocality(raw, errorStatus = 422) {
  if (raw === undefined || raw === null) {
    return { listed: false, city: '', uf: '' };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new PortalValidationError(errorStatus, 'INVALID_LOCALITY', 'Configuração de cidade inválida.');
  }
  const listed = raw.listed === true;
  const city = typeof raw.city === 'string' ? raw.city.trim().replace(/\s+/g, ' ') : '';
  const uf = typeof raw.uf === 'string' ? raw.uf.trim().toUpperCase() : '';
  if (city && !LOCALITY_CITY_PATTERN.test(city)) {
    throw new PortalValidationError(
      errorStatus,
      'INVALID_LOCALITY_CITY',
      'Informe o nome da cidade com 2 a 60 letras (sem números ou símbolos).'
    );
  }
  if (uf && !BRAZIL_UFS.includes(uf)) {
    throw new PortalValidationError(errorStatus, 'INVALID_LOCALITY_UF', 'Escolha um estado (UF) válido.');
  }
  if (listed && (!city || !uf)) {
    throw new PortalValidationError(
      errorStatus,
      'INCOMPLETE_LOCALITY',
      'Para aparecer na página da cidade, informe a cidade e o estado (UF).'
    );
  }
  return { listed, city, uf };
}

export function projectPublicLocality(raw) {
  let locality;
  try {
    locality = validateLocality(raw);
  } catch {
    return undefined;
  }
  if (!locality.listed) return undefined;
  return { city: locality.city, uf: locality.uf, citySlug: slugifyCity(locality.city, locality.uf) };
}

export const ALLOWED_PROFILE_INTERESTS = Object.freeze([
  'cardapio-digital',
  'agendamento',
  'orcamento-whatsapp',
  'dominio-proprio',
  'identidade-visual',
  'fotografia-conteudo',
  'automacao-atendimento',
  'design-sob-medida'
]);

export const ALLOWED_CUSTOMIZATION_STATUSES = Object.freeze([
  'novo',
  'em_analise',
  'respondido',
  'encerrado'
]);

export const ALLOWED_WHATSAPP_VARIABLES = Object.freeze([
  '{itens}',
  '{total}',
  '{data}',
  '{horario}',
  '{endereco}',
  '{nome}',
  '{pagamento}'
]);

export const CATALOG_IMAGES_BUCKET = 'catalog-images';
export const MAX_CATALOG_IMAGE_BYTES = 262144;

export const INTEGRATION_CHECKOUT_METRIC_EVENTS = Object.freeze([
  'integration_checkout_click',
  'integration_checkout_ifood',
  'integration_checkout_food99'
]);
export const ALLOWED_EXTERNAL_REF_PROVIDERS = Object.freeze(['ifood', 'food99']);
export const ALLOWED_EXTERNAL_PROTECTED_FIELDS = Object.freeze([
  'name',
  'description',
  'priceCents',
  'imageUrl',
  'sizes',
  'extras',
  'halfAndHalf'
]);
const ALLOWED_EXTERNAL_REF_KEYS = Object.freeze([
  'provider',
  'merchantId',
  'externalCategoryId',
  'externalItemId',
  'externalItemName',
  'externalItemUrl',
  'syncedAt'
]);
const EXTERNAL_ITEM_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const EXTERNAL_SAFE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const INTEGRATION_METRIC_FORBIDDEN_KEYS = Object.freeze([
  'items',
  'email',
  'phone',
  'whatsapp',
  'name',
  'customerName',
  'address',
  'cpf',
  'cnpj',
  'document',
  'token'
]);

// Única lista de métricas no código; o banco espelha em private.site_metric_names()
// e private.site_item_metric_names() (migrações 20261116000200_metrics_source.sql,
// 20261116001200_metric_notify_click.sql, 20261116001700_metric_payment_link_click.sql
// e 20270101001000_site_integrations.sql).
// Um novo nome entra aqui e numa migração que recria essas duas funções.
export const ALLOWED_METRIC_EVENT_TYPES = Object.freeze([
  'visit',
  'item_view',
  'item_select',
  'whatsapp_order',
  'route_click',
  'qr_visit',
  NOTIFY_CLICK_METRIC,
  PAYMENT_LINK_CLICK_METRIC,
  ...INTEGRATION_CHECKOUT_METRIC_EVENTS
]);
// Métricas por item exigem itemId e não carregam origem.
export const ITEM_METRIC_EVENT_TYPES = Object.freeze(['item_view', 'item_select']);
export const ALLOWED_INSIGHTS_PERIODS = Object.freeze(['7d', '30d', '90d']);
export const MAX_EVENTS_BATCH_SIZE = 25;
export const MAX_EVENTS_BATCH_BYTES = 16384;
export const METRICS_RETENTION_MONTHS = 13;
export const ITEM_LIKE_LIMITS = Object.freeze({ perItemPerHour: 30, perSitePerHour: 150 });
export const MAX_LIKE_REQUEST_BYTES = 1024;
export const MAX_RANKED_LIKED_ITEMS = 10;

const BOT_USER_AGENT_PATTERN =
  /bot|crawler|spider|headless|slurp|facebookexternalhit|whatsapp|preview|curl|wget|python/i;
const ISO_DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_WHATSAPP = '5511999999999';
export const MAX_ACTIVE_ITEMS = 20;
export const FREE_PLAN_ACTIVE_ITEMS_LIMIT = MAX_ACTIVE_ITEMS;
export const ACTIVE_ITEMS_LIMIT = MAX_ACTIVE_ITEMS;
export const MAX_TOTAL_ITEMS = 100;
export const TOTAL_ITEMS_LIMIT = MAX_TOTAL_ITEMS;
export const MAX_DRAFT_BYTES = 262144;
export const DRAFT_MAX_BYTES = MAX_DRAFT_BYTES;

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WHATSAPP_PATTERN = /^[1-9]\d{7,14}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DANGEROUS_SCHEME_OR_TAG_PATTERN =
  /\b(?:javascript|vbscript)\s*:|(?:^|[\s"'=(])data\s*:(?!\s+[\{\p{L}\p{N}])/iu;
const DANGEROUS_TAG_OR_HANDLER_PATTERN =
  /\bhttp:\/\/|\bhttps?:\/\/[^/\s:@]+:[^/\s@]*@|<\s*\/?\s*(?:script|iframe|object|embed|svg|img|style|link|meta)\b|\b(?:onabort|onafterprint|onanimationend|onanimationiteration|onanimationstart|onauxclick|onbeforeinput|onbeforeprint|onbeforeunload|onblur|oncancel|oncanplay|oncanplaythrough|onchange|onclick|onclose|oncontextmenu|oncopy|oncuechange|oncut|ondblclick|ondrag|ondragend|ondragenter|ondragleave|ondragover|ondragstart|ondrop|ondurationchange|onemptied|onended|onerror|onfocus|onfocusin|onfocusout|onformdata|onfullscreenchange|onfullscreenerror|ongotpointercapture|onhashchange|oninput|oninvalid|onkeydown|onkeypress|onkeyup|onlanguagechange|onload|onloadeddata|onloadedmetadata|onloadstart|onlostpointercapture|onmessage|onmessageerror|onmousedown|onmouseenter|onmouseleave|onmousemove|onmouseout|onmouseover|onmouseup|onoffline|ononline|onpagehide|onpageshow|onpaste|onpause|onplay|onplaying|onpointercancel|onpointerdown|onpointerenter|onpointerleave|onpointermove|onpointerout|onpointerover|onpointerrawupdate|onpointerup|onpopstate|onprogress|onratechange|onrejectionhandled|onreset|onresize|onscroll|onscrollend|onsecuritypolicyviolation|onseeked|onseeking|onselect|onselectionchange|onselectstart|onslotchange|onstalled|onstorage|onsubmit|onsuspend|ontimeupdate|ontoggle|ontouchcancel|ontouchend|ontouchmove|ontouchstart|ontransitioncancel|ontransitionend|ontransitionrun|ontransitionstart|onunhandledrejection|onunload|onvolumechange|onwaiting|onwheel)\s*=/i;
const OPTIONAL_URL_FIELDS = Object.freeze(['url', 'imageUrl', 'logoUrl', 'website', 'href']);
const ALLOWED_COMPONENT_KEYS = Object.freeze([
  'name',
  'description',
  'photo',
  'price',
  'minQuantity',
  'quantitySelector',
  'durationMinutes'
]);
const ALLOWED_ORDER_FIELD_KEYS = Object.freeze([
  'date',
  'timeSlots',
  'deliveryOrPickup',
  'customerName',
  'notes',
  'deliveryFeeCents',
  'payment',
  'addressMap'
]);
const ALLOWED_MESSAGE_KEYS = Object.freeze([
  'heroTitle',
  'welcomeText',
  'ctaLabel',
  'whatsappTemplate'
]);

const utf8Encoder = new TextEncoder();

/** Campos opcionais da página do item no rascunho; devolve os campos normalizados. */
function validateItemPageFields(item) {
  const { fields, error } = normalizeItemPageFields(item);
  if (error) throw new PortalValidationError(422, error.code, error.message);
  for (const value of itemPageTexts(fields)) assertNoDangerousTextPayload(value, 422, 'INVALID_ITEM');
  for (const url of fields.gallery ?? []) validateSafePublicHttpsUrl(url, 422);
  return fields;
}

export function validateSafePublicHttpsUrl(rawUrl, errorStatus = 422) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 2048) {
    throw new PortalValidationError(
      errorStatus,
      'INVALID_URL',
      'Use uma URL HTTPS pública válida sem credenciais embutidas.'
    );
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new PortalValidationError(
      errorStatus,
      'INVALID_URL',
      'Use uma URL HTTPS pública válida sem credenciais embutidas.'
    );
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new PortalValidationError(
      errorStatus,
      'INVALID_URL',
      'Use uma URL HTTPS pública válida sem credenciais embutidas.'
    );
  }
  return parsed.href;
}

export function assertNoDangerousTextPayload(value, errorStatus = 422, errorCode = 'INVALID_PAYLOAD') {
  if (
    typeof value === 'string' &&
    (DANGEROUS_SCHEME_OR_TAG_PATTERN.test(value) || DANGEROUS_TAG_OR_HANDLER_PATTERN.test(value))
  ) {
    throw new PortalValidationError(
      errorStatus,
      errorCode,
      'Conteúdo rejeitado por conter protocolo inseguro, credenciais em URL ou marcação executável.'
    );
  }
}

function validateOptionalUrlFields(target, errorStatus = 422) {
  if (!target || typeof target !== 'object') return;
  for (const field of OPTIONAL_URL_FIELDS) {
    if (target[field] !== undefined && target[field] !== null) {
      if (field === 'imageUrl' && target[field] === '') {
        continue;
      }
      validateSafePublicHttpsUrl(target[field], errorStatus);
    }
  }
}

export class PortalValidationError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'PortalValidationError';
    this.status = status;
    this.statusCode = status;
    this.code = code;
    Object.assign(this, extra);
  }

  toJSON() {
    const error = {
      code: this.code,
      message: this.message
    };
    if (typeof this.currentRevision === 'number') {
      error.currentRevision = this.currentRevision;
    }
    if (Array.isArray(this.missingFields)) {
      error.missingFields = this.missingFields;
    }
    if (typeof this.field === 'string') {
      error.field = this.field;
    }
    if (Array.isArray(this.fieldErrors)) {
      error.fieldErrors = this.fieldErrors;
    }
    return { error };
  }
}

export function isValidSlug(slug) {
  return (
    typeof slug === 'string' &&
    slug.length >= 3 &&
    slug.length <= 40 &&
    SLUG_PATTERN.test(slug) &&
    !RESERVED_SLUGS.includes(slug)
  );
}

export function validateSlug(slug) {
  if (!isValidSlug(slug)) {
    throw new PortalValidationError(
      400,
      'INVALID_SLUG',
      'Identificador (slug) inválido. Use entre 3 e 40 caracteres minúsculos (a-z, 0-9 e hifens), sem nomes reservados.'
    );
  }
  return slug;
}

export function validateSiteName(name, errorStatus = 400) {
  if (typeof name !== 'string') {
    throw new PortalValidationError(errorStatus, 'INVALID_NAME', 'Informe um nome válido para a vitrine.');
  }
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 160) {
    throw new PortalValidationError(
      errorStatus,
      'INVALID_NAME',
      'O nome da vitrine deve ter entre 1 e 160 caracteres.'
    );
  }
  assertNoDangerousTextPayload(trimmed, errorStatus, 'INVALID_NAME');
  return trimmed;
}

export function validateTemplate(template = DEFAULT_TEMPLATE, errorStatus = 400) {
  const resolved = template === undefined ? DEFAULT_TEMPLATE : template;
  if (typeof resolved !== 'string' || !ALLOWED_TEMPLATES.includes(resolved)) {
    throw new PortalValidationError(
      errorStatus,
      'INVALID_TEMPLATE',
      `Modelo de vitrine inválido. Modelos suportados: ${ALLOWED_TEMPLATES.join(', ')}.`
    );
  }
  return resolved;
}

export function validateStorefrontType(storefrontType = DEFAULT_STOREFRONT_TYPE, errorStatus = 400) {
  const resolved = storefrontType === undefined ? DEFAULT_STOREFRONT_TYPE : storefrontType;
  if (typeof resolved !== 'string' || !ALLOWED_STOREFRONT_TYPES.includes(resolved)) {
    throw new PortalValidationError(
      errorStatus,
      'INVALID_STOREFRONT_TYPE',
      `Tipo de vitrine inválido. Áreas suportadas: ${ALLOWED_STOREFRONT_TYPES.join(', ')}.`
    );
  }
  return resolved;
}

export function validateCatalogType(catalogType = DEFAULT_CATALOG_TYPE, errorStatus = 422) {
  const resolved = catalogType === undefined ? DEFAULT_CATALOG_TYPE : catalogType;
  if (typeof resolved !== 'string' || !ALLOWED_CATALOG_TYPES.includes(resolved)) {
    throw new PortalValidationError(
      errorStatus,
      'INVALID_CATALOG_TYPE',
      `Tipo de catálogo inválido. Tipos suportados: ${ALLOWED_CATALOG_TYPES.join(', ')}.`
    );
  }
  return resolved;
}

export function resolveCatalogTypeForTemplate(template = DEFAULT_TEMPLATE, catalogType = undefined) {
  if (catalogType !== undefined) {
    return validateCatalogType(catalogType, 400);
  }
  if (template === 'booking-v1') return 'booking';
  if (template === 'quote-v1') return 'quote';
  return 'products';
}

export function resolveTemplateForCatalogType(catalogType, template = undefined) {
  if (template !== undefined) {
    return validateTemplate(template, 400);
  }
  if (catalogType === 'booking') return 'booking-v1';
  if (catalogType === 'quote') return 'quote-v1';
  if (catalogType === 'products') return 'products-v1';
  return DEFAULT_TEMPLATE;
}

export function getDefaultComponents(catalogType = DEFAULT_CATALOG_TYPE, template = DEFAULT_TEMPLATE) {
  const resolvedCatalog = ALLOWED_CATALOG_TYPES.includes(catalogType)
    ? catalogType
    : resolveCatalogTypeForTemplate(template);

  if (resolvedCatalog === 'booking') {
    return {
      name: true,
      description: true,
      photo: true,
      price: true,
      minQuantity: false,
      quantitySelector: false,
      durationMinutes: true
    };
  }

  if (resolvedCatalog === 'quote') {
    return {
      name: true,
      description: true,
      photo: true,
      price: false,
      minQuantity: false,
      quantitySelector: true,
      durationMinutes: false
    };
  }

  return {
    name: true,
    description: true,
    photo: template === 'pizzeria-v1' ? false : true,
    price: true,
    minQuantity: false,
    quantitySelector: true,
    durationMinutes: false
  };
}

export function getDefaultOrderFields(catalogType = DEFAULT_CATALOG_TYPE) {
  if (catalogType === 'booking') {
    return {
      date: true,
      timeSlots: ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00', '17:00'],
      deliveryOrPickup: false,
      customerName: true,
      notes: true
    };
  }

  if (catalogType === 'quote') {
    return {
      date: false,
      timeSlots: [],
      deliveryOrPickup: false,
      customerName: true,
      notes: true
    };
  }

  return {
    date: false,
    timeSlots: [],
    deliveryOrPickup: true,
    customerName: true,
    notes: true
  };
}

export function getDefaultMessages(
  catalogType = DEFAULT_CATALOG_TYPE,
  businessName = 'Vitrine',
  template = DEFAULT_TEMPLATE
) {
  const safeName = typeof businessName === 'string' && businessName.trim() ? businessName.trim() : 'Vitrine';

  if (catalogType === 'booking') {
    return {
      heroTitle: safeName,
      welcomeText:
        'Escolha o serviço desejado, selecione a data e o horário de preferência e confirme pelo WhatsApp.',
      ctaLabel: 'Confirmar agendamento no WhatsApp',
      whatsappTemplate:
        'Olá! Meu nome é {nome}. Gostaria de agendar:\n{itens}\nData: {data} às {horario}\nTotal estimado: {total}'
    };
  }

  if (catalogType === 'quote') {
    return {
      heroTitle: safeName,
      welcomeText:
        'Selecione os itens de seu interesse e envie sua solicitação de orçamento pelo WhatsApp.',
      ctaLabel: 'Solicitar orçamento no WhatsApp',
      whatsappTemplate:
        'Olá! Meu nome é {nome}. Tenho interesse em solicitar orçamento para:\n{itens}'
    };
  }

  if (template === SERVICES_PRODUCTS_TEMPLATE_CODE) {
    return {
      heroTitle: safeName,
      welcomeText:
        'Escolha os serviços e produtos que interessam, revise e envie pelo WhatsApp.',
      ctaLabel: 'Enviar pelo WhatsApp',
      whatsappTemplate:
        'Olá! Meu nome é {nome}. Tenho interesse em:\n{itens}\nTotal estimado: {total}'
    };
  }

  if (template === 'pizzeria-v1') {
    return {
      heroTitle: safeName,
      welcomeText:
        'Escolha seus itens abaixo, revise os dados do pedido e envie pelo WhatsApp.',
      ctaLabel: 'Enviar pedido no WhatsApp',
      whatsappTemplate:
        'Olá! Tenho interesse nestes produtos:\n{itens}\nTotal estimado: {total}'
    };
  }

  return {
    heroTitle: safeName,
    welcomeText:
      'Escolha seus itens abaixo, revise os dados do pedido e envie pelo WhatsApp.',
    ctaLabel: 'Enviar pedido no WhatsApp',
    whatsappTemplate:
      'Olá! Meu nome é {nome}. Gostaria de pedir:\n{itens}\nTotal: {total}\nEntrega/Retirada: {endereco}'
  };
}

export function validateComponentsConfig(components, catalogType = DEFAULT_CATALOG_TYPE, template = DEFAULT_TEMPLATE) {
  if (!components || typeof components !== 'object' || Array.isArray(components)) {
    throw new PortalValidationError(
      422,
      'INVALID_COMPONENTS',
      'A configuração de componentes do item deve ser um objeto JSON válido.'
    );
  }
  for (const key of Object.keys(components)) {
    if (!ALLOWED_COMPONENT_KEYS.includes(key)) {
      throw new PortalValidationError(
        422,
        'INVALID_COMPONENTS',
        `Componente de item desconhecido: ${key}.`
      );
    }
    if (typeof components[key] !== 'boolean') {
      throw new PortalValidationError(
        422,
        'INVALID_COMPONENTS',
        `O componente ${key} deve ser booleano (true ou false).`
      );
    }
  }
  if (components.name === false) {
    throw new PortalValidationError(
      422,
      'INVALID_COMPONENTS',
      'O componente name (nome do item) é obrigatório e não pode ser desativado.'
    );
  }
  return {
    ...getDefaultComponents(catalogType, template),
    ...components
  };
}

export function validateOrderFieldsConfig(orderFields, catalogType = DEFAULT_CATALOG_TYPE) {
  if (!orderFields || typeof orderFields !== 'object' || Array.isArray(orderFields)) {
    throw new PortalValidationError(
      422,
      'INVALID_ORDER_FIELDS',
      'A configuração de campos do pedido deve ser um objeto JSON válido.'
    );
  }
  for (const key of Object.keys(orderFields)) {
    if (!ALLOWED_ORDER_FIELD_KEYS.includes(key)) {
      throw new PortalValidationError(
        422,
        'INVALID_ORDER_FIELDS',
        `Campo de pedido desconhecido: ${key}.`
      );
    }
    if (key === 'timeSlots') {
      if (!Array.isArray(orderFields.timeSlots) || orderFields.timeSlots.length > 48) {
        throw new PortalValidationError(
          422,
          'INVALID_ORDER_FIELDS',
          'A lista de horários (timeSlots) deve ser um array com até 48 horários.'
        );
      }
      for (const slot of orderFields.timeSlots) {
        if (typeof slot !== 'string' || !slot.trim() || slot.trim().length > 40) {
          throw new PortalValidationError(
            422,
            'INVALID_ORDER_FIELDS',
            'Cada horário em timeSlots deve ter entre 1 e 40 caracteres.'
          );
        }
        assertNoDangerousTextPayload(slot, 422, 'INVALID_ORDER_FIELDS');
      }
    } else if (key === 'deliveryFeeCents') {
      if (!isValidDeliveryFeeCents(orderFields.deliveryFeeCents)) {
        throw new PortalValidationError(
          422,
          'INVALID_ORDER_FIELDS',
          'A taxa de entrega deve ficar entre R$ 0,00 e R$ 500,00.'
        );
      }
    } else if (typeof orderFields[key] !== 'boolean') {
      throw new PortalValidationError(
        422,
        'INVALID_ORDER_FIELDS',
        `O campo de pedido ${key} deve ser booleano (true ou false).`
      );
    }
  }
  const defaults = getDefaultOrderFields(catalogType);
  return {
    ...defaults,
    ...orderFields,
    timeSlots: Array.isArray(orderFields.timeSlots)
      ? orderFields.timeSlots.map((s) => s.trim())
      : defaults.timeSlots
  };
}

export function validateMessagesConfig(
  messages,
  catalogType = DEFAULT_CATALOG_TYPE,
  businessName = 'Vitrine',
  template = DEFAULT_TEMPLATE
) {
  if (!messages || typeof messages !== 'object' || Array.isArray(messages)) {
    throw new PortalValidationError(
      422,
      'INVALID_MESSAGES',
      'A configuração de textos e mensagens deve ser um objeto JSON válido.'
    );
  }
  for (const key of Object.keys(messages)) {
    if (!ALLOWED_MESSAGE_KEYS.includes(key)) {
      throw new PortalValidationError(
        422,
        'INVALID_MESSAGES',
        `Campo de mensagem desconhecido: ${key}.`
      );
    }
    const val = messages[key];
    if (typeof val !== 'string') {
      throw new PortalValidationError(
        422,
        'INVALID_MESSAGES',
        `O campo ${key} deve ser um texto válido.`
      );
    }
    assertNoDangerousTextPayload(val, 422, 'INVALID_MESSAGES');
  }

  if (messages.heroTitle !== undefined && messages.heroTitle.trim().length > 160) {
    throw new PortalValidationError(
      422,
      'INVALID_MESSAGES',
      'O título (heroTitle) deve ter no máximo 160 caracteres.'
    );
  }
  if (messages.welcomeText !== undefined && messages.welcomeText.trim().length > 500) {
    throw new PortalValidationError(
      422,
      'INVALID_MESSAGES',
      'O texto de boas-vindas (welcomeText) deve ter no máximo 500 caracteres.'
    );
  }
  if (messages.ctaLabel !== undefined && messages.ctaLabel.trim().length > 80) {
    throw new PortalValidationError(
      422,
      'INVALID_MESSAGES',
      'O texto do botão (ctaLabel) deve ter no máximo 80 caracteres.'
    );
  }
  if (messages.whatsappTemplate !== undefined) {
    const tpl = messages.whatsappTemplate.trim();
    if (!tpl || tpl.length > 1000) {
      throw new PortalValidationError(
        422,
        'INVALID_MESSAGES',
        'O modelo de mensagem do WhatsApp (whatsappTemplate) deve ter entre 1 e 1000 caracteres.'
      );
    }
    const placeholders = tpl.match(/\{[^{}]+\}/g) ?? [];
    for (const token of placeholders) {
      if (!ALLOWED_WHATSAPP_VARIABLES.includes(token)) {
        throw new PortalValidationError(
          422,
          'INVALID_MESSAGES',
          `Variável não suportada na mensagem do WhatsApp: ${token}. Variáveis permitidas: ${ALLOWED_WHATSAPP_VARIABLES.join(', ')}.`
        );
      }
    }
  }

  const defaults = getDefaultMessages(catalogType, businessName, template);
  return {
    heroTitle:
      typeof messages.heroTitle === 'string' && messages.heroTitle.trim()
        ? messages.heroTitle.trim()
        : defaults.heroTitle,
    welcomeText:
      typeof messages.welcomeText === 'string' && messages.welcomeText.trim()
        ? messages.welcomeText.trim()
        : defaults.welcomeText,
    ctaLabel:
      typeof messages.ctaLabel === 'string' && messages.ctaLabel.trim()
        ? messages.ctaLabel.trim()
        : defaults.ctaLabel,
    whatsappTemplate:
      typeof messages.whatsappTemplate === 'string' && messages.whatsappTemplate.trim()
        ? messages.whatsappTemplate.trim()
        : defaults.whatsappTemplate
  };
}

export function migrateLegacyDraftContent(content, site = {}) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    return content;
  }

  const cloned = structuredClone(content);
  const resolvedTemplate =
    typeof cloned.template === 'string' && ALLOWED_TEMPLATES.includes(cloned.template)
      ? cloned.template
      : typeof site?.template === 'string' && ALLOWED_TEMPLATES.includes(site.template)
        ? site.template
        : DEFAULT_TEMPLATE;

  const rawStorefrontType =
    cloned.storefrontType ?? site?.storefrontType ?? site?.storefront_type ?? DEFAULT_STOREFRONT_TYPE;
  const resolvedStorefrontType = ALLOWED_STOREFRONT_TYPES.includes(rawStorefrontType)
    ? rawStorefrontType
    : DEFAULT_STOREFRONT_TYPE;

  const rawCatalogType = cloned.catalogType;
  const resolvedCatalogType = ALLOWED_CATALOG_TYPES.includes(rawCatalogType)
    ? rawCatalogType
    : resolveCatalogTypeForTemplate(resolvedTemplate);

  const resolvedBusinessName =
    (typeof cloned.businessName === 'string' && cloned.businessName.trim()) ||
    (typeof cloned.name === 'string' && cloned.name.trim()) ||
    (typeof site?.name === 'string' && site.name.trim()) ||
    'Vitrine';

  const defaultComponents = getDefaultComponents(resolvedCatalogType, resolvedTemplate);
  const components =
    cloned.components && typeof cloned.components === 'object' && !Array.isArray(cloned.components)
      ? { ...defaultComponents, ...cloned.components }
      : defaultComponents;

  const defaultOrderFields = getDefaultOrderFields(resolvedCatalogType);
  const orderFields =
    cloned.orderFields && typeof cloned.orderFields === 'object' && !Array.isArray(cloned.orderFields)
      ? {
          ...defaultOrderFields,
          ...cloned.orderFields,
          timeSlots: Array.isArray(cloned.orderFields.timeSlots)
            ? [...cloned.orderFields.timeSlots]
            : defaultOrderFields.timeSlots
        }
      : defaultOrderFields;

  const defaultMessages = getDefaultMessages(resolvedCatalogType, resolvedBusinessName, resolvedTemplate);
  const messages =
    cloned.messages && typeof cloned.messages === 'object' && !Array.isArray(cloned.messages)
      ? { ...defaultMessages, ...cloned.messages }
      : defaultMessages;

  return {
    schemaVersion: cloned.schemaVersion ?? 1,
    ...cloned,
    template: resolvedTemplate,
    storefrontType: resolvedStorefrontType,
    catalogType: resolvedCatalogType,
    ...(cloned.slug ?? site?.slug ? { slug: cloned.slug ?? site.slug } : {}),
    ...(cloned.businessName ?? cloned.name ?? site?.name
      ? { businessName: resolvedBusinessName }
      : {}),
    components,
    orderFields,
    messages
  };
}

export function isValidWhatsapp(whatsapp) {
  return typeof whatsapp === 'string' && WHATSAPP_PATTERN.test(whatsapp.trim());
}

export function validateWhatsapp(whatsapp) {
  if (typeof whatsapp !== 'string') {
    throw new PortalValidationError(
      422,
      'INVALID_WHATSAPP',
      'Informe um número de WhatsApp internacional válido contendo apenas dígitos (DDI + DDD + número).'
    );
  }
  const trimmed = whatsapp.trim();
  if (!WHATSAPP_PATTERN.test(trimmed)) {
    throw new PortalValidationError(
      422,
      'INVALID_WHATSAPP',
      'Informe um número de WhatsApp internacional válido contendo apenas dígitos (DDI + DDD + número).'
    );
  }
  return trimmed;
}

export function isValidPriceCents(priceCents) {
  return Number.isSafeInteger(priceCents) && priceCents > 0;
}

export function validateQuotaFields(item) {
  if (
    !Number.isSafeInteger(item?.quotaTotal) ||
    item.quotaTotal < QUOTA_MIN_TOTAL ||
    item.quotaTotal > QUOTA_MAX_TOTAL
  ) {
    throw new PortalValidationError(
      422,
      'INVALID_QUOTA_TOTAL',
      `O total de cotas deve ser um número inteiro entre ${QUOTA_MIN_TOTAL} e ${QUOTA_MAX_TOTAL}.`
    );
  }
  if (item.quotaFilled !== undefined && item.quotaFilled !== null) {
    if (
      !Number.isSafeInteger(item.quotaFilled) ||
      item.quotaFilled < 0 ||
      item.quotaFilled > item.quotaTotal
    ) {
      throw new PortalValidationError(
        422,
        'INVALID_QUOTA_FILLED',
        'As cotas confirmadas devem ser um número inteiro entre 0 e o total de cotas.'
      );
    }
  }
  if (item.quotaReward !== undefined && item.quotaReward !== null) {
    if (typeof item.quotaReward !== 'string' || item.quotaReward.trim().length > QUOTA_TEXT_MAX_LENGTH) {
      throw new PortalValidationError(
        422,
        'INVALID_QUOTA_REWARD',
        `O campo "O que cada cota garante" deve ter no máximo ${QUOTA_TEXT_MAX_LENGTH} caracteres.`
      );
    }
    assertNoDangerousTextPayload(item.quotaReward, 422, 'INVALID_ITEM');
  }
}

export function validatePriceCents(priceCents, { allowZero = false } = {}) {
  if (allowZero && (priceCents === 0 || priceCents === null || priceCents === undefined)) {
    return 0;
  }
  if (!isValidPriceCents(priceCents)) {
    throw new PortalValidationError(
      422,
      'INVALID_PRICE_CENTS',
      'O preço em centavos (priceCents) deve ser um número inteiro positivo seguro.'
    );
  }
  return priceCents;
}

export function parseCurrencyToCents(value) {
  if (typeof value === 'number') {
    return validatePriceCents(value);
  }
  if (typeof value !== 'string') {
    throw new PortalValidationError(
      422,
      'INVALID_PRICE_CENTS',
      'Formato monetário inválido para conversão em centavos.'
    );
  }
  const cleaned = value.replace(/R\$/gi, '').trim();
  if (!cleaned || /^-/.test(cleaned)) {
    throw new PortalValidationError(
      422,
      'INVALID_PRICE_CENTS',
      'O valor monetário deve ser positivo.'
    );
  }
  const match = cleaned.match(/^(\d{1,3}(?:\.\d{3})*|\d+)(?:[,.](\d{1,2}))?$/);
  if (!match) {
    throw new PortalValidationError(
      422,
      'INVALID_PRICE_CENTS',
      'Formato monetário inválido. Use reais e centavos (ex.: 45,90).'
    );
  }
  const reais = Number(match[1].replace(/\./g, ''));
  const centavos = match[2] ? Number(match[2].padEnd(2, '0')) : 0;
  return validatePriceCents(reais * 100 + centavos);
}

export const parsePriceCents = parseCurrencyToCents;

export function formatCentsToBRL(priceCents) {
  const valid = validatePriceCents(priceCents);
  const reais = Math.floor(valid / 100);
  const centavos = String(valid % 100).padStart(2, '0');
  return `R$ ${reais.toLocaleString('pt-BR')},${centavos}`;
}

export const formatPriceCents = formatCentsToBRL;

export function validateRevision(revision) {
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new PortalValidationError(
      400,
      'INVALID_REVISION',
      'A revisão do rascunho deve ser um número inteiro positivo maior ou igual a 1.'
    );
  }
  return revision;
}

export const REQUIRED_PROFILE_FIELDS = Object.freeze([
  'displayName',
  'businessName',
  'city',
  'whatsapp'
]);

export function getMissingRequiredProfileFields(profile = {}) {
  if (!profile || typeof profile !== 'object') {
    return [...REQUIRED_PROFILE_FIELDS];
  }
  const missing = [];
  const displayName =
    typeof profile.displayName === 'string'
      ? profile.displayName.trim()
      : typeof profile.display_name === 'string'
        ? profile.display_name.trim()
        : '';
  const businessName =
    typeof profile.businessName === 'string'
      ? profile.businessName.trim()
      : typeof profile.business_name === 'string'
        ? profile.business_name.trim()
        : '';
  const city = typeof profile.city === 'string' ? profile.city.trim() : '';
  const whatsapp = typeof profile.whatsapp === 'string' ? profile.whatsapp.trim() : '';

  if (!displayName) missing.push('displayName');
  if (!businessName) missing.push('businessName');
  if (!city) missing.push('city');
  if (!isValidWhatsapp(whatsapp)) missing.push('whatsapp');
  return missing;
}

export function isProfileComplete(profile = {}) {
  return getMissingRequiredProfileFields(profile).length === 0;
}

export function assertProfileComplete(profile = {}) {
  const missingFields = getMissingRequiredProfileFields(profile);
  if (missingFields.length > 0) {
    throw new PortalValidationError(
      409,
      'PROFILE_INCOMPLETE',
      'Complete seu perfil (nome, nome do negócio, cidade e WhatsApp) antes de criar uma vitrine.',
      { missingFields }
    );
  }
  return true;
}

export function computeProfileCompleteness(profile = {}) {
  const missingFields = [];
  if (typeof profile.displayName !== 'string' || !profile.displayName.trim()) {
    missingFields.push('displayName');
  }
  if (typeof profile.businessName !== 'string' || !profile.businessName.trim()) {
    missingFields.push('businessName');
  }
  if (typeof profile.city !== 'string' || !profile.city.trim()) {
    missingFields.push('city');
  }
  if (typeof profile.whatsapp !== 'string' || !profile.whatsapp.trim()) {
    missingFields.push('whatsapp');
  }
  if (!Array.isArray(profile.interests) || profile.interests.length === 0) {
    missingFields.push('interests');
  }
  const completedCount = 5 - missingFields.length;
  return {
    percent: Math.round((completedCount / 5) * 100),
    missingFields
  };
}

export function normalizeProfileInterestEntry(entry) {
  if (typeof entry !== 'string') {
    throw new PortalValidationError(
      422,
      'INVALID_INTERESTS',
      `Interesse inválido: ${String(entry)}.`
    );
  }
  const trimmed = entry.trim();
  if (ALLOWED_PROFILE_INTERESTS.includes(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('outro:')) {
    const rawCustom = trimmed.slice('outro:'.length);
    assertNoDangerousTextPayload(rawCustom, 422, 'INVALID_INTERESTS');
    const cleaned = rawCustom
      .replace(/[\u0000-\u001F\u007F]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (/[<>]/.test(cleaned) || cleaned.length < 2 || cleaned.length > 40) {
      throw new PortalValidationError(
        422,
        'INVALID_INTERESTS',
        'A área de interesse personalizada deve ter entre 2 e 40 caracteres e não conter HTML.'
      );
    }
    assertNoDangerousTextPayload(cleaned, 422, 'INVALID_INTERESTS');
    return `outro:${cleaned}`;
  }
  throw new PortalValidationError(
    422,
    'INVALID_INTERESTS',
    `Interesse inválido: ${String(entry)}.`
  );
}

export function formatProfileRecord(userId, raw = {}, interests = []) {
  const displayName = typeof raw.displayName === 'string'
    ? raw.displayName.trim()
    : typeof raw.display_name === 'string'
      ? raw.display_name.trim()
      : '';
  const businessName = typeof raw.businessName === 'string'
    ? raw.businessName.trim()
    : typeof raw.business_name === 'string'
      ? raw.business_name.trim()
      : '';
  const city = typeof raw.city === 'string' ? raw.city.trim() : '';
  const whatsapp = typeof raw.whatsapp === 'string' ? raw.whatsapp.trim() : '';
  const normalizedInterests = [];
  if (Array.isArray(interests)) {
    const seen = new Set();
    for (const item of interests) {
      try {
        const normalized = normalizeProfileInterestEntry(item);
        if (!seen.has(normalized)) {
          seen.add(normalized);
          normalizedInterests.push(normalized);
        }
      } catch {
        // Ignore invalid stored entries when formatting record
      }
    }
  }
  const updatedAt = raw.updatedAt ?? raw.updated_at ?? raw.createdAt ?? raw.created_at ?? null;

  return {
    userId,
    displayName,
    businessName,
    city,
    whatsapp,
    interests: normalizedInterests,
    completeness: computeProfileCompleteness({
      displayName,
      businessName,
      city,
      whatsapp,
      interests: normalizedInterests
    }),
    updatedAt
  };
}

export function validateProfileInput(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PortalValidationError(400, 'INVALID_PAYLOAD', 'Dados de perfil inválidos.');
  }

  const validateTextField = (val, maxLen, fieldLabel) => {
    if (val === undefined || val === null) return '';
    if (typeof val !== 'string') {
      throw new PortalValidationError(422, 'INVALID_PROFILE', `O campo ${fieldLabel} deve ser um texto válido.`);
    }
    const trimmed = val.trim();
    if (trimmed.length > maxLen) {
      throw new PortalValidationError(
        422,
        'INVALID_PROFILE',
        `O campo ${fieldLabel} deve ter no máximo ${maxLen} caracteres.`
      );
    }
    assertNoDangerousTextPayload(trimmed, 422, 'INVALID_PROFILE');
    return trimmed;
  };

  const displayName = validateTextField(payload.displayName, 120, 'nome de exibição');
  const businessName = validateTextField(payload.businessName, 160, 'nome do negócio');
  const city = validateTextField(payload.city, 120, 'cidade');

  let whatsapp = '';
  if (payload.whatsapp !== undefined && payload.whatsapp !== null) {
    if (typeof payload.whatsapp !== 'string') {
      throw new PortalValidationError(
        422,
        'INVALID_WHATSAPP',
        'Informe um número de WhatsApp internacional válido contendo apenas dígitos.'
      );
    }
    const trimmedWa = payload.whatsapp.trim();
    if (trimmedWa !== '') {
      whatsapp = validateWhatsapp(trimmedWa);
    }
  }

  let interests = [];
  if (payload.interests !== undefined && payload.interests !== null) {
    if (!Array.isArray(payload.interests) || payload.interests.length > 8) {
      throw new PortalValidationError(
        422,
        'INVALID_INTERESTS',
        'A lista de interesses deve conter até 8 opções válidas.'
      );
    }
    const seen = new Set();
    for (const entry of payload.interests) {
      const normalized = normalizeProfileInterestEntry(entry);
      seen.add(normalized);
    }
    interests = [...seen];
  }

  return {
    displayName,
    businessName,
    city,
    whatsapp,
    interests
  };
}

export function validateCustomizationRequestInput(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PortalValidationError(
      400,
      'INVALID_PAYLOAD',
      'Dados do pedido de customização inválidos.'
    );
  }

  let siteId = null;
  if (payload.siteId !== undefined && payload.siteId !== null && payload.siteId !== '') {
    if (typeof payload.siteId !== 'string' || !UUID_PATTERN.test(payload.siteId.trim())) {
      throw new PortalValidationError(
        422,
        'INVALID_SITE_ID',
        'O identificador da vitrine associada (siteId) deve ser um UUID válido.'
      );
    }
    siteId = payload.siteId.trim();
  }

  const storefrontType = validateStorefrontType(payload.storefrontType ?? null, 422);

  if (typeof payload.templateInterest !== 'string') {
    throw new PortalValidationError(
      422,
      'INVALID_TEMPLATE_INTEREST',
      'Informe o modelo de interesse (entre 1 e 120 caracteres).'
    );
  }
  const templateInterest = payload.templateInterest.trim();
  if (templateInterest.length < 1 || templateInterest.length > 120) {
    throw new PortalValidationError(
      422,
      'INVALID_TEMPLATE_INTEREST',
      'O modelo de interesse deve ter entre 1 e 120 caracteres.'
    );
  }
  assertNoDangerousTextPayload(templateInterest, 422, 'INVALID_TEMPLATE_INTEREST');

  if (typeof payload.goal !== 'string') {
    throw new PortalValidationError(
      422,
      'INVALID_GOAL',
      'Descreva o objetivo da customização (entre 10 e 2000 caracteres).'
    );
  }
  const goal = payload.goal.trim();
  if (goal.length < 10 || goal.length > 2000) {
    throw new PortalValidationError(
      422,
      'INVALID_GOAL',
      'O objetivo da customização deve ter entre 10 e 2000 caracteres.'
    );
  }
  assertNoDangerousTextPayload(goal, 422, 'INVALID_GOAL');

  const referenceUrls = [];
  if (payload.referenceUrls !== undefined && payload.referenceUrls !== null) {
    if (!Array.isArray(payload.referenceUrls) || payload.referenceUrls.length > 10) {
      throw new PortalValidationError(
        422,
        'INVALID_URL',
        'Informe no máximo 10 links HTTPS públicos de referência.'
      );
    }
    for (const rawUrl of payload.referenceUrls) {
      referenceUrls.push(validateSafePublicHttpsUrl(rawUrl, 422));
    }
  }

  let desiredDeadline = '';
  if (payload.desiredDeadline !== undefined && payload.desiredDeadline !== null) {
    if (typeof payload.desiredDeadline !== 'string' || payload.desiredDeadline.trim().length > 120) {
      throw new PortalValidationError(
        422,
        'INVALID_DEADLINE',
        'O prazo desejado deve ter no máximo 120 caracteres.'
      );
    }
    desiredDeadline = payload.desiredDeadline.trim();
    assertNoDangerousTextPayload(desiredDeadline, 422, 'INVALID_DEADLINE');
  }

  return {
    siteId,
    storefrontType,
    templateInterest,
    goal,
    referenceUrls,
    desiredDeadline
  };
}

export function buildCustomizationWhatsappUrl(requestRecord, teamWhatsapp = DEFAULT_WHATSAPP) {
  const validPhone = validateWhatsapp(teamWhatsapp);
  const lines = [
    'Olá! Enviei um pedido de customização pelo Portal Vitrine Inspira:',
    `Área: ${requestRecord.storefrontType}`,
    `Modelo de interesse: ${requestRecord.templateInterest}`,
    `Objetivo: ${requestRecord.goal}`
  ];
  if (requestRecord.desiredDeadline) {
    lines.push(`Prazo desejado: ${requestRecord.desiredDeadline}`);
  }
  if (Array.isArray(requestRecord.referenceUrls) && requestRecord.referenceUrls.length > 0) {
    lines.push(`Referências: ${requestRecord.referenceUrls.join(', ')}`);
  }
  return `https://wa.me/${validPhone}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function validateCatalogImagePath(objectPath, expectedSiteId = null) {
  if (typeof objectPath !== 'string' || !objectPath.trim() || objectPath.includes('..')) {
    throw new PortalValidationError(
      422,
      'INVALID_IMAGE_PATH',
      'Caminho de imagem inválido para o bucket catalog-images.'
    );
  }
  const trimmed = objectPath.trim().replace(/^\/+/, '');
  const match = trimmed.match(
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([a-z0-9][a-z0-9._-]*\.webp)$/i
  );
  if (!match) {
    throw new PortalValidationError(
      422,
      'INVALID_IMAGE_PATH',
      'Use o formato <site_id>/<item_id>.webp em WebP.'
    );
  }
  if (expectedSiteId && match[1].toLowerCase() !== String(expectedSiteId).toLowerCase()) {
    throw new PortalValidationError(
      403,
      'FORBIDDEN_IMAGE_PATH',
      'O caminho da imagem não pertence à vitrine selecionada.'
    );
  }
  return trimmed;
}

export function validateSiteInput(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PortalValidationError(400, 'INVALID_PAYLOAD', 'Dados de criação da vitrine inválidos.');
  }
  validateOptionalUrlFields(payload, 400);
  const slug = validateSlug(payload.slug);
  const name = validateSiteName(payload.name, 400);
  const storefrontType = validateStorefrontType(payload.storefrontType, 400);
  const template = resolveTemplateForCatalogType(payload.catalogType, payload.template);
  const catalogType = resolveCatalogTypeForTemplate(template, payload.catalogType);
  const whatsapp =
    payload.whatsapp !== undefined ? validateWhatsapp(payload.whatsapp) : DEFAULT_WHATSAPP;
  return { name, slug, storefrontType, template, catalogType, whatsapp };
}

export const validateCreateSitePayload = validateSiteInput;
export const validateSitePayload = validateSiteInput;

export function createInitialDraftContent({
  slug,
  name,
  businessName,
  storefrontType = DEFAULT_STOREFRONT_TYPE,
  template = DEFAULT_TEMPLATE,
  catalogType,
  whatsapp = DEFAULT_WHATSAPP
}) {
  const validSlug = validateSlug(slug);
  const resolvedName = validateSiteName(businessName ?? name);
  const validStorefrontType = validateStorefrontType(storefrontType, 400);
  const validTemplate = resolveTemplateForCatalogType(catalogType, template);
  const validCatalogType = resolveCatalogTypeForTemplate(validTemplate, catalogType);
  const validWhatsapp = validateWhatsapp(whatsapp);
  return {
    schemaVersion: 1,
    template: validTemplate,
    storefrontType: validStorefrontType,
    catalogType: validCatalogType,
    slug: validSlug,
    businessName: resolvedName,
    whatsapp: validWhatsapp,
    components: getDefaultComponents(validCatalogType, validTemplate),
    orderFields: validTemplate === SERVICES_PRODUCTS_TEMPLATE_CODE
      ? { ...getDefaultOrderFields(validCatalogType), deliveryOrPickup: false }
      : getDefaultOrderFields(validCatalogType),
    messages: getDefaultMessages(validCatalogType, resolvedName, validTemplate),
    categories: [],
    // Estrutura vazia: a vitrine publica as seções do modelo desde o primeiro rascunho.
    ...(validTemplate === SERVICES_PRODUCTS_TEMPLATE_CODE ? { structure: {} } : {})
  };
}

export function measureDraftBytes(content) {
  if (typeof content === 'string') {
    return utf8Encoder.encode(content).byteLength;
  }
  if (content === undefined) {
    return 0;
  }
  return utf8Encoder.encode(JSON.stringify(content)).byteLength;
}

export const getDraftByteLength = measureDraftBytes;

/** `availability` (`available`/`soon`) e o texto do selo "Em breve" (#133). */
export function validateItemAvailability(item) {
  if (item.availability !== undefined && item.availability !== null && !ITEM_AVAILABILITY_VALUES.includes(item.availability)) {
    throw new PortalValidationError(
      422,
      'INVALID_ITEM_AVAILABILITY',
      'A disponibilidade do item deve ser "Disponível" ou "Em breve".'
    );
  }
  if (item.availabilityLabel !== undefined && item.availabilityLabel !== null) {
    if (typeof item.availabilityLabel !== 'string' || item.availabilityLabel.replace(/\s+/g, ' ').trim().length > ITEM_AVAILABILITY_LABEL_MAX) {
      throw new PortalValidationError(
        422,
        'INVALID_ITEM_AVAILABILITY',
        `O texto do selo "Em breve" deve ter no máximo ${ITEM_AVAILABILITY_LABEL_MAX} caracteres.`
      );
    }
    assertNoDangerousTextPayload(item.availabilityLabel, 422, 'INVALID_ITEM');
  }
}

function paymentLinkError(item, subfield, code, message) {
  const field = `paymentLink.${subfield}`;
  return new PortalValidationError(422, code, message, {
    field,
    fieldErrors: [{ field, itemId: String(item.id ?? ''), code, message }]
  });
}

/**
 * Link de pagamento do próprio negócio (#134): `{ url, label? }`. Só `https://` de um
 * host exatamente na lista de content/payment-link-domains.json. Devolve o texto do
 * botão (para a checagem de termos proibidos).
 */
export function validateItemPaymentLink(item, hosts = PAYMENT_LINK_HOSTS) {
  const link = item.paymentLink;
  if (link === undefined || link === null) return '';
  if (typeof link !== 'object' || Array.isArray(link) || Object.keys(link).some((key) => key !== 'url' && key !== 'label')) {
    throw paymentLinkError(item, 'url', 'INVALID_PAYMENT_LINK', 'Link de pagamento inválido.');
  }
  const { error } = checkPaymentLinkUrl(link.url, hosts);
  if (error) throw paymentLinkError(item, 'url', error.code, error.message);
  if (link.label === undefined || link.label === null) return '';
  if (typeof link.label !== 'string' || normalizePaymentLinkLabel(link.label).length > PAYMENT_LINK_LABEL_MAX) {
    throw paymentLinkError(
      item,
      'label',
      'INVALID_PAYMENT_LINK',
      `O texto do botão de pagamento deve ter no máximo ${PAYMENT_LINK_LABEL_MAX} caracteres.`
    );
  }
  assertNoDangerousTextPayload(link.label, 422, 'INVALID_ITEM');
  return link.label;
}

/** Valida uma URL HTTPS estrita no domínio oficial do parceiro (sem credenciais nem porta). */
export function validateOfficialPartnerHttpsUrl(provider, rawUrl, errorCode = 'INVALID_EXTERNAL_REF') {
  const platform = DELIVERY_PLATFORMS.find((entry) => entry.id === provider);
  const raw = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!platform || !raw || raw.length > 500 || /[\u0000-\u001f\u007f]|\s/.test(raw) || !/^https:\/\//i.test(raw)) {
    throw new PortalValidationError(
      422,
      errorCode,
      'Use uma URL HTTPS válida no domínio oficial do parceiro, sem credenciais nem porta.'
    );
  }
  const authority = raw.slice('https://'.length).split(/[/?#]/, 1)[0];
  if (!authority || authority.includes(':') || authority.includes('@')) {
    throw new PortalValidationError(
      422,
      errorCode,
      'Use uma URL HTTPS válida no domínio oficial do parceiro, sem credenciais nem porta.'
    );
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new PortalValidationError(
      422,
      errorCode,
      'Use uma URL HTTPS válida no domínio oficial do parceiro, sem credenciais nem porta.'
    );
  }
  const host = parsed.hostname.toLowerCase();
  const validHost = host === platform.domain || host.endsWith(`.${platform.domain}`);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || !validHost) {
    throw new PortalValidationError(
      422,
      errorCode,
      `A URL externa do ${platform.label} deve usar https:// no domínio ${platform.domain}, sem credenciais nem porta.`
    );
  }
  return parsed.href;
}

/** Valida a referência externa privada do item no rascunho (iFood/99Food). */
export function validateItemExternalRef(item) {
  const ref = item?.externalRef;
  if (ref === undefined || ref === null) return;
  if (typeof ref !== 'object' || Array.isArray(ref)) {
    throw new PortalValidationError(
      422,
      'INVALID_EXTERNAL_REF',
      'A referência externa (externalRef) do item deve ser um objeto válido.'
    );
  }
  for (const key of Object.keys(ref)) {
    if (!ALLOWED_EXTERNAL_REF_KEYS.includes(key)) {
      throw new PortalValidationError(
        422,
        'INVALID_EXTERNAL_REF',
        `Campo desconhecido em externalRef: ${key}.`
      );
    }
  }
  const provider = typeof ref.provider === 'string' ? ref.provider.trim() : '';
  if (!ALLOWED_EXTERNAL_REF_PROVIDERS.includes(provider)) {
    throw new PortalValidationError(
      422,
      'INVALID_EXTERNAL_REF',
      'O provedor de externalRef deve ser "ifood" ou "food99".'
    );
  }
  for (const idField of ['merchantId', 'externalCategoryId']) {
    if (ref[idField] !== undefined && ref[idField] !== null && ref[idField] !== '') {
      if (typeof ref[idField] !== 'string' || !EXTERNAL_SAFE_ID_PATTERN.test(ref[idField].trim())) {
        throw new PortalValidationError(
          422,
          'INVALID_EXTERNAL_REF',
          `O campo ${idField} em externalRef deve ser um identificador curto e seguro.`
        );
      }
      assertNoDangerousTextPayload(ref[idField], 422, 'INVALID_EXTERNAL_REF');
    }
  }
  if (ref.externalItemId !== undefined && ref.externalItemId !== null && ref.externalItemId !== '') {
    if (typeof ref.externalItemId !== 'string' || !EXTERNAL_ITEM_ID_PATTERN.test(ref.externalItemId.trim())) {
      throw new PortalValidationError(
        422,
        'INVALID_EXTERNAL_REF',
        'O campo externalItemId deve conter até 128 caracteres alfanuméricos, ponto, sublinhado ou hífen.'
      );
    }
  }
  if (ref.externalItemName !== undefined && ref.externalItemName !== null && ref.externalItemName !== '') {
    if (typeof ref.externalItemName !== 'string' || ref.externalItemName.trim().length > 160) {
      throw new PortalValidationError(
        422,
        'INVALID_EXTERNAL_REF',
        'O campo externalItemName deve ter no máximo 160 caracteres.'
      );
    }
    assertNoDangerousTextPayload(ref.externalItemName, 422, 'INVALID_EXTERNAL_REF');
  }
  if (ref.externalItemUrl !== undefined && ref.externalItemUrl !== null && ref.externalItemUrl !== '') {
    validateOfficialPartnerHttpsUrl(provider, ref.externalItemUrl, 'INVALID_EXTERNAL_REF');
  }
  if (ref.syncedAt !== undefined && ref.syncedAt !== null && ref.syncedAt !== '') {
    if (typeof ref.syncedAt !== 'string' || ref.syncedAt.trim().length > 64 || Number.isNaN(Date.parse(ref.syncedAt.trim()))) {
      throw new PortalValidationError(
        422,
        'INVALID_EXTERNAL_REF',
        'O campo syncedAt em externalRef deve ser uma data/hora ISO válida.'
      );
    }
    assertNoDangerousTextPayload(ref.syncedAt, 422, 'INVALID_EXTERNAL_REF');
  }
}

/** Valida a lista de campos protegidos contra sobrescrita automática na sincronização. */
export function validateItemExternalProtectedFields(item) {
  const fields = item?.externalProtectedFields;
  if (fields === undefined || fields === null) return;
  if (!Array.isArray(fields) || fields.length > ALLOWED_EXTERNAL_PROTECTED_FIELDS.length) {
    throw new PortalValidationError(
      422,
      'INVALID_EXTERNAL_PROTECTED_FIELDS',
      'A lista externalProtectedFields deve ser um array com nomes de campos permitidos.'
    );
  }
  const seen = new Set();
  for (const entry of fields) {
    if (typeof entry !== 'string' || !ALLOWED_EXTERNAL_PROTECTED_FIELDS.includes(entry)) {
      throw new PortalValidationError(
        422,
        'INVALID_EXTERNAL_PROTECTED_FIELDS',
        `Campo protegido inválido em externalProtectedFields: ${String(entry)}.`
      );
    }
    if (seen.has(entry)) {
      throw new PortalValidationError(
        422,
        'INVALID_EXTERNAL_PROTECTED_FIELDS',
        `Campo protegido duplicado em externalProtectedFields: ${entry}.`
      );
    }
    seen.add(entry);
  }
}

export function isItemActive(item) {
  if (!item || typeof item !== 'object') return false;
  return item.active !== false && item.available !== false;
}

export function extractDraftItems(content) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    return [];
  }
  const collected = [];
  if (Array.isArray(content.items)) {
    collected.push(...content.items);
  }
  if (Array.isArray(content.categories)) {
    for (const category of content.categories) {
      if (category && typeof category === 'object' && Array.isArray(category.items)) {
        collected.push(...category.items);
      }
    }
  }
  return collected;
}

/** `structure.themeOverrides.palette` is optional; when present it must be one of STOREFRONT_PALETTE_IDS. */
export function validateStructurePalette(structure) {
  const palette = structure?.themeOverrides?.palette;
  if (palette === undefined || isStorefrontPaletteId(palette)) return palette;
  throw new PortalValidationError(422, 'INVALID_PALETTE', 'Escolha uma das paletas de cores disponíveis.');
}

export function validateDraftContent(content, options = {}) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    throw new PortalValidationError(
      422,
      'INVALID_DRAFT',
      'O conteúdo do rascunho deve ser um objeto JSON válido.'
    );
  }

  const byteLength = measureDraftBytes(content);
  if (byteLength > MAX_DRAFT_BYTES) {
    throw new PortalValidationError(
      413,
      'DRAFT_TOO_LARGE',
      'O rascunho excede o tamanho máximo permitido de 256 KiB (262.144 bytes).'
    );
  }

  if (content.schemaVersion !== undefined && content.schemaVersion !== 1) {
    throw new PortalValidationError(
      422,
      'INVALID_DRAFT',
      'Versão de schema do rascunho inválida. Esperado schemaVersion: 1.'
    );
  }

  const effectiveTemplate =
    content.template !== undefined ? validateTemplate(content.template, 422) : DEFAULT_TEMPLATE;

  if (content.storefrontType !== undefined) {
    validateStorefrontType(content.storefrontType, 422);
  }

  const effectiveCatalogType =
    content.catalogType !== undefined
      ? validateCatalogType(content.catalogType, 422)
      : resolveCatalogTypeForTemplate(effectiveTemplate);

  validateOptionalUrlFields(content, 422);

  if (content.slug !== undefined) {
    if (
      typeof content.slug !== 'string' ||
      !SLUG_PATTERN.test(content.slug.trim()) ||
      RESERVED_SLUGS.includes(content.slug.trim()) ||
      content.slug.trim().length < 1 ||
      content.slug.trim().length > 63
    ) {
      throw new PortalValidationError(422, 'INVALID_SLUG', 'Slug do rascunho inválido.');
    }
  }

  validateStructurePalette(content.structure);

  const rawBusinessName = content.businessName ?? content.name;
  if (rawBusinessName !== undefined) {
    if (typeof rawBusinessName !== 'string' || !rawBusinessName.trim() || rawBusinessName.trim().length > 160) {
      throw new PortalValidationError(
        422,
        'INVALID_NAME',
        'O nome do estabelecimento no rascunho deve ter entre 1 e 160 caracteres.'
      );
    }
    assertNoDangerousTextPayload(rawBusinessName, 422, 'INVALID_NAME');
  }

  let validatedComponents = null;
  if (content.components !== undefined) {
    validatedComponents = validateComponentsConfig(
      content.components,
      effectiveCatalogType,
      effectiveTemplate
    );
  }

  if (content.orderFields !== undefined) {
    validateOrderFieldsConfig(content.orderFields, effectiveCatalogType);
  }

  if (content.messages !== undefined) {
    validateMessagesConfig(
      content.messages,
      effectiveCatalogType,
      rawBusinessName ?? 'Vitrine',
      effectiveTemplate
    );
  }

  if (content.locality !== undefined) {
    validateLocality(content.locality, 422);
  }

  const [placeError, ...morePlaceErrors] = [
    ...collectPlaceErrors(content),
    ...validateLocalSeo(content.localSeo).errors,
    ...validateQuoteLeadConfig(content.quoteLead).errors,
    ...channelDraftErrors(content),
    ...deliveryDraftErrors(content)
  ];
  if (placeError) {
    throw new PortalValidationError(422, placeError.code, placeError.message, {
      field: placeError.field,
      fieldErrors: [placeError, ...morePlaceErrors]
    });
  }

  const allowZeroPrice =
    effectiveCatalogType === 'quote' || validatedComponents?.price === false;

  const hasCategories = content.categories !== undefined;
  const hasItems = content.items !== undefined;

  if (hasCategories && !Array.isArray(content.categories)) {
    throw new PortalValidationError(
      422,
      'INVALID_DRAFT',
      'O campo categories deve ser uma lista de categorias.'
    );
  }

  if (hasItems && !Array.isArray(content.items)) {
    throw new PortalValidationError(
      422,
      'INVALID_DRAFT',
      'O campo items deve ser uma lista de itens do cardápio.'
    );
  }

  if (Array.isArray(content.categories)) {
    for (const category of content.categories) {
      if (!category || typeof category !== 'object' || Array.isArray(category)) {
        throw new PortalValidationError(422, 'INVALID_CATEGORY', 'Categoria inválida no rascunho.');
      }
      validateOptionalUrlFields(category, 422);
      if (category.name !== undefined && (typeof category.name !== 'string' || !category.name.trim() || category.name.trim().length > 160)) {
        throw new PortalValidationError(
          422,
          'INVALID_CATEGORY',
          'O nome de cada categoria deve ter entre 1 e 160 caracteres.'
        );
      }
      if (category.name !== undefined) {
        assertNoDangerousTextPayload(category.name, 422, 'INVALID_CATEGORY');
      }
      if (category.imageUrl !== undefined) validateSafePublicHttpsUrl(category.imageUrl);
      if (category.items !== undefined && !Array.isArray(category.items)) {
        throw new PortalValidationError(
          422,
          'INVALID_CATEGORY',
          'Os itens de uma categoria devem ser representados como uma lista.'
        );
      }
    }
  }

  const allItems = extractDraftItems(content);
  const seenIds = new Set();

  for (let index = 0; index < allItems.length; index += 1) {
    const item = allItems[index];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new PortalValidationError(422, 'INVALID_ITEM', 'Item da vitrine inválido.');
    }

    let itemPriceMode = DEFAULT_ITEM_PRICE_MODE;
    if (item.priceMode !== undefined && item.priceMode !== null) {
      if (typeof item.priceMode !== 'string' || !ALLOWED_ITEM_PRICE_MODES.includes(item.priceMode.trim())) {
        throw new PortalValidationError(
          422,
          'INVALID_PRICE_MODE',
          `Modo de preço do item inválido. Modos suportados: ${ALLOWED_ITEM_PRICE_MODES.join(', ')}.`
        );
      }
      itemPriceMode = item.priceMode.trim();
    }

    validateOptionalUrlFields(item, 422);
    if (itemPriceMode === 'quota') {
      if (!isValidPriceCents(item.priceCents)) {
        throw new PortalValidationError(
          422,
          'INVALID_QUOTA_PRICE',
          'Informe o valor de cada cota (maior que R$ 0,00).'
        );
      }
    } else {
      validatePriceCents(item.priceCents, {
        allowZero: allowZeroPrice || itemPriceMode !== 'fixed'
      });
    }

    if (itemPriceMode === 'quota') {
      validateQuotaFields(item);
    }

    const [optionError] = normalizeItemOptions(item).errors;
    if (optionError) {
      throw new PortalValidationError(422, optionError.code, optionError.message, {
        field: optionError.field,
        itemId: typeof item.id === 'string' ? item.id : undefined
      });
    }
    for (const text of itemOptionTexts(item)) assertNoDangerousTextPayload(text, 422, 'INVALID_ITEM');

    const pageFields = validateItemPageFields(item);
    const paymentLinkLabel = validateItemPaymentLink(item);

    const prohibitedTerm = findProhibitedQuotaTerm(
      [item.name, item.description, item.conditions, item.tradeFor, item.section, item.quotaReward, item.availabilityLabel, paymentLinkLabel, ...itemPageTexts(pageFields)],
      { quota: itemPriceMode === 'quota' }
    );
    if (prohibitedTerm) {
      throw new PortalValidationError(
        422,
        itemPriceMode === 'quota' ? 'QUOTA_PROHIBITED_TERMS' : 'RAFFLE_NOT_ALLOWED',
        `O termo "${prohibitedTerm}" não é permitido: a vitrine não oferece rifa, sorteio, prêmio ou retorno financeiro, que dependem de autorização federal.`
      );
    }

    if (item.conditions !== undefined && item.conditions !== null) {
      if (typeof item.conditions !== 'string' || item.conditions.trim().length > 240) {
        throw new PortalValidationError(
          422,
          'INVALID_ITEM_CONDITIONS',
          'As condições do item devem ter no máximo 240 caracteres.'
        );
      }
      assertNoDangerousTextPayload(item.conditions, 422, 'INVALID_ITEM');
    }

    if (item.tradeFor !== undefined && item.tradeFor !== null) {
      if (typeof item.tradeFor !== 'string' || item.tradeFor.trim().length > 240) {
        throw new PortalValidationError(
          422,
          'INVALID_ITEM_TRADE_FOR',
          'O campo "Aceito em troca" deve ter no máximo 240 caracteres.'
        );
      }
      assertNoDangerousTextPayload(item.tradeFor, 422, 'INVALID_ITEM');
    }

    validateItemAvailability(item);
    validateItemExternalRef(item);
    validateItemExternalProtectedFields(item);

    if (item.name !== undefined) {
      if (typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 160) {
        throw new PortalValidationError(
          422,
          'INVALID_ITEM',
          'O nome do item deve ter entre 1 e 160 caracteres.'
        );
      }
      assertNoDangerousTextPayload(item.name, 422, 'INVALID_ITEM');
    }

    if (item.description !== undefined && item.description !== null) {
      if (typeof item.description !== 'string' || item.description.trim().length > 280) {
        throw new PortalValidationError(
          422,
          'INVALID_ITEM_DESCRIPTION',
          'A descrição de cada item deve ter no máximo 280 caracteres.'
        );
      }
      assertNoDangerousTextPayload(item.description, 422, 'INVALID_ITEM');
    }

    if (item.section !== undefined && item.section !== null) {
      if (typeof item.section !== 'string' || item.section.trim().length > 160) {
        throw new PortalValidationError(
          422,
          'INVALID_ITEM',
          'A seção do item (section) deve ter no máximo 160 caracteres.'
        );
      }
      assertNoDangerousTextPayload(item.section, 422, 'INVALID_ITEM');
    }

    if (item.minQuantity !== undefined && item.minQuantity !== null) {
      if (!Number.isSafeInteger(item.minQuantity) || item.minQuantity < 1 || item.minQuantity > 99) {
        throw new PortalValidationError(
          422,
          'INVALID_ITEM',
          'A quantidade mínima (minQuantity) deve ser um número inteiro entre 1 e 99.'
        );
      }
    }

    if (item.durationMinutes !== undefined && item.durationMinutes !== null) {
      if (
        !Number.isSafeInteger(item.durationMinutes) ||
        item.durationMinutes < 5 ||
        item.durationMinutes > 480
      ) {
        throw new PortalValidationError(
          422,
          'INVALID_ITEM',
          'A duração em minutos (durationMinutes) deve ser um número inteiro entre 5 e 480.'
        );
      }
    }

    if (item.auctionEndsAt !== undefined && item.auctionEndsAt !== null && item.auctionEndsAt !== '') {
      const endsAt = parseAuctionEndsAt(item.auctionEndsAt);
      if (!endsAt) {
        throw new PortalValidationError(
          422,
          'INVALID_AUCTION_ENDS_AT',
          'Informe a data e a hora de encerramento do leilão em formato válido.'
        );
      }
      if (endsAt.getTime() > Date.now() + AUCTION_RULES.maxScheduleDays * 86_400_000) {
        throw new PortalValidationError(
          422,
          'INVALID_AUCTION_ENDS_AT',
          `O encerramento do leilão deve ser em até ${AUCTION_RULES.maxScheduleDays} dias.`
        );
      }
    }

    if (item.bidIncrementCents !== undefined && item.bidIncrementCents !== null) {
      if (
        !Number.isSafeInteger(item.bidIncrementCents) ||
        item.bidIncrementCents < AUCTION_RULES.minIncrementCents ||
        item.bidIncrementCents > AUCTION_RULES.maxIncrementCents
      ) {
        throw new PortalValidationError(
          422,
          'INVALID_BID_INCREMENT',
          'O incremento mínimo do leilão deve ficar entre R$ 1,00 e R$ 10.000,00.'
        );
      }
    }

    if (item.id !== undefined) {
      if (typeof item.id !== 'string' || !item.id.trim() || item.id.trim().length > 64) {
        throw new PortalValidationError(
          422,
          'INVALID_ITEM',
          'O identificador do item deve ter entre 1 e 64 caracteres.'
        );
      }
      assertNoDangerousTextPayload(item.id, 422, 'INVALID_ITEM');
      const normalizedId = item.id.trim();
      if (seenIds.has(normalizedId)) {
        throw new PortalValidationError(
          422,
          'DUPLICATE_ITEM_ID',
          `Identificador de item duplicado no cardápio: ${normalizedId}.`
        );
      }
      seenIds.add(normalizedId);
    }
  }

  const activeItems = allItems.filter(isItemActive);
  const maxActiveItems = Number.isSafeInteger(options.maxActiveItems) && options.maxActiveItems > 0
    ? Math.min(options.maxActiveItems, MAX_TOTAL_ITEMS)
    : MAX_ACTIVE_ITEMS;
  if (activeItems.length > maxActiveItems) {
    throw new PortalValidationError(
      422,
      'ACTIVE_ITEMS_LIMIT_EXCEEDED',
      `O plano ${options.planName ?? 'Gratuito/Social'} permite até ${maxActiveItems} itens ativos por vitrine.`
    );
  }

  if (allItems.length > MAX_TOTAL_ITEMS) {
    throw new PortalValidationError(
      422,
      'TOTAL_ITEMS_LIMIT_EXCEEDED',
      `O rascunho excede o teto técnico de ${MAX_TOTAL_ITEMS} itens totais (ativos e ocultos).`
    );
  }

  const whatsappValue = content.whatsapp ?? options.defaultWhatsapp;
  validateWhatsapp(whatsappValue);

  if (
    content.orderRelay !== undefined &&
    content.orderRelay !== null &&
    !ORDER_RELAY_MODES.includes(content.orderRelay)
  ) {
    throw new PortalValidationError(
      422,
      'INVALID_ORDER_RELAY',
      'Forma de receber pedidos inválida. Use "direct" (seu WhatsApp) ou "mila" (pela Mila).'
    );
  }

  return {
    content,
    byteLength,
    totalItems: allItems.length,
    activeItems: activeItems.length,
    items: allItems
  };
}

export const validateCatalogDraft = validateDraftContent;

export function validateDraftUpdatePayload(payload, options = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PortalValidationError(
      400,
      'INVALID_PAYLOAD',
      'Corpo da requisição de atualização de rascunho inválido.'
    );
  }

  if (payload.content !== undefined && typeof payload.content === 'object' && payload.content !== null) {
    const byteLength = measureDraftBytes(payload.content);
    if (byteLength > MAX_DRAFT_BYTES) {
      throw new PortalValidationError(
        413,
        'DRAFT_TOO_LARGE',
        'O rascunho excede o tamanho máximo permitido de 256 KiB (262.144 bytes).'
      );
    }
  }

  const revision = validateRevision(payload.revision);
  const validated = validateDraftContent(payload.content, options);
  return {
    revision,
    ...validated
  };
}

export const validateDraftPayload = validateDraftUpdatePayload;

export function toPublicMenuDraft(content, site = {}, limits = {}) {
  const validated = validateDraftContent(content, limits);
  const slug = (content.slug ?? site.slug ?? '').trim();
  const name = (content.name ?? content.businessName ?? site.name ?? '').trim();
  const items = validated.items.map((item, idx) => ({
    id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `item-${idx + 1}`,
    name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `Item ${idx + 1}`,
    priceCents: Number.isSafeInteger(item.priceCents) && item.priceCents >= 0 ? item.priceCents : 0,
    active: isItemActive(item)
  }));

  return {
    template: content.template ?? site.template ?? DEFAULT_TEMPLATE,
    slug,
    name,
    whatsapp: content.whatsapp.trim(),
    items
  };
}

export function projectDraftToPublicMenu(content, site = {}) {
  return publicMenu(toPublicMenuDraft(content, site));
}

export function isBotUserAgent(userAgent) {
  if (typeof userAgent !== 'string' || !userAgent.trim()) {
    return false;
  }
  return BOT_USER_AGENT_PATTERN.test(userAgent);
}

export function validateInsightsPeriod(rawPeriod = '7d', errorStatus = 400) {
  const normalized =
    rawPeriod === undefined || rawPeriod === null || rawPeriod === ''
      ? '7d'
      : String(rawPeriod).trim().toLowerCase();
  if (!ALLOWED_INSIGHTS_PERIODS.includes(normalized)) {
    throw new PortalValidationError(
      errorStatus,
      'INVALID_PERIOD',
      `Período inválido. Períodos suportados: ${ALLOWED_INSIGHTS_PERIODS.join(', ')}.`
    );
  }
  return normalized;
}

function normalizeEventOrigin(type, rawEvent) {
  if (ITEM_METRIC_EVENT_TYPES.includes(type) || rawEvent.source === undefined || rawEvent.source === null) {
    return { source: UNRECORDED_SOURCE, campaign: '' };
  }
  const source = normalizeMetricSource(rawEvent.source);
  return { source, campaign: normalizeMetricCampaign(rawEvent.campaign, source) };
}

export function validateEventsBatchPayload(payload, { rawByteLength = 0, now = new Date() } = {}) {
  if (rawByteLength > MAX_EVENTS_BATCH_BYTES) {
    throw new PortalValidationError(
      400,
      'INVALID_EVENTS_BATCH',
      'O lote de eventos excede o limite máximo de 16 KiB.'
    );
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PortalValidationError(
      400,
      'INVALID_EVENTS_BATCH',
      'O corpo da requisição de eventos deve ser um objeto JSON válido.'
    );
  }
  if (typeof payload.slug !== 'string') {
    throw new PortalValidationError(
      400,
      'INVALID_EVENTS_BATCH',
      'Informe o identificador (slug) da vitrine publicada.'
    );
  }
  const slug = validateSlug(payload.slug.trim().toLowerCase());

  if (
    !Array.isArray(payload.events) ||
    payload.events.length < 1 ||
    payload.events.length > MAX_EVENTS_BATCH_SIZE
  ) {
    throw new PortalValidationError(
      400,
      'INVALID_EVENTS_BATCH',
      `O lote deve conter entre 1 e ${MAX_EVENTS_BATCH_SIZE} eventos.`
    );
  }

  const nowDateObj = now instanceof Date ? now : new Date(now);
  const defaultDateStr = nowDateObj.toISOString().slice(0, 10);
  const defaultHour = nowDateObj.getUTCHours();

  const normalizedEvents = [];

  for (const rawEvent of payload.events) {
    if (!rawEvent || typeof rawEvent !== 'object' || Array.isArray(rawEvent)) {
      throw new PortalValidationError(
        400,
        'INVALID_EVENTS_BATCH',
        'Cada evento do lote deve ser um objeto JSON válido.'
      );
    }

    const type = typeof rawEvent.type === 'string' ? rawEvent.type.trim() : '';
    if (!ALLOWED_METRIC_EVENT_TYPES.includes(type)) {
      throw new PortalValidationError(
        400,
        'INVALID_EVENTS_BATCH',
        `Tipo de evento inválido: ${String(rawEvent.type)}.`
      );
    }

    let hour = defaultHour;
    if (rawEvent.hour !== undefined && rawEvent.hour !== null) {
      if (!Number.isSafeInteger(rawEvent.hour) || rawEvent.hour < 0 || rawEvent.hour > 23) {
        throw new PortalValidationError(
          400,
          'INVALID_EVENTS_BATCH',
          'O campo hour do evento deve ser um número inteiro entre 0 e 23.'
        );
      }
      hour = rawEvent.hour;
    }

    let dateStr = defaultDateStr;
    if (rawEvent.date !== undefined && rawEvent.date !== null) {
      if (typeof rawEvent.date !== 'string' || !ISO_DATE_ONLY_PATTERN.test(rawEvent.date.trim())) {
        throw new PortalValidationError(
          400,
          'INVALID_EVENTS_BATCH',
          'O campo date do evento deve estar no formato YYYY-MM-DD.'
        );
      }
      dateStr = rawEvent.date.trim();
    }

    let count = 1;
    if (rawEvent.count !== undefined && rawEvent.count !== null) {
      if (!Number.isSafeInteger(rawEvent.count) || rawEvent.count < 1 || rawEvent.count > 99) {
        throw new PortalValidationError(
          400,
          'INVALID_EVENTS_BATCH',
          'O campo count do evento deve ser um número inteiro entre 1 e 99.'
        );
      }
      count = rawEvent.count;
    }

    let itemId = '';
    if (ITEM_METRIC_EVENT_TYPES.includes(type)) {
      if (typeof rawEvent.itemId !== 'string' || !rawEvent.itemId.trim() || rawEvent.itemId.trim().length > 64) {
        throw new PortalValidationError(
          422,
          'INVALID_EVENT_ITEM',
          'Informe um itemId válido para eventos de visualização ou seleção de item.'
        );
      }
      assertNoDangerousTextPayload(rawEvent.itemId, 422, 'INVALID_EVENT_ITEM');
      itemId = rawEvent.itemId.trim();
    }

    let platform;
    if (INTEGRATION_CHECKOUT_METRIC_EVENTS.includes(type)) {
      for (const forbiddenKey of INTEGRATION_METRIC_FORBIDDEN_KEYS) {
        if (
          rawEvent[forbiddenKey] !== undefined &&
          rawEvent[forbiddenKey] !== null &&
          (forbiddenKey === 'items' || rawEvent[forbiddenKey] !== '')
        ) {
          throw new PortalValidationError(
            400,
            'INVALID_EVENTS_BATCH',
            'Eventos de checkout em integrações não aceitam lista de itens nem dados pessoais.'
          );
        }
      }
      if (type === 'integration_checkout_click' && rawEvent.platform !== undefined && rawEvent.platform !== null && rawEvent.platform !== '') {
        if (typeof rawEvent.platform !== 'string' || !ALLOWED_EXTERNAL_REF_PROVIDERS.includes(rawEvent.platform.trim())) {
          throw new PortalValidationError(
            400,
            'INVALID_EVENTS_BATCH',
            'O campo platform deve ser "ifood" ou "food99".'
          );
        }
        platform = rawEvent.platform.trim();
      }
    }

    let estimatedCents = 0;
    if (type === 'whatsapp_order' && rawEvent.estimatedCents !== undefined && rawEvent.estimatedCents !== null) {
      if (
        !Number.isSafeInteger(rawEvent.estimatedCents) ||
        rawEvent.estimatedCents < 0 ||
        rawEvent.estimatedCents > 100000000
      ) {
        throw new PortalValidationError(
          400,
          'INVALID_EVENTS_BATCH',
          'O valor estimado (estimatedCents) deve ser um número inteiro não-negativo.'
        );
      }
      estimatedCents = rawEvent.estimatedCents;
    }

    normalizedEvents.push({
      type,
      itemId,
      hour,
      date: dateStr,
      count,
      estimatedCents,
      ...(platform ? { platform } : {}),
      ...normalizeEventOrigin(type, rawEvent)
    });
  }

  return {
    slug,
    events: normalizedEvents
  };
}

export function validateItemLikePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PortalValidationError(
      400,
      'INVALID_LIKE_REQUEST',
      'O corpo da curtida deve ser um objeto JSON válido.'
    );
  }
  if (typeof payload.slug !== 'string') {
    throw new PortalValidationError(
      400,
      'INVALID_LIKE_REQUEST',
      'Informe o identificador (slug) da vitrine publicada.'
    );
  }
  const slug = validateSlug(payload.slug.trim().toLowerCase());

  const itemId = typeof payload.itemId === 'string' ? payload.itemId.trim() : '';
  if (!itemId || itemId.length > 64) {
    throw new PortalValidationError(422, 'INVALID_LIKE_ITEM', 'Informe um item válido da vitrine.');
  }
  assertNoDangerousTextPayload(itemId, 422, 'INVALID_LIKE_ITEM');

  if (typeof payload.liked !== 'boolean') {
    throw new PortalValidationError(
      400,
      'INVALID_LIKE_REQUEST',
      'O campo liked deve ser verdadeiro (curtir) ou falso (remover curtida).'
    );
  }

  return { slug, itemId, liked: payload.liked };
}

function addUtcDays(isoDateStr, deltaDays) {
  const [y, m, d] = isoDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function buildCatalogLookup(catalogSource = {}) {
  const itemMetaById = new Map();
  const categoryNameById = new Map();

  const categories = Array.isArray(catalogSource?.categories) ? catalogSource.categories : [];
  for (let cIdx = 0; cIdx < categories.length; cIdx += 1) {
    const cat = categories[cIdx];
    if (!cat || typeof cat !== 'object') continue;
    const catId =
      typeof cat.id === 'string' && cat.id.trim()
        ? cat.id.trim()
        : `categoria-${cIdx + 1}`;
    const catName =
      typeof cat.name === 'string' && cat.name.trim()
        ? cat.name.trim()
        : `Categoria ${cIdx + 1}`;
    categoryNameById.set(catId, catName);

    if (Array.isArray(cat.items)) {
      for (const item of cat.items) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.trim()) {
          continue;
        }
        const itemId = item.id.trim();
        itemMetaById.set(itemId, {
          itemId,
          name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : itemId,
          categoryId: catId,
          categoryName: catName
        });
      }
    }
  }

  if (Array.isArray(catalogSource?.items)) {
    for (const item of catalogSource.items) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.trim()) {
        continue;
      }
      const itemId = item.id.trim();
      if (!itemMetaById.has(itemId)) {
        const secName =
          typeof item.section === 'string' && item.section.trim()
            ? item.section.trim()
            : 'Cardápio';
        const secId =
          secName === 'Cardápio'
            ? 'cardapio'
            : secName
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '') || 'cardapio';
        itemMetaById.set(itemId, {
          itemId,
          name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : itemId,
          categoryId: secId,
          categoryName: secName
        });
      }
    }
  }

  return { itemMetaById, categoryNameById };
}

function insightsPeriodDays(validPeriod) {
  return validPeriod === '90d' ? 90 : validPeriod === '30d' ? 30 : 7;
}

function toIsoDateOnly(referenceDate) {
  return typeof referenceDate === 'string' && ISO_DATE_ONLY_PATTERN.test(referenceDate)
    ? referenceDate
    : (referenceDate instanceof Date ? referenceDate : new Date(referenceDate))
        .toISOString()
        .slice(0, 10);
}

export function resolveInsightsPeriodStart(period = '7d', referenceDate = new Date()) {
  const validPeriod = validateInsightsPeriod(period);
  return addUtcDays(toIsoDateOnly(referenceDate), -(insightsPeriodDays(validPeriod) - 1));
}

function summarizeItemLikes(likeRows, itemMetaById) {
  const restrictToCatalog = itemMetaById.size > 0;
  const byItem = new Map();
  for (const row of Array.isArray(likeRows) ? likeRows : []) {
    if (!row || typeof row !== 'object') continue;
    const itemKey = String(row.item_key ?? row.itemKey ?? '').trim();
    if (!itemKey || (restrictToCatalog && !itemMetaById.has(itemKey))) continue;
    const likesVal = Math.max(0, Number(row.total_likes ?? row.totalLikes ?? 0) || 0);
    const periodVal = Math.min(
      likesVal,
      Math.max(0, Number(row.period_likes ?? row.periodLikes ?? 0) || 0)
    );
    const existing = byItem.get(itemKey) ?? { likes: 0, periodLikes: 0 };
    existing.likes += likesVal;
    existing.periodLikes += periodVal;
    byItem.set(itemKey, existing);
  }

  let total = 0;
  let periodNew = 0;
  const items = [];
  for (const [itemKey, stat] of byItem.entries()) {
    if (stat.likes <= 0) continue;
    total += stat.likes;
    periodNew += stat.periodLikes;
    const meta = itemMetaById.get(itemKey);
    items.push({
      itemId: itemKey,
      name: meta?.name ?? itemKey,
      categoryName: meta?.categoryName ?? '',
      likes: stat.likes,
      periodLikes: stat.periodLikes
    });
  }

  items.sort((a, b) => {
    if (b.likes !== a.likes) return b.likes - a.likes;
    if (b.periodLikes !== a.periodLikes) return b.periodLikes - a.periodLikes;
    return a.name.localeCompare(b.name, 'pt-BR');
  });

  return { total, periodNew, items: items.slice(0, MAX_RANKED_LIKED_ITEMS) };
}

export function computeStorefrontInsights({
  siteId,
  period = '7d',
  rows = [],
  likeRows = [],
  catalogSource = {},
  referenceDate = new Date()
} = {}) {
  const validPeriod = validateInsightsPeriod(period);
  const daysCount = validPeriod === '90d' ? 90 : validPeriod === '30d' ? 30 : 7;
  const periodLabel =
    validPeriod === '90d'
      ? 'nestes 90 dias'
      : validPeriod === '30d'
        ? 'nestes 30 dias'
        : 'nesta semana';
  const previousLabel =
    validPeriod === '90d'
      ? 'nos 90 dias anteriores'
      : validPeriod === '30d'
        ? 'nos 30 dias anteriores'
        : 'na anterior';

  const todayIso =
    typeof referenceDate === 'string' && ISO_DATE_ONLY_PATTERN.test(referenceDate)
      ? referenceDate
      : (referenceDate instanceof Date ? referenceDate : new Date(referenceDate))
          .toISOString()
          .slice(0, 10);

  const currentStartIso = addUtcDays(todayIso, -(daysCount - 1));
  const previousEndIso = addUtcDays(currentStartIso, -1);
  const previousStartIso = addUtcDays(previousEndIso, -(daysCount - 1));

  const { itemMetaById } = buildCatalogLookup(catalogSource);

  let visits = 0;
  let previousVisits = 0;
  let orders = 0;
  let previousOrders = 0;
  let estimatedCents = 0;
  let previousEstimatedCents = 0;

  const dayMap = new Map();
  for (let i = 0; i < daysCount; i += 1) {
    const dateKey = addUtcDays(currentStartIso, i);
    dayMap.set(dateKey, { date: dateKey, visits: 0, orders: 0 });
  }

  const hourMap = new Map();
  for (let h = 0; h < 24; h += 1) {
    hourMap.set(h, { hour: h, visits: 0, orders: 0 });
  }

  const itemStatsMap = new Map();

  const ensureItemStat = (itemKey) => {
    if (!itemStatsMap.has(itemKey)) {
      const meta = itemMetaById.get(itemKey) ?? {
        itemId: itemKey,
        name: itemKey,
        categoryId: 'cardapio',
        categoryName: 'Cardápio'
      };
      itemStatsMap.set(itemKey, {
        itemId: itemKey,
        name: meta.name,
        categoryId: meta.categoryId,
        categoryName: meta.categoryName,
        views: 0,
        previousViews: 0,
        selections: 0,
        previousSelections: 0
      });
    }
    return itemStatsMap.get(itemKey);
  };

  for (const rawRow of Array.isArray(rows) ? rows : []) {
    if (!rawRow || typeof rawRow !== 'object') continue;
    const rawDate = String(rawRow.metric_date ?? rawRow.metricDate ?? '').slice(0, 10);
    if (!ISO_DATE_ONLY_PATTERN.test(rawDate)) continue;

    const isCurrent = rawDate >= currentStartIso && rawDate <= todayIso;
    const isPrevious = rawDate >= previousStartIso && rawDate <= previousEndIso;
    if (!isCurrent && !isPrevious) continue;

    const metricName = String(rawRow.metric_name ?? rawRow.metricName ?? '');
    const countVal = Math.max(0, Number(rawRow.count_value ?? rawRow.countValue ?? 0) || 0);
    const centsVal = Math.max(0, Number(rawRow.estimated_cents ?? rawRow.estimatedCents ?? 0) || 0);
    const hourVal = Number(rawRow.metric_hour ?? rawRow.metricHour ?? 0);
    const itemKey = String(rawRow.item_key ?? rawRow.itemKey ?? '').trim();

    if (metricName === 'visit') {
      if (isCurrent) {
        visits += countVal;
        if (dayMap.has(rawDate)) {
          dayMap.get(rawDate).visits += countVal;
        }
        if (Number.isInteger(hourVal) && hourMap.has(hourVal)) {
          hourMap.get(hourVal).visits += countVal;
        }
      } else if (isPrevious) {
        previousVisits += countVal;
      }
    } else if (metricName === 'whatsapp_order') {
      if (isCurrent) {
        orders += countVal;
        estimatedCents += centsVal;
        if (dayMap.has(rawDate)) {
          dayMap.get(rawDate).orders += countVal;
        }
        if (Number.isInteger(hourVal) && hourMap.has(hourVal)) {
          hourMap.get(hourVal).orders += countVal;
        }
      } else if (isPrevious) {
        previousOrders += countVal;
        previousEstimatedCents += centsVal;
      }
    } else if (metricName === 'item_view' && itemKey) {
      const stat = ensureItemStat(itemKey);
      if (isCurrent) {
        stat.views += countVal;
      } else if (isPrevious) {
        stat.previousViews += countVal;
      }
    } else if (metricName === 'item_select' && itemKey) {
      const stat = ensureItemStat(itemKey);
      if (isCurrent) {
        stat.selections += countVal;
      } else if (isPrevious) {
        stat.previousSelections += countVal;
      }
    }
  }

  const conversionPercent =
    visits > 0 ? Math.round((orders / visits) * 1000) / 10 : 0;
  const previousConversionPercent =
    previousVisits > 0 ? Math.round((previousOrders / previousVisits) * 1000) / 10 : 0;

  const topItems = [...itemStatsMap.values()]
    .filter((entry) => entry.views > 0 || entry.selections > 0 || entry.previousSelections > 0)
    .map((entry) => {
      const deltaPercent =
        entry.previousSelections > 0
          ? Math.round(
              ((entry.selections - entry.previousSelections) / entry.previousSelections) * 1000
            ) / 10
          : null;
      return {
        itemId: entry.itemId,
        name: entry.name,
        categoryName: entry.categoryName,
        views: entry.views,
        selections: entry.selections,
        previousSelections: entry.previousSelections,
        deltaPercent
      };
    })
    .sort((a, b) => {
      if (b.selections !== a.selections) return b.selections - a.selections;
      if (b.views !== a.views) return b.views - a.views;
      return a.name.localeCompare(b.name, 'pt-BR');
    })
    .slice(0, 10);

  const categorySelectionsMap = new Map();
  for (const entry of itemStatsMap.values()) {
    if (entry.selections <= 0) continue;
    const existing = categorySelectionsMap.get(entry.categoryId) ?? {
      categoryId: entry.categoryId,
      name: entry.categoryName,
      selections: 0
    };
    existing.selections += entry.selections;
    categorySelectionsMap.set(entry.categoryId, existing);
  }

  const topCategories = [...categorySelectionsMap.values()]
    .sort((a, b) => {
      if (b.selections !== a.selections) return b.selections - a.selections;
      return a.name.localeCompare(b.name, 'pt-BR');
    })
    .slice(0, 6);

  const byDay = [...dayMap.values()];
  const byHour = [...hourMap.values()];

  const highlights = [];

  if (topItems.length > 0 && topItems[0].selections > 0) {
    const leader = topItems[0];
    if (leader.previousSelections > 0 && leader.deltaPercent !== null) {
      const roundedDelta = Math.round(Math.abs(leader.deltaPercent));
      if (roundedDelta === 0) {
        highlights.push(
          `${leader.name} foi o item mais escolhido ${periodLabel}, mantendo o mesmo ritmo ${previousLabel}.`
        );
      } else if (leader.deltaPercent > 0) {
        highlights.push(
          `${leader.name} foi o item mais escolhido ${periodLabel}, ${roundedDelta}% a mais que ${previousLabel}.`
        );
      } else {
        highlights.push(
          `${leader.name} foi o item mais escolhido ${periodLabel}, ${roundedDelta}% a menos que ${previousLabel}.`
        );
      }
    } else {
      highlights.push(
        `Esta semana o item mais pedido foi ${leader.name}, com ${leader.selections} ${leader.selections === 1 ? 'escolha' : 'escolhas'}.`
      );
    }
  } else if (topItems.length > 0 && topItems[0].views > 0) {
    highlights.push(
      `${topItems[0].name} foi o item mais visto ${periodLabel} (${topItems[0].views} visualizações).`
    );
  }

  // Peak 2-hour window for orders or visits
  let bestWindowStart = -1;
  let bestWindowOrders = 0;
  let bestWindowVisits = 0;
  for (let h = 0; h < 23; h += 1) {
    const h1 = hourMap.get(h);
    const h2 = hourMap.get(h + 1);
    const sumOrders = (h1?.orders ?? 0) + (h2?.orders ?? 0);
    const sumVisits = (h1?.visits ?? 0) + (h2?.visits ?? 0);
    if (
      sumOrders > bestWindowOrders ||
      (sumOrders === bestWindowOrders && sumVisits > bestWindowVisits)
    ) {
      bestWindowOrders = sumOrders;
      bestWindowVisits = sumVisits;
      bestWindowStart = h;
    }
  }

  if (bestWindowStart >= 0 && bestWindowOrders > 0) {
    highlights.push(
      `Seus pedidos se concentram entre ${bestWindowStart}h e ${bestWindowStart + 2}h.`
    );
  } else if (bestWindowStart >= 0 && bestWindowVisits > 0) {
    highlights.push(
      `Seus acessos se concentram entre ${bestWindowStart}h e ${bestWindowStart + 2}h.`
    );
  }

  if (visits > 0 && previousVisits > 0) {
    const visitDelta = Math.round(((visits - previousVisits) / previousVisits) * 100);
    if (visitDelta > 0) {
      highlights.push(
        `As visitas cresceram ${visitDelta}% ${periodLabel} em relação ao período anterior.`
      );
    }
  }

  const likes = summarizeItemLikes(likeRows, itemMetaById);
  if (likes.items.length > 0) {
    const favorite = likes.items[0];
    highlights.push(
      `${favorite.name} é o item mais curtido da vitrine, com ${favorite.likes} ${favorite.likes === 1 ? 'curtida' : 'curtidas'}.`
    );
  }

  if (highlights.length === 0) {
    highlights.push(
      'Ainda não há eventos registrados neste período. Divulgue o link da sua vitrine para acompanhar visitas e pedidos aqui.'
    );
  }

  return {
    siteId,
    period: validPeriod,
    summary: {
      visits,
      previousVisits,
      orders,
      previousOrders,
      conversionPercent,
      previousConversionPercent,
      estimatedCents,
      previousEstimatedCents
    },
    topItems,
    topCategories,
    likes,
    byDay,
    byHour,
    highlights
  };
}

