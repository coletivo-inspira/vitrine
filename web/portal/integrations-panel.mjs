/**
 * Painel de integrações externas (iFood, 99Food e espaço extensível para Open Delivery/PDVs)
 * e importador assistido sem OAuth com tela de revisão (diff acessível) antes de aplicar ao rascunho.
 * Zero innerHTML, zero estilos/scripts inline (CSP estrita). Nunca publica automaticamente.
 */
import { DELIVERY_PLATFORMS, normalizeDeliveryPlatformUrl } from '../assets/delivery.mjs';
import {
  DIFF_STATUS_LABELS,
  applyAssistedImportToDraft,
  buildAssistedImportDiff,
  parseAssistedCatalogInput,
  summarizeImportDecisions,
  validateAssistedRow
} from './assisted-catalog-import.mjs';

const DATE_FMT = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Sao_Paulo'
});

const STATUS_BADGE = Object.freeze({
  disconnected: { label: 'Desconectado', className: 'is-off' },
  assisted: { label: 'Modo assistido', className: 'is-assisted' },
  pending_authorization: { label: 'Aguardando autorização', className: 'is-pending' },
  connected: { label: 'Conectado', className: 'is-connected' },
  reconnect_required: { label: 'Reconexão necessária', className: 'is-pending' },
  error: { label: 'Erro', className: 'is-error' },
  soon: { label: 'Em preparação', className: 'is-soon' }
});

const MATCH_TYPE_LABELS = Object.freeze({
  external_id: 'Casado por ID externo',
  category_name: 'Casado por categoria e nome',
  none: 'Item novo',
  duplicate: 'Duplicado no arquivo'
});

const PUBLISH_NOTICE = 'Rascunho atualizado. A vitrine publicada continua intacta até você clicar em Publicar.';

const UNAVAILABLE_CODES = new Set([
  'INTEGRATION_NOT_LIVE',
  'PROVIDER_DISABLED',
  'NOT_HOMOLOGATED',
  'UNCONFIGURED',
  'unconfigured',
  'NOT_IMPLEMENTED',
  'ENDPOINT_NOT_FOUND'
]);

const panelState = {
  container: null,
  doc: null,
  siteId: null,
  platformIdPrefix: 'delivery-platform',
  getContent: () => null,
  onChange: () => {},
  getSiteId: () => null,
  apiFetch: null,
  platformDrafts: {},
  connectors: {},
  oauthInputs: { ifoodMerchantId: '', food99ShopId: '' },
  confirmDisconnect: null,
  busyProvider: null,
  statusNotice: null,
  loadState: 'idle',
  importState: null
};

function freshImportState() {
  return {
    rawText: '',
    fileName: '',
    format: 'auto',
    defaultProvider: 'ifood',
    parsed: null,
    invalidRows: [],
    diff: null,
    decisions: {},
    filter: 'all',
    notice: null
  };
}

function el(doc, tag, attrs = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'className') node.className = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) {
    if (child !== undefined && child !== null && child !== false) {
      node.append(typeof child === 'string' ? doc.createTextNode(child) : child);
    }
  }
  return node;
}

function formatDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : DATE_FMT.format(date).replace(', ', ' às ');
}

function safeHttpsExternalUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Lê `draft.deliveryPlatforms[platformId]` aceitando string HTTPS legada ou objeto Contrato B.
 */
export function readDeliveryPlatformEntry(raw) {
  if (typeof raw === 'string') {
    return { storeUrl: raw, enabled: false, checkoutMode: 'assisted_handoff', preferredForCheckout: false };
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return {
      storeUrl: typeof raw.storeUrl === 'string' ? raw.storeUrl : '',
      enabled: raw.enabled === true,
      checkoutMode: raw.checkoutMode === 'direct_cart' ? 'direct_cart' : 'assisted_handoff',
      preferredForCheckout: raw.preferredForCheckout === true
    };
  }
  return { storeUrl: '', enabled: false, checkoutMode: 'assisted_handoff', preferredForCheckout: false };
}

/**
 * Aplica o Contrato B em `draft.deliveryPlatforms`:
 * - Redirecionamento desligado: grava apenas string HTTPS pura (`url`).
 * - Redirecionamento ligado: grava `{ storeUrl, enabled: true, checkoutMode: 'assisted_handoff', preferredForCheckout? }`.
 */
export function writeDeliveryPlatformEntry(draft, platformId, { url, enabled = false, preferredForCheckout = false } = {}) {
  if (!draft || typeof draft !== 'object') return;
  const cleanUrl = url ? normalizeDeliveryPlatformUrl(platformId, url) : null;
  const next = { ...(draft.deliveryPlatforms && typeof draft.deliveryPlatforms === 'object' && !Array.isArray(draft.deliveryPlatforms) ? draft.deliveryPlatforms : {}) };

  if (!cleanUrl) {
    delete next[platformId];
  } else if (enabled) {
    const obj = {
      storeUrl: cleanUrl,
      enabled: true,
      checkoutMode: 'assisted_handoff'
    };
    if (preferredForCheckout) {
      obj.preferredForCheckout = true;
      for (const other of DELIVERY_PLATFORMS) {
        if (other.id === platformId) continue;
        const otherEntry = readDeliveryPlatformEntry(next[other.id]);
        if (otherEntry.enabled && otherEntry.preferredForCheckout) {
          const otherValid = normalizeDeliveryPlatformUrl(other.id, otherEntry.storeUrl);
          if (otherValid) {
            next[other.id] = {
              storeUrl: otherValid,
              enabled: true,
              checkoutMode: 'assisted_handoff'
            };
          }
        }
      }
    }
    next[platformId] = obj;
  } else {
    next[platformId] = cleanUrl;
  }

  if (Object.keys(next).length > 0) draft.deliveryPlatforms = next;
  else delete draft.deliveryPlatforms;
}

function defaultDecisionsForDiff(diff) {
  const decisions = {};
  for (const entry of diff?.entries || []) {
    if (entry.status === 'new' || entry.status === 'updated') {
      decisions[entry.key] = { apply: true, confirmProtected: false };
    } else if (entry.status === 'conflict') {
      decisions[entry.key] = { apply: false, confirmProtected: false };
    }
  }
  return decisions;
}

function connectorStatusOf(provider, connectors, draft) {
  const remote = connectors?.[provider];
  if (remote && typeof remote === 'object' && remote.status) {
    return remote.status;
  }
  const entry = readDeliveryPlatformEntry(draft?.deliveryPlatforms?.[provider]);
  if (entry.storeUrl && normalizeDeliveryPlatformUrl(provider, entry.storeUrl)) {
    return 'assisted';
  }
  return 'disconnected';
}

function makeBadge(doc, statusKey, customLabel = null) {
  const info = STATUS_BADGE[statusKey] || STATUS_BADGE.disconnected;
  const label = customLabel || info.label;
  return el(doc, 'span', { className: `integration-badge ${info.className}` }, [
    el(doc, 'span', { className: 'integrations-sr-only', text: 'Estado: ' }),
    label
  ]);
}

function setFieldProblem(input, problem, message) {
  problem.textContent = message;
  problem.hidden = !message;
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
}

function renderConnectorCard(doc, platform, state, handlers) {
  const draft = state.draft ?? {};
  const remote = state.connectors?.[platform.id] ?? {};
  const status = connectorStatusOf(platform.id, state.connectors, draft);
  const entry = readDeliveryPlatformEntry(draft.deliveryPlatforms?.[platform.id]);
  const uiDraft = state.platformDrafts?.[platform.id] ?? {};
  const currentUrlValue = uiDraft.storeUrl !== undefined ? uiDraft.storeUrl : entry.storeUrl;
  const redirectEnabled = uiDraft.enabled !== undefined ? uiDraft.enabled : entry.enabled;
  const preferred = uiDraft.preferredForCheckout !== undefined ? uiDraft.preferredForCheckout : entry.preferredForCheckout;
  const prefixBase = state.platformIdPrefix || 'delivery-platform';
  const idPrefix = `${prefixBase}-${platform.id}`;
  const problemId = `${idPrefix}-problem`;

  const card = el(doc, 'article', {
    className: `integration-card${status === 'error' ? ' is-error' : ''}`,
    'aria-labelledby': `${idPrefix}-title`
  });

  card.append(
    el(doc, 'div', { className: 'integration-card-head' }, [
      el(doc, 'h4', { id: `${idPrefix}-title`, className: 'integration-card-title', text: platform.label }),
      makeBadge(doc, status)
    ])
  );

  const lastSyncText = formatDate(remote.lastSyncedAt);
  const metaParts = [];
  if (lastSyncText) metaParts.push(`Última sincronização: ${lastSyncText}.`);
  else if (status === 'assisted') metaParts.push('Usando link da loja e importação assistida sem OAuth.');
  else metaParts.push(`Conecte sua loja no ${platform.label} ou use o importador assistido abaixo.`);
  card.append(el(doc, 'p', { className: 'integration-meta', text: metaParts.join(' ') }));

  if (remote.errorMessage && status === 'error') {
    card.append(el(doc, 'p', { className: 'integrations-notice is-error', role: 'alert', text: remote.errorMessage }));
  }
  if (remote.guidanceMessage) {
    card.append(el(doc, 'p', { className: 'integrations-notice', role: 'status', text: remote.guidanceMessage }));
  }

  // Controles de link e handoff (Contrato B)
  const urlInput = el(doc, 'input', {
    type: 'url',
    id: idPrefix,
    className: 'item-input',
    inputmode: 'url',
    placeholder: platform.id === 'ifood'
      ? 'https://www.ifood.com.br/delivery/...'
      : 'https://food.99app.com/...',
    'aria-describedby': problemId
  });
  urlInput.value = currentUrlValue;

  const problem = el(doc, 'span', { id: problemId, className: 'form-error-msg', hidden: true, role: 'alert' });
  const validateUrl = (rawValue) => {
    const trimmed = String(rawValue ?? '').trim();
    const valid = trimmed ? normalizeDeliveryPlatformUrl(platform.id, trimmed) : null;
    setFieldProblem(
      urlInput,
      problem,
      trimmed && !valid
        ? `Use o link da sua loja no ${platform.label} (https://, domínio ${platform.domain}). Enquanto isso, o link não é salvo.`
        : ''
    );
    return valid;
  };
  const validNow = validateUrl(currentUrlValue);

  const enableId = `${idPrefix}-redirect-enabled`;
  const enableCheckbox = el(doc, 'input', { type: 'checkbox', id: enableId });
  enableCheckbox.checked = Boolean(redirectEnabled);
  enableCheckbox.disabled = !validNow;

  const prefId = `${idPrefix}-preferred`;
  const prefCheckbox = el(doc, 'input', { type: 'checkbox', id: prefId });
  prefCheckbox.checked = Boolean(redirectEnabled && preferred);
  prefCheckbox.disabled = !validNow || !redirectEnabled;

  urlInput.addEventListener('input', () => {
    const valid = validateUrl(urlInput.value);
    enableCheckbox.disabled = !valid;
    prefCheckbox.disabled = !valid || !enableCheckbox.checked;
    if (!valid) {
      prefCheckbox.checked = false;
    }
    handlers?.onPlatformChange?.(platform.id, {
      storeUrl: urlInput.value,
      enabled: Boolean(valid && enableCheckbox.checked),
      preferredForCheckout: Boolean(valid && enableCheckbox.checked && prefCheckbox.checked)
    });
  });

  enableCheckbox.addEventListener('change', () => {
    const valid = validateUrl(urlInput.value);
    const nextEnabled = Boolean(valid && enableCheckbox.checked);
    prefCheckbox.disabled = !nextEnabled;
    if (!nextEnabled) prefCheckbox.checked = false;
    handlers?.onPlatformChange?.(platform.id, {
      storeUrl: urlInput.value,
      enabled: nextEnabled,
      preferredForCheckout: Boolean(nextEnabled && prefCheckbox.checked)
    }, { rerender: true });
  });

  prefCheckbox.addEventListener('change', () => {
    const valid = validateUrl(urlInput.value);
    handlers?.onPlatformChange?.(platform.id, {
      storeUrl: urlInput.value,
      enabled: Boolean(valid && enableCheckbox.checked),
      preferredForCheckout: Boolean(valid && enableCheckbox.checked && prefCheckbox.checked)
    }, { rerender: true });
  });

  card.append(
    el(doc, 'div', { className: 'integration-field' }, [
      el(doc, 'label', { className: 'integration-label', for: idPrefix, text: `Loja no ${platform.label}` }),
      urlInput,
      problem
    ]),
    el(doc, 'div', { className: 'integration-toggle-group' }, [
      el(doc, 'label', { className: 'integration-checkbox-row', for: enableId }, [
        enableCheckbox,
        el(doc, 'span', { text: 'Ativar redirecionamento no botão Avançar' })
      ]),
      el(doc, 'label', { className: 'integration-checkbox-row', for: prefId }, [
        prefCheckbox,
        el(doc, 'span', { text: `Definir ${platform.label} como destino preferencial ao avançar` })
      ])
    ])
  );

  // Fluxo guiado de conexão oficial (userCode iFood / app_shop_id 99Food)
  const oauthBox = el(doc, 'div', { className: 'integration-oauth-box' });
  const isBusy = state.busyProvider === platform.id;

  if (status === 'pending_authorization' && remote.userCode) {
    const safeUrl = safeHttpsExternalUrl(remote.verificationUrlComplete || remote.verificationUrl);
    oauthBox.append(
      el(doc, 'strong', { text: 'Autorize o acesso com o código abaixo:' }),
      el(doc, 'span', { className: 'integration-oauth-code', 'aria-label': `Código de autorização ${remote.userCode}`, text: remote.userCode }),
      el(doc, 'p', {
        className: 'integration-meta',
        text: `Abra o portal oficial do ${platform.label}, informe o código acima e volte para verificar a conexão.`
      })
    );
    const pendingActions = el(doc, 'div', { className: 'integration-actions' });
    if (safeUrl) {
      pendingActions.append(el(doc, 'a', {
        className: 'button button-small button-pill',
        href: safeUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: `Abrir portal do ${platform.label}`
      }));
    }
    const refreshBtn = el(doc, 'button', {
      type: 'button',
      className: 'button button-small button-secondary button-pill',
      text: isBusy ? 'Verificando…' : 'Verificar autorização'
    });
    refreshBtn.disabled = isBusy;
    refreshBtn.addEventListener('click', () => handlers?.onRefreshStatus?.(platform.id));
    pendingActions.append(refreshBtn);
    oauthBox.append(pendingActions);
  } else if (status === 'connected') {
    const connectedActions = el(doc, 'div', { className: 'integration-actions' });
    const syncBtn = el(doc, 'button', {
      type: 'button',
      className: 'button button-small button-pill',
      text: isBusy ? 'Sincronizando…' : 'Sincronizar catálogo'
    });
    syncBtn.disabled = isBusy;
    syncBtn.addEventListener('click', () => handlers?.onSync?.(platform.id));
    connectedActions.append(syncBtn);

    if (state.confirmDisconnect === platform.id) {
      const confirmBtn = el(doc, 'button', {
        type: 'button',
        className: 'button button-small button-pill',
        text: isBusy ? 'Desconectando…' : 'Confirmar desconexão'
      });
      confirmBtn.disabled = isBusy;
      confirmBtn.addEventListener('click', () => handlers?.onDisconnect?.(platform.id));
      const cancelBtn = el(doc, 'button', {
        type: 'button',
        className: 'button button-small button-secondary button-pill',
        text: 'Cancelar'
      });
      cancelBtn.addEventListener('click', () => handlers?.onCancelDisconnect?.());
      connectedActions.append(confirmBtn, cancelBtn);
    } else {
      const discBtn = el(doc, 'button', {
        type: 'button',
        className: 'button button-small button-secondary button-pill',
        text: 'Desconectar'
      });
      discBtn.addEventListener('click', () => handlers?.onAskDisconnect?.(platform.id));
      connectedActions.append(discBtn);
    }
    oauthBox.append(connectedActions);
  } else {
    const oauthInputId = `${idPrefix}-oauth-id`;
    const isIfood = platform.id === 'ifood';
    const input = el(doc, 'input', {
      type: 'text',
      id: oauthInputId,
      className: 'item-input',
      autocomplete: 'off',
      maxlength: 128,
      placeholder: isIfood ? 'ID da loja no iFood (opcional)' : 'Informe seu app_shop_id da 99Food'
    });
    input.value = isIfood ? (state.oauthInputs?.ifoodMerchantId ?? '') : (state.oauthInputs?.food99ShopId ?? '');
    input.addEventListener('input', () => {
      handlers?.onOauthInputChange?.(isIfood ? 'ifoodMerchantId' : 'food99ShopId', input.value);
    });

    const connectBtn = el(doc, 'button', {
      type: 'button',
      className: 'button button-small button-secondary button-pill',
      text: isBusy
        ? 'Conectando…'
        : status === 'error'
          ? 'Tentar novamente'
          : isIfood
            ? 'Conectar via código iFood'
            : 'Conectar via app_shop_id'
    });
    connectBtn.disabled = isBusy;
    connectBtn.addEventListener('click', () => handlers?.onConnect?.(platform.id));

    oauthBox.append(
      el(doc, 'div', { className: 'integration-field' }, [
        el(doc, 'label', {
          className: 'integration-label',
          for: oauthInputId,
          text: isIfood ? 'Conexão oficial iFood (userCode)' : 'Conexão oficial 99Food (app_shop_id)'
        }),
        input
      ]),
      el(doc, 'div', { className: 'integration-actions' }, [connectBtn])
    );
  }

  card.append(oauthBox);
  return card;
}

function renderExtensibleCard(doc) {
  return el(doc, 'article', {
    className: 'integration-card is-extensible',
    'aria-labelledby': 'integration-open-delivery-title'
  }, [
    el(doc, 'div', { className: 'integration-card-head' }, [
      el(doc, 'h4', { id: 'integration-open-delivery-title', className: 'integration-card-title', text: 'Outros PDVs e Open Delivery' }),
      makeBadge(doc, 'soon')
    ]),
    el(doc, 'p', {
      className: 'integration-meta',
      text: 'Arquitetura pronta para novos conectores oficiais compatíveis com Open Delivery e sistemas de PDV. Enquanto isso, importe seu cardápio pelo Importador Assistido abaixo.'
    })
  ]);
}

function renderInvalidRowsSection(doc, invalidRows, handlers) {
  if (!invalidRows.length) return null;
  const list = el(doc, 'div', { className: 'import-invalid-list' });

  invalidRows.forEach((entry, idx) => {
    const data = entry.data || {};
    const fields = [
      { key: 'categoria', label: 'Categoria', type: 'text' },
      { key: 'nome', label: 'Nome', type: 'text' },
      { key: 'preco', label: 'Preço (ex.: 29,90)', type: 'text' },
      { key: 'descricao', label: 'Descrição', type: 'text' },
      { key: 'external_id', label: 'ID externo / prato_id', type: 'text' },
      { key: 'plataforma', label: 'Plataforma (ifood ou food99)', type: 'text' },
      { key: 'tamanhos', label: 'Tamanhos (Média:29,90|Grande:39,90)', type: 'text' },
      { key: 'adicionais', label: 'Adicionais (Borda>Catupiry:9,90)', type: 'text' },
      { key: 'meio_a_meio', label: 'Meio a meio (sim ou nao)', type: 'text' },
      { key: 'ativo', label: 'Ativo (sim ou nao)', type: 'text' },
      { key: 'link_item', label: 'Link HTTPS do item', type: 'url' }
    ];

    const grid = el(doc, 'div', { className: 'import-invalid-fields' });
    const draftValues = { ...data };

    for (const field of fields) {
      const fid = `invalid-row-${entry.line}-${idx}-${field.key}`;
      const input = el(doc, 'input', {
        type: field.type,
        id: fid,
        className: 'item-input',
        value: draftValues[field.key] ?? ''
      });
      input.value = draftValues[field.key] ?? '';
      input.addEventListener('input', () => {
        draftValues[field.key] = input.value;
        handlers?.onEditInvalidRow?.(idx, field.key, input.value);
      });
      grid.append(el(doc, 'div', { className: 'integration-field' }, [
        el(doc, 'label', { className: 'integration-label', for: fid, text: field.label }),
        input
      ]));
    }

    const revalidateBtn = el(doc, 'button', {
      type: 'button',
      className: 'button button-small button-pill',
      text: 'Revalidar linha'
    });
    revalidateBtn.addEventListener('click', () => handlers?.onRevalidateInvalidRow?.(idx, draftValues));

    const discardBtn = el(doc, 'button', {
      type: 'button',
      className: 'button button-small button-secondary button-pill',
      text: 'Descartar linha'
    });
    discardBtn.addEventListener('click', () => handlers?.onDiscardInvalidRow?.(idx));

    const errorsUl = el(doc, 'ul', { className: 'import-invalid-errors' },
      (entry.errors || []).map((err) => el(doc, 'li', { text: `${err.field}: ${err.message}` }))
    );

    list.append(el(doc, 'article', {
      className: 'import-invalid-card',
      'aria-label': `Correção da linha ${entry.line}`
    }, [
      el(doc, 'strong', { text: `Linha ${entry.line} precisa de correção` }),
      errorsUl,
      grid,
      el(doc, 'div', { className: 'integration-actions' }, [revalidateBtn, discardBtn])
    ]));
  });

  return el(doc, 'section', {
    className: 'import-invalid-section',
    'aria-label': 'Linhas com erro para correção'
  }, [
    el(doc, 'strong', { text: `${invalidRows.length} linha(s) com problema — corrija e revalide antes de aplicar` }),
    list
  ]);
}

function renderDiffSection(doc, importState, handlers) {
  const diff = importState?.diff;
  if (!diff) return null;
  const decisions = importState.decisions || {};
  const filter = importState.filter || 'all';
  const summary = diff.summary;
  const decided = summarizeImportDecisions(diff, decisions);

  const card = el(doc, 'section', {
    className: 'import-diff-card',
    'aria-labelledby': 'import-diff-title'
  });

  card.append(
    el(doc, 'div', { className: 'integration-card-head' }, [
      el(doc, 'h4', { id: 'import-diff-title', className: 'integrations-subtitle', text: 'Revisão da importação (Anterior → Novo)' }),
      el(doc, 'span', { className: 'import-status-badge', text: `${decided.totalApplied} selecionado(s) para aplicar` })
    ])
  );

  card.append(el(doc, 'ul', { className: 'import-diff-summary', 'aria-label': 'Resumo da revisão' }, [
    el(doc, 'li', {}, [el(doc, 'span', { className: 'import-status-badge is-new', text: `${DIFF_STATUS_LABELS.new}: ${summary.newCount}` })]),
    el(doc, 'li', {}, [el(doc, 'span', { className: 'import-status-badge is-updated', text: `${DIFF_STATUS_LABELS.updated}: ${summary.updatedCount}` })]),
    el(doc, 'li', {}, [el(doc, 'span', { className: 'import-status-badge is-conflict', text: `${DIFF_STATUS_LABELS.conflict}: ${summary.conflictCount}` })]),
    el(doc, 'li', {}, [el(doc, 'span', { className: 'import-status-badge is-unchanged', text: `${DIFF_STATUS_LABELS.unchanged}: ${summary.unchangedCount}` })]),
    ...(summary.skippedCount > 0
      ? [el(doc, 'li', {}, [el(doc, 'span', { className: 'import-status-badge is-skipped', text: `${DIFF_STATUS_LABELS.skipped}: ${summary.skippedCount}` })])]
      : [])
  ]));

  if (diff.warnings?.length) {
    card.append(el(doc, 'div', { className: 'import-warnings-box', role: 'status' },
      diff.warnings.map((w) => el(doc, 'span', { text: `Aviso: ${w.message}` }))
    ));
  }

  const filterBar = el(doc, 'div', { className: 'import-filter-bar', role: 'group', 'aria-label': 'Filtrar itens da revisão' });
  const filters = [
    { id: 'all', label: 'Todos' },
    { id: 'new', label: 'Novos' },
    { id: 'updated', label: 'Atualizados' },
    { id: 'conflict', label: 'Conflitos protegidos' },
    { id: 'unchanged', label: 'Sem alterações' }
  ];
  for (const f of filters) {
    const chip = el(doc, 'button', {
      type: 'button',
      className: 'import-filter-chip',
      'aria-pressed': filter === f.id ? 'true' : 'false',
      text: f.label
    });
    chip.addEventListener('click', () => handlers?.onDiffFilter?.(f.id));
    filterBar.append(chip);
  }
  card.append(filterBar);

  const visibleEntries = filter === 'all'
    ? diff.entries
    : diff.entries.filter((entry) => entry.status === filter);

  const list = el(doc, 'ul', { className: 'import-diff-list', 'aria-label': 'Lista de alterações propostas' });
  if (!visibleEntries.length) {
    list.append(el(doc, 'li', { className: 'import-diff-meta', text: 'Nenhum item neste filtro.' }));
  }

  for (const entry of visibleEntries) {
    const decision = decisions[entry.key] || { apply: false, confirmProtected: false };
    const isSelectable = entry.status === 'new' || entry.status === 'updated' || entry.status === 'conflict';
    const checkId = `diff-apply-${entry.key}`;
    const checkbox = el(doc, 'input', { type: 'checkbox', id: checkId });
    checkbox.checked = Boolean(isSelectable && decision.apply);
    checkbox.disabled = !isSelectable;
    checkbox.addEventListener('change', () => handlers?.onToggleEntry?.(entry.key, checkbox.checked));

    const itemNode = el(doc, 'li', { className: `import-diff-item is-${entry.status}` });
    itemNode.append(
      el(doc, 'div', { className: 'import-diff-item-head' }, [
        el(doc, 'label', { className: 'import-diff-select', for: checkId }, [
          checkbox,
          el(doc, 'span', { text: `${entry.name} (${entry.categoryName})` })
        ]),
        el(doc, 'span', {
          className: `import-status-badge is-${entry.status}`,
          text: entry.statusLabel
        })
      ]),
      el(doc, 'p', {
        className: 'import-diff-meta',
        text: `${MATCH_TYPE_LABELS[entry.matchType] || 'Comparação concluída'}${entry.isNewCategory ? ' · Nova categoria será criada' : ''}`
      })
    );

    if (entry.changes?.length) {
      const dl = el(doc, 'dl', { className: 'import-changes-list' });
      for (const ch of entry.changes) {
        const dtChildren = [el(doc, 'span', { text: ch.label })];
        if (ch.protected) {
          dtChildren.push(el(doc, 'span', { className: 'import-protected-tag', text: 'Protegido' }));
        }
        dl.append(el(doc, 'div', { className: 'import-change-row' }, [
          el(doc, 'dt', {}, dtChildren),
          el(doc, 'dd', {}, [
            el(doc, 'span', { className: 'import-before-val', text: `Anterior: ${ch.before}` }),
            el(doc, 'span', { className: 'import-arrow', 'aria-hidden': 'true', text: '→' }),
            el(doc, 'span', { className: 'integrations-sr-only', text: ' para ' }),
            el(doc, 'span', { className: 'import-after-val', text: `Novo: ${ch.after}` })
          ])
        ]));
      }
      itemNode.append(dl);
    }

    if (entry.status === 'conflict') {
      const confirmId = `diff-confirm-protected-${entry.key}`;
      const confirmCheckbox = el(doc, 'input', { type: 'checkbox', id: confirmId });
      confirmCheckbox.checked = Boolean(decision.confirmProtected);
      confirmCheckbox.addEventListener('change', () => handlers?.onToggleConfirmProtected?.(entry.key, confirmCheckbox.checked));
      itemNode.append(el(doc, 'label', { className: 'integration-checkbox-row', for: confirmId }, [
        confirmCheckbox,
        el(doc, 'span', { text: 'Confirmar substituição dos campos protegidos deste item' })
      ]));
    }

    list.append(itemNode);
  }
  card.append(list);

  const cancelBtn = el(doc, 'button', {
    type: 'button',
    className: 'button button-small button-secondary button-pill',
    text: 'Cancelar'
  });
  cancelBtn.addEventListener('click', () => handlers?.onCancelImport?.());

  const applyBtn = el(doc, 'button', {
    type: 'button',
    className: 'button button-small button-pill',
    text: 'Aplicar ao rascunho'
  });
  applyBtn.disabled = decided.totalApplied === 0;
  applyBtn.addEventListener('click', () => handlers?.onApplyImport?.());

  card.append(el(doc, 'div', { className: 'import-diff-footer' }, [
    el(doc, 'span', {
      className: 'integration-meta',
      text: 'Nada é publicado automaticamente. Revise antes de aplicar ao rascunho.'
    }),
    el(doc, 'div', { className: 'integration-actions' }, [cancelBtn, applyBtn])
  ]));

  return card;
}

function renderAssistedImporter(doc, importState, handlers) {
  const st = importState || freshImportState();
  const card = el(doc, 'section', {
    className: 'assisted-import-card',
    'aria-labelledby': 'assisted-import-title'
  });

  card.append(
    el(doc, 'div', { className: 'integration-card-head' }, [
      el(doc, 'h4', { id: 'assisted-import-title', className: 'integrations-subtitle', text: 'Importador assistido (sem OAuth)' }),
      makeBadge(doc, 'assisted', 'Disponível agora')
    ]),
    el(doc, 'p', {
      className: 'integration-meta',
      text: 'Envie um arquivo JSON (iFood, 99Food ou Vitrine) ou planilha CSV/TSV com colunas categoria, nome, descricao, preco, ativo, external_id, plataforma, tamanhos, adicionais, meio_a_meio e link_item.'
    })
  );

  if (st.notice) {
    card.append(el(doc, 'p', {
      className: `integrations-notice${st.notice.tone === 'error' ? ' is-error' : st.notice.tone === 'success' ? ' is-success' : ''}`,
      role: st.notice.tone === 'error' ? 'alert' : 'status',
      text: st.notice.text
    }));
  }

  const providerSelect = el(doc, 'select', { id: 'assisted-import-provider', className: 'select-styled' }, [
    el(doc, 'option', { value: 'ifood', text: 'iFood' }),
    el(doc, 'option', { value: 'food99', text: '99Food' })
  ]);
  providerSelect.value = st.defaultProvider || 'ifood';
  providerSelect.addEventListener('change', () => handlers?.onImportMetaChange?.({ defaultProvider: providerSelect.value }));

  const formatSelect = el(doc, 'select', { id: 'assisted-import-format', className: 'select-styled' }, [
    el(doc, 'option', { value: 'auto', text: 'Detectar automaticamente' }),
    el(doc, 'option', { value: 'json', text: 'JSON estruturado' }),
    el(doc, 'option', { value: 'csv', text: 'CSV / planilha (; ou ,)' }),
    el(doc, 'option', { value: 'tsv', text: 'TSV (cola de planilha)' })
  ]);
  formatSelect.value = st.format || 'auto';
  formatSelect.addEventListener('change', () => handlers?.onImportMetaChange?.({ format: formatSelect.value }));

  const fileInput = el(doc, 'input', {
    type: 'file',
    id: 'assisted-import-file',
    className: 'integration-file-input',
    accept: '.json,.csv,.tsv,application/json,text/csv,text/tab-separated-values'
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) handlers?.onImportFile?.(file);
  });

  const textarea = el(doc, 'textarea', {
    id: 'assisted-import-textarea',
    className: 'integrations-textarea',
    rows: 6,
    placeholder: 'categoria;nome;descricao;preco;ativo;external_id;plataforma;tamanhos;adicionais;meio_a_meio;link_item'
  });
  textarea.value = st.rawText || '';
  textarea.addEventListener('input', () => handlers?.onImportMetaChange?.({ rawText: textarea.value }, { rerender: false }));

  const parseBtn = el(doc, 'button', {
    type: 'button',
    className: 'button button-small button-pill',
    text: 'Analisar e revisar catálogo'
  });
  parseBtn.addEventListener('click', () => handlers?.onAnalyzeImport?.(textarea.value));

  const clearBtn = el(doc, 'button', {
    type: 'button',
    className: 'button button-small button-secondary button-pill',
    text: 'Limpar'
  });
  clearBtn.addEventListener('click', () => handlers?.onCancelImport?.());

  card.append(
    el(doc, 'div', { className: 'integration-form-row' }, [
      el(doc, 'div', { className: 'integration-field' }, [
        el(doc, 'label', { className: 'integration-label', for: 'assisted-import-provider', text: 'Plataforma padrão' }),
        providerSelect
      ]),
      el(doc, 'div', { className: 'integration-field' }, [
        el(doc, 'label', { className: 'integration-label', for: 'assisted-import-format', text: 'Formato' }),
        formatSelect
      ])
    ]),
    el(doc, 'div', { className: 'integration-file-row' }, [
      fileInput,
      el(doc, 'label', { className: 'integration-file-label', for: 'assisted-import-file', text: 'Selecionar arquivo .json ou .csv' }),
      st.fileName ? el(doc, 'span', { className: 'integration-meta', text: `Arquivo: ${st.fileName}` }) : null
    ]),
    el(doc, 'div', { className: 'integration-field' }, [
      el(doc, 'label', { className: 'integration-label', for: 'assisted-import-textarea', text: 'Ou cole o JSON / linhas da planilha aqui' }),
      textarea
    ]),
    el(doc, 'div', { className: 'integration-actions' }, [parseBtn, clearBtn])
  );

  const invalidSection = renderInvalidRowsSection(doc, st.invalidRows || [], handlers);
  const diffSection = renderDiffSection(doc, st, handlers);
  if (invalidSection) card.append(invalidSection);
  if (diffSection) card.append(diffSection);

  return card;
}

/**
 * Renderiza a seção completa de integrações externas e importação assistida em `container`.
 */
export function renderIntegrationsSection(container, options = {}, doc = globalThis.document) {
  if (!container || !doc) return null;
  const state = options.state ?? options;
  const handlers = options.handlers ?? {};

  const root = el(doc, 'section', {
    className: 'integrations-panel',
    'aria-labelledby': 'integrations-section-title'
  });

  root.append(
    el(doc, 'div', { className: 'integrations-header' }, [
      el(doc, 'h3', { id: 'integrations-section-title', className: 'integrations-title', text: 'Integrações e importação assistida' }),
      el(doc, 'p', {
        className: 'integration-meta',
        text: 'Conecte sua loja no iFood ou na 99Food, ative o redirecionamento assistido no botão Avançar ou importe o catálogo por arquivo/cola.'
      })
    ])
  );

  if (state.statusNotice) {
    root.append(el(doc, 'p', {
      className: `integrations-notice${state.statusNotice.tone === 'error' ? ' is-error' : state.statusNotice.tone === 'success' ? ' is-success' : ''}`,
      role: state.statusNotice.tone === 'error' ? 'alert' : 'status',
      text: state.statusNotice.text
    }));
  }

  const grid = el(doc, 'div', { className: 'integrations-grid' }, [
    ...DELIVERY_PLATFORMS.map((platform) => renderConnectorCard(doc, platform, state, handlers)),
    renderExtensibleCard(doc)
  ]);

  root.append(grid, renderAssistedImporter(doc, state.importState, handlers));
  container.replaceChildren(root);
  return root;
}

async function callIntegrationsApi(path, init = {}) {
  const fetchFn = panelState.apiFetch;
  if (typeof fetchFn !== 'function') {
    const err = new Error('Integração oficial indisponível neste ambiente. Use o Importador Assistido abaixo.');
    err.code = 'UNCONFIGURED';
    throw err;
  }
  const response = await fetchFn(path, {
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers || {})
    }
  });
  if (response && typeof response.json === 'function' && 'ok' in response) {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload?.error?.message || `Falha na integração (${response.status}).`);
      error.status = response.status;
      error.code = payload?.error?.code;
      throw error;
    }
    return payload;
  }
  return response ?? {};
}

function rebuildDiffWithInvalidPreserved() {
  const st = panelState.importState;
  const draft = panelState.getContent();
  if (!st || !draft) return;
  const validRows = st.parsed?.validRows || [];
  const nextDiff = buildAssistedImportDiff(draft, {
    provider: st.parsed?.provider || st.defaultProvider,
    validRows,
    warnings: st.parsed?.warnings || []
  });
  const prevDecisions = st.decisions || {};
  const nextDecisions = defaultDecisionsForDiff(nextDiff);
  for (const entry of nextDiff.entries) {
    if (prevDecisions[entry.key]) nextDecisions[entry.key] = prevDecisions[entry.key];
  }
  st.diff = nextDiff;
  st.decisions = nextDecisions;
}

function draw() {
  if (!panelState.container || !panelState.doc) return;
  renderIntegrationsSection(panelState.container, {
    state: {
      draft: panelState.getContent(),
      connectors: panelState.connectors,
      platformDrafts: panelState.platformDrafts,
      platformIdPrefix: panelState.platformIdPrefix,
      oauthInputs: panelState.oauthInputs,
      confirmDisconnect: panelState.confirmDisconnect,
      busyProvider: panelState.busyProvider,
      statusNotice: panelState.statusNotice,
      importState: panelState.importState
    },
    handlers: {
      onPlatformChange: (platformId, patch, { rerender = false } = {}) => {
        const draft = panelState.getContent();
        if (!draft) return;
        panelState.platformDrafts[platformId] = { ...patch };
        writeDeliveryPlatformEntry(draft, platformId, {
          url: patch.storeUrl,
          enabled: patch.enabled,
          preferredForCheckout: patch.preferredForCheckout
        });
        if (patch.preferredForCheckout && patch.enabled) {
          for (const other of DELIVERY_PLATFORMS) {
            if (other.id !== platformId && panelState.platformDrafts[other.id]) {
              panelState.platformDrafts[other.id].preferredForCheckout = false;
            }
          }
        }
        panelState.onChange();
        if (rerender) draw();
      },
      onOauthInputChange: (key, value) => {
        panelState.oauthInputs[key] = value;
      },
      onConnect: async (provider) => {
        const siteId = panelState.getSiteId?.();
        if (!siteId || typeof panelState.apiFetch !== 'function') {
          panelState.connectors[provider] = {
            ...(panelState.connectors[provider] || {}),
            status: 'assisted',
            guidanceMessage: 'A conexão oficial requer vitrine salva e ambiente homologado. Use o Importador Assistido abaixo agora mesmo.'
          };
          draw();
          return;
        }
        panelState.busyProvider = provider;
        panelState.statusNotice = null;
        draw();
        try {
          const draft = panelState.getContent();
          const entry = readDeliveryPlatformEntry(draft?.deliveryPlatforms?.[provider]);
          const body = provider === 'ifood'
            ? {
                merchantId: panelState.oauthInputs.ifoodMerchantId.trim() || undefined,
                storeUrl: normalizeDeliveryPlatformUrl(provider, entry.storeUrl) || undefined
              }
            : {
                app_shop_id: panelState.oauthInputs.food99ShopId.trim() || undefined,
                storeUrl: normalizeDeliveryPlatformUrl(provider, entry.storeUrl) || undefined
              };
          const res = await callIntegrationsApi(
            `/api/sites/${encodeURIComponent(siteId)}/integrations/${provider}/connect`,
            { method: 'POST', body: JSON.stringify(body) }
          );
          panelState.connectors[provider] = {
            status: res.status || (res.userCode ? 'pending_authorization' : 'connected'),
            userCode: res.userCode || res.authorization?.userCode || null,
            verificationUrl: res.verificationUrl || res.authorization?.verificationUrl || null,
            verificationUrlComplete: res.verificationUrlComplete || res.authorization?.verificationUrlComplete || null,
            lastSyncedAt: res.lastSyncedAt || null,
            guidanceMessage: res.message || null,
            errorMessage: null
          };
        } catch (error) {
          const unavailable = error.status === 404 || error.status === 501 || error.status === 503 || UNAVAILABLE_CODES.has(error.code);
          panelState.connectors[provider] = {
            ...(panelState.connectors[provider] || {}),
            status: unavailable ? 'assisted' : 'error',
            errorMessage: unavailable ? null : (error.message || 'Não foi possível iniciar a conexão agora.'),
            guidanceMessage: unavailable
              ? 'Homologação oficial ainda pendente neste ambiente. Use o Importador Assistido abaixo para importar o catálogo agora.'
              : null
          };
        }
        panelState.busyProvider = null;
        draw();
      },
      onRefreshStatus: async (provider) => {
        const siteId = panelState.getSiteId?.();
        if (!siteId || typeof panelState.apiFetch !== 'function') return;
        panelState.busyProvider = provider;
        draw();
        try {
          const res = await callIntegrationsApi(`/api/sites/${encodeURIComponent(siteId)}/integrations`);
          const list = Array.isArray(res?.integrations) ? res.integrations : [];
          for (const item of list) {
            if (item?.provider) {
              panelState.connectors[item.provider] = {
                ...(panelState.connectors[item.provider] || {}),
                ...item
              };
            }
          }
        } catch (error) {
          panelState.connectors[provider] = {
            ...(panelState.connectors[provider] || {}),
            status: 'error',
            errorMessage: error.message || 'Não foi possível verificar o status agora.'
          };
        }
        panelState.busyProvider = null;
        draw();
      },
      onSync: async (provider) => {
        const siteId = panelState.getSiteId?.();
        if (!siteId || typeof panelState.apiFetch !== 'function') return;
        panelState.busyProvider = provider;
        draw();
        try {
          const res = await callIntegrationsApi(
            `/api/sites/${encodeURIComponent(siteId)}/integrations/${provider}/sync`,
            { method: 'POST', body: '{}' }
          );
          panelState.connectors[provider] = {
            ...(panelState.connectors[provider] || {}),
            status: res.status || 'connected',
            lastSyncedAt: res.lastSyncedAt || new Date().toISOString(),
            errorMessage: null
          };
          panelState.statusNotice = { tone: 'success', text: res.message || 'Sincronização solicitada. Revise as alterações antes de publicar.' };
        } catch (error) {
          panelState.connectors[provider] = {
            ...(panelState.connectors[provider] || {}),
            status: 'error',
            errorMessage: error.message || 'Falha ao sincronizar catálogo.'
          };
        }
        panelState.busyProvider = null;
        draw();
      },
      onAskDisconnect: (provider) => {
        panelState.confirmDisconnect = provider;
        draw();
      },
      onCancelDisconnect: () => {
        panelState.confirmDisconnect = null;
        draw();
      },
      onDisconnect: async (provider) => {
        const siteId = panelState.getSiteId?.();
        if (!siteId || typeof panelState.apiFetch !== 'function') return;
        panelState.busyProvider = provider;
        draw();
        try {
          await callIntegrationsApi(
            `/api/sites/${encodeURIComponent(siteId)}/integrations/${provider}/disconnect`,
            { method: 'POST', body: '{}' }
          );
          panelState.connectors[provider] = { status: 'disconnected', lastSyncedAt: null, errorMessage: null };
          panelState.statusNotice = { tone: 'info', text: 'Integração desconectada. Os links manuais continuam salvos no rascunho.' };
        } catch (error) {
          panelState.connectors[provider] = {
            ...(panelState.connectors[provider] || {}),
            status: 'error',
            errorMessage: error.message || 'Não foi possível desconectar agora.'
          };
        }
        panelState.busyProvider = null;
        panelState.confirmDisconnect = null;
        draw();
      },
      onImportMetaChange: (patch, { rerender = false } = {}) => {
        panelState.importState = { ...(panelState.importState || freshImportState()), ...patch };
        if (rerender) draw();
      },
      onImportFile: async (file) => {
        const st = panelState.importState || freshImportState();
        st.fileName = file.name || 'arquivo';
        try {
          st.rawText = typeof file.text === 'function' ? await file.text() : '';
          st.notice = { tone: 'info', text: `Arquivo "${st.fileName}" carregado. Clique em "Analisar e revisar catálogo".` };
        } catch {
          st.notice = { tone: 'error', text: 'Não foi possível ler o arquivo selecionado.' };
        }
        panelState.importState = st;
        draw();
      },
      onAnalyzeImport: (text) => {
        const draft = panelState.getContent();
        if (!draft) return;
        const st = panelState.importState || freshImportState();
        st.rawText = text;
        const parsed = parseAssistedCatalogInput(text, {
          format: st.format,
          defaultProvider: st.defaultProvider,
          catalogType: draft.catalogType || 'products'
        });
        st.parsed = parsed;
        st.invalidRows = parsed.invalidRows.map((row) => ({ ...row, data: { ...row.data } }));
        if (parsed.validRows.length > 0) {
          st.diff = buildAssistedImportDiff(draft, parsed);
          st.decisions = defaultDecisionsForDiff(st.diff);
          st.filter = 'all';
          st.notice = parsed.invalidRows.length > 0
            ? { tone: 'info', text: `${parsed.validRows.length} item(ns) pronto(s) para revisão e ${parsed.invalidRows.length} linha(s) para corrigir.` }
            : { tone: 'success', text: `${parsed.validRows.length} item(ns) analisado(s). Revise as diferenças abaixo antes de aplicar.` };
        } else {
          st.diff = null;
          st.decisions = {};
          const firstError = parsed.errors?.[0]?.message || 'Nenhuma linha válida encontrada.';
          st.notice = { tone: 'error', text: firstError };
        }
        panelState.importState = st;
        draw();
      },
      onEditInvalidRow: (idx, field, value) => {
        const row = panelState.importState?.invalidRows?.[idx];
        if (row?.data) row.data[field] = value;
      },
      onRevalidateInvalidRow: (idx, draftValues) => {
        const st = panelState.importState;
        const draft = panelState.getContent();
        if (!st || !draft) return;
        const entry = st.invalidRows[idx];
        if (!entry) return;
        const res = validateAssistedRow({ ...draftValues, line: entry.line }, idx, {
          defaultProvider: st.defaultProvider,
          catalogType: draft.catalogType || 'products'
        });
        if (!res.ok) {
          st.invalidRows[idx] = { line: res.line, errors: res.errors, data: res.raw };
          st.notice = { tone: 'error', text: `A linha ${entry.line} ainda tem erro(s). Confira os campos destacados.` };
        } else {
          st.invalidRows.splice(idx, 1);
          if (!st.parsed) st.parsed = { provider: st.defaultProvider, validRows: [], warnings: [] };
          st.parsed.validRows.push(res.item);
          rebuildDiffWithInvalidPreserved();
          st.notice = { tone: 'success', text: `Linha ${entry.line} corrigida e adicionada à revisão.` };
        }
        draw();
      },
      onDiscardInvalidRow: (idx) => {
        const st = panelState.importState;
        if (!st) return;
        st.invalidRows.splice(idx, 1);
        draw();
      },
      onDiffFilter: (filterId) => {
        if (!panelState.importState) return;
        panelState.importState.filter = filterId;
        draw();
      },
      onToggleEntry: (key, checked) => {
        const st = panelState.importState;
        if (!st) return;
        const prev = st.decisions[key] || { apply: false, confirmProtected: false };
        st.decisions[key] = { ...prev, apply: Boolean(checked) };
        draw();
      },
      onToggleConfirmProtected: (key, checked) => {
        const st = panelState.importState;
        if (!st) return;
        const prev = st.decisions[key] || { apply: false, confirmProtected: false };
        st.decisions[key] = { ...prev, apply: Boolean(checked || prev.apply), confirmProtected: Boolean(checked) };
        draw();
      },
      onCancelImport: () => {
        panelState.importState = freshImportState();
        panelState.importState.notice = { tone: 'info', text: 'Prévia descartada. Seu rascunho continua intacto.' };
        draw();
      },
      onApplyImport: () => {
        const st = panelState.importState;
        const draft = panelState.getContent();
        if (!st?.diff || !draft) return;
        const nextDraft = applyAssistedImportToDraft(draft, st.diff, st.decisions);
        draft.categories = nextDraft.categories;
        panelState.onChange();
        panelState.importState = freshImportState();
        panelState.importState.notice = { tone: 'success', text: PUBLISH_NOTICE };
        draw();
      }
    }
  }, panelState.doc);
}

async function loadInitialStatus(expectedSiteId) {
  if (!expectedSiteId || typeof panelState.apiFetch !== 'function') return;
  try {
    const res = await callIntegrationsApi(`/api/sites/${encodeURIComponent(expectedSiteId)}/integrations`);
    if (panelState.getSiteId?.() !== expectedSiteId) return;
    const list = Array.isArray(res?.integrations) ? res.integrations : [];
    for (const item of list) {
      if (item?.provider) {
        panelState.connectors[item.provider] = {
          ...(panelState.connectors[item.provider] || {}),
          ...item
        };
      }
    }
    draw();
  } catch {
    // Falha silenciosa na carga inicial: mantém Modo assistido disponível sem bloquear o editor.
  }
}

/**
 * Monta o painel de integrações externas e importação assistida no contêiner informado.
 */
export function mountIntegrationsPanel({
  container,
  getContent,
  onChange,
  getSiteId,
  apiFetch,
  platformIdPrefix = 'delivery-platform',
  doc = globalThis.document
} = {}) {
  if (!container || !doc) return;
  const resolvedSiteId = typeof getSiteId === 'function' ? getSiteId() : null;
  const changedContext = panelState.container !== container || panelState.siteId !== resolvedSiteId;
  Object.assign(panelState, {
    container,
    doc,
    siteId: resolvedSiteId,
    platformIdPrefix: typeof platformIdPrefix === 'string' && platformIdPrefix ? platformIdPrefix : 'delivery-platform',
    getContent: typeof getContent === 'function' ? getContent : () => null,
    onChange: typeof onChange === 'function' ? onChange : () => {},
    getSiteId: typeof getSiteId === 'function' ? getSiteId : () => null,
    apiFetch: typeof apiFetch === 'function' ? apiFetch : null
  });
  if (changedContext) {
    panelState.platformDrafts = {};
    panelState.connectors = {};
    panelState.confirmDisconnect = null;
    panelState.busyProvider = null;
    panelState.statusNotice = null;
    panelState.importState = freshImportState();
  }
  draw();
  if (changedContext && resolvedSiteId && panelState.apiFetch) {
    void loadInitialStatus(resolvedSiteId);
  }
}
