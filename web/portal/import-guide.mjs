import { readIfoodPage, deviceForGuide, pageInstructions } from './ifood-page.mjs';
import { normalizeDeliveryPlatformUrl } from '../assets/delivery.mjs';
import { readDeliveryPlatformEntry, writeDeliveryPlatformEntry } from './integrations-panel.mjs';
import { applyAssistedImportToDraft, buildAssistedImportDiff, parseAssistedCatalogInput } from './assisted-catalog-import.mjs';
import { storeCatalogPhotos } from './catalog-photos.mjs';
import { normalizeKey, applyCSVToCatalog, parseImportCatalogCSV, validateCatalogLimits } from './csv-catalog.js';

export function parseIfoodStore(value) {
  const normalized = normalizeDeliveryPlatformUrl('ifood', value);
  if (!normalized || value.includes('\\')) return null;
  const url = new URL(normalized);
  if (!['www.ifood.com.br', 'ifood.com.br'].includes(url.hostname)) return null;
  const parts = url.pathname.replace(/\/$/, '').split('/');
  if (parts.length !== 5 || parts[1] !== 'delivery') return null;
  if (![parts[2], parts[3]].every(slug => /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug))) return null;
  const merchantId = parts[4].toLowerCase();
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(merchantId)) return null;
  return { url: url.origin + parts.slice(0, 4).join('/') + '/' + merchantId, merchantId };
}

// Só extrair um endereço inequívoco. Nunca seguir links curtos ou redirecionamentos.
export function sharedIfoodStore(text) {
  const urls = text.match(/https?:\/\/\S+/gi) ?? [];
  if (urls.length !== 1) return null;
  const candidate = urls[0].replace(/[.,!;)\]]+$/, '');
  const before = text.slice(0, text.indexOf(urls[0]));
  if (before && !/[\s(]$/.test(before)) return null;
  return parseIfoodStore(candidate);
}

export function prepareIfoodLink(content, value) {
  const store = parseIfoodStore(value);
  if (!store) return null;
  const { url } = store;
  const next = structuredClone(content);
  const settings = readDeliveryPlatformEntry(content.deliveryPlatforms?.ifood);
  writeDeliveryPlatformEntry(next, 'ifood', { ...settings, url });
  return next;
}

export function previewIfoodItems(content, text) {
  const parsed = parseAssistedCatalogInput(text, { defaultProvider: 'ifood', catalogType: content.catalogType });
  const diff = buildAssistedImportDiff(content, parsed);
  const candidate = applyAssistedImportToDraft(content, diff, { applyAllNew: true, applyAllUpdated: true });
  const count = diff.entries.filter(row => ['new', 'updated'].includes(row.status)).length;
  return { candidate, count, entries: diff.entries, errors: parsed.errors.map(error => error.message) };
}

export function integrationUnavailable(error) {
  return error?.code === 'INTEGRATION_UNAVAILABLE' ||
    error?.message === 'As integrações externas não estão disponíveis neste ambiente.';
}

export function bindImportGuide(dialog, { getContent, commit, activeLimit, isOnline, uploadPhoto, fetchMenu, authorize }) {
  if (!dialog) return;
  const field = id => dialog.querySelector('#' + id);
  const source = field('import-source');
  const link = field('ifood-store-url');
  const save = field('ifood-save');
  const file = field('csv-file-input');
  const preview = field('csv-preview-container');
  const apply = field('csv-apply-btn');
  const confirm = field('import-confirm');
  const merge = dialog.querySelector('[value="merge"]');
  const isIfood = () => source.value === 'ifood';
  let raw = '';
  let version = 0;
  let candidate;
  const hideNew = field('import-hide-new');
  const photos = field('import-photos');
  const cache = new Map();
  let pending = [], controller;
  function busy(value) {
    for (const control of [source, hideNew, photos, confirm, ...dialog.querySelectorAll('#csv-modes input')]) control.disabled = value;
    apply.disabled = value;
  }

  function clearPreview() {
    version++;
    controller?.abort();
    cache.clear();
    busy(false);
    photos.checked = true;
    hideNew.checked = false;
    candidate = null;
    raw = '';
    apply.hidden = true;
    notice.textContent = "";
    apply.disabled = true;
    preview.hidden = true;
    field('import-items').replaceChildren();
    field('csv-errors-list').textContent = '';
    merge.checked = true;
    confirm.checked = false;
  }

  const profile = field('ifood-profile');
  const fetchButton = field('ifood-fetch');
  const result = field('ifood-result');
  const step = field('import-file-step');
  const notice = field('file-notice');
  const change = field('import-change-file');
  const html = () => source.value === 'ifood-html';
  const paste = field('ifood-html');
  const device = field('ifood-device');
  let guideUrl;
  device.value = deviceForGuide(navigator);
  const copyStore = field('ifood-copy-store');
  const copyResult = field('ifood-copy-result');
  const useFile = field('ifood-use-file');
  useFile.addEventListener('click', () => {
    source.value = 'ifood-file';
    reset();
    file.focus();
  });
  function showInstructions() {
    const saved = guideUrl || parseIfoodStore(readDeliveryPlatformEntry(getContent().deliveryPlatforms?.ifood).storeUrl);
    copyResult.textContent = '';
    copyStore.hidden = device.value !== 'ios' || !saved;
    copyStore.onclick = async () => {
      if (!saved) return;
      try {
        await navigator.clipboard.writeText(saved.url);
        copyResult.textContent = 'Link copiado. Abra o Safari e cole na barra de endereços.';
      } catch {
        copyResult.textContent = 'Toque e segure “Abrir perfil da loja” e escolha Copiar Link.';
      }
    };
    const steps = pageInstructions(device.value).map((instruction, index) => {
      const step = document.createElement('li');
      step.textContent = instruction;
      if (index === 0) {
        const open = document.createElement('a');
        open.href = saved?.url || 'https://www.ifood.com.br/';
        open.rel = 'noopener noreferrer';
        open.target = '_blank';
        open.textContent = saved ? 'Abrir perfil da loja ↗' : 'Encontrar minha loja no iFood ↗';
        open.className = 'button button-secondary button-pill';
        step.append(open);
      }
      return step;
    });
    field('ifood-steps').replaceChildren(...steps);
  }
  device.addEventListener('change', showInstructions);
  const assisted = () => isIfood() || source.value === 'ifood-file';

  const connect = field('ifood-connect');
  const auth = field('ifood-auth');
  const code = field('ifood-code');
  const complete = field('ifood-complete');
  let state;
  function clearAuth() {
    state = null;
    code.value = '';
    field('ifood-authorize').removeAttribute('href');
    field('ifood-instructions').textContent = '';
    auth.hidden = true;
    connect.disabled = complete.disabled = false;
  }

  function showIntegrationUnavailable() {
    connect.hidden = true;
    useFile.hidden = false;
    result.textContent = 'Loja salva. A busca automática está indisponível neste ambiente. Use uma exportação do iFood ou uma página salva. O link sozinho não importa os itens.';
    result.tabIndex = -1;
    result.focus();
  }

  async function authenticate(finishing) {
    const store = parseIfoodStore(link.value);
    if (!store || !isOnline() || !isIfood()) return;
    if (finishing && (!state || !code.value.trim())) {
      result.textContent = 'Informe o código recebido no Portal do Parceiro.';
      return;
    }
    clearPreview();
    const token = version;
    connect.disabled = complete.disabled = fetchButton.disabled = true;
    useFile.hidden = true;
    result.textContent = 'Aguardando o iFood…';
    try {
      const body = { merchantId: store.merchantId, storeUrl: store.url };
      if (finishing) Object.assign(body, { state, authorizationCode: code.value.trim() });
      const data = await authorize(finishing ? 'callback' : 'connect', body);
      if (token !== version) return;
      if (finishing) {
        clearAuth();
        fetchButton.disabled = false;
        await search();
        return;
      }
      const href = normalizeDeliveryPlatformUrl('ifood', data.verificationUrlComplete || data.verificationUrl);
      if (!href || !data.state || !data.userCode) throw new Error('O iFood não forneceu a autorização. Tente novamente.');
      state = data.state;
      result.textContent = 'Autorize o acesso no Portal do Parceiro e volte a esta janela.';
      field('ifood-instructions').textContent = 'Código para vincular a loja: ' + data.userCode;
      field('ifood-authorize').href = href;
      auth.hidden = false;
      connect.hidden = true;
      field('ifood-authorize').focus();
    } catch (error) {
      if (token !== version) return;
      clearAuth();
      if (integrationUnavailable(error)) {
        showIntegrationUnavailable();
      } else {
        connect.hidden = false;
        result.textContent = error.message;
      }
    } finally {
      if (token === version) connect.disabled = complete.disabled = fetchButton.disabled = false;
    }
  }
  connect.addEventListener('click', () => authenticate(false));
  complete.addEventListener('click', () => authenticate(true));

  function checkLink() {
    useFile.hidden = true;
    const valid = parseIfoodStore(link.value);
    const url = valid?.url;
    const saved = valid && url === parseIfoodStore(readDeliveryPlatformEntry(getContent().deliveryPlatforms?.ifood).storeUrl)?.url;
    const error = !valid && !!link.value.trim();
    link.setAttribute('aria-invalid', String(error));
    link.setCustomValidity(error ? 'Confira o link e o identificador da loja.' : '');
    connect.hidden = !saved || !isOnline();
    field('ifood-login').hidden = isOnline() && !!saved;
    field('ifood-find').hidden = Boolean(valid);
    profile.hidden = !valid;
    if (valid) profile.href = url;
    else profile.removeAttribute('href');
    save.hidden = Boolean(saved);
    save.disabled = !valid || Boolean(saved);
    save.textContent = isOnline() ? 'Confirmar loja e buscar itens' : 'Confirmar e salvar loja';
    fetchButton.hidden = !saved || !isOnline();
    fetchButton.disabled = false;
    field('ifood-check').textContent = valid
      ? (saved ? 'Loja salva.' : 'Link reconhecido. Confira se é a loja certa antes de confirmar.')
      : (error ? 'Não reconhecemos a loja. Abra o perfil no navegador e copie o endereço completo com /delivery/.' : '');
    result.textContent = !isOnline()
      ? 'Nesta prévia local, abra o perfil para conferir a loja. A busca automática exige o painel online com o iFood conectado. Para importar sem conexão, escolha “Página salva do iFood” acima.'
      : 'A busca usa a conta do iFood conectada à vitrine. Você poderá revisar os itens antes de aplicar.';
  }

  function reset() {
    clearAuth();
    clearPreview();
    file.value = '';
    paste.value = '';
    field('ifood-paste').open = false;
    field('ifood-page-help').hidden = field('ifood-paste').hidden = !html();
    change.textContent = html() ? 'Trocar página' : 'Trocar arquivo';
    if (html()) showInstructions();
    file.accept = html() ? '.html,.htm,.txt,.mhtml,.mht,.webarchive,text/html,text/plain,multipart/related,application/x-webarchive' : assisted() ? '.csv,.json,text/csv,application/json' : '.csv,text/csv';
    field('import-models').hidden = source.value !== 'csv';
    field('ifood-guide').hidden = !isIfood();
    field('csv-modes').hidden = source.value !== 'csv';
    field('import-file-label').textContent = html() ? 'Página salva ou TXT · até 25 MB' : assisted() ? 'Selecione a exportação do iFood (CSV ou JSON)' : '2. Selecione o arquivo';
    step.hidden = isIfood();
    change.hidden = isIfood();
    link.value = '';
    if (isIfood()) {
      link.value = readDeliveryPlatformEntry(getContent().deliveryPlatforms?.ifood).storeUrl || '';
      checkLink();
    }
  }

  async function search() {
    if (!isOnline() || !isIfood() || fetchButton.hidden) return;
    clearPreview();
    const token = version;
    const { merchantId } = parseIfoodStore(profile.href);
    fetchButton.disabled = true;
    connect.hidden = false;
    useFile.hidden = true;
    result.textContent = 'Buscando os itens da loja conectada…';
    try {
      const data = await fetchMenu(merchantId);
      if (token !== version) return;
      if (!Array.isArray(data?.categories)) throw new Error('O parceiro não retornou itens.');
      raw = JSON.stringify(data);
      review();
      result.textContent = 'Consulta concluída. Confira os itens abaixo.';
      field('import-review').focus();
    } catch (error) {
      if (token !== version) return;
      if (integrationUnavailable(error)) {
        showIntegrationUnavailable();
      } else {
        result.textContent = (error.message || 'Não foi possível buscar os itens.') +
          ' Confira a integração em Configurações ou escolha “Arquivo do iFood”.';
      }
    } finally {
      if (token === version) fetchButton.disabled = false;
    }
  }

  source.addEventListener('change', () => {
    guideUrl = undefined;
    reset();
  });
  field('ifood-use-page').addEventListener('click', () => {
    guideUrl = parseIfoodStore(link.value);
    source.value = 'ifood-html';
    reset();
    device.focus();
  });
  link.addEventListener('paste', event => {
    const store = sharedIfoodStore(event.clipboardData?.getData('text/plain') || '');
    if (!store) return;
    event.preventDefault();
    link.value = store.url;
    link.dispatchEvent(new Event('input', { bubbles: true }));
  });
  link.addEventListener('input', () => {
    clearAuth();
    clearPreview();
    checkLink();
  });
  save.addEventListener('click', () => {
    const next = prepareIfoodLink(getContent(), link.value);
    if (!next) return;
    commit(next, false);
    checkLink();
    if (isOnline()) void search();
    else profile.focus();
  });
  fetchButton.addEventListener('click', search);
  change.addEventListener('click', () => {
    clearPreview();
    step.hidden = false;
    file.value = '';
    file.focus();
  });

  function review() {
    const content = getContent();
    const replace = source.value === 'csv' && !merge.checked;
    let count, errors, rows, duplicates = 0;
    pending = [];
    field('import-hide-label').hidden = assisted();
    field('import-photo-label').hidden = true;
    if (assisted()) {
      const result = previewIfoodItems(content, raw);
      candidate = result.candidate;
      count = result.count;
      errors = result.errors;
      rows = result.entries.map(row => [row.statusLabel, row.categoryName, row.name, row.after?.priceCents]);
    } else {
      const result = parseImportCatalogCSV(raw, content.catalogType, content);
      duplicates = result.summary.duplicates || 0;
      const key = (cat, name) => JSON.stringify([normalizeKey(cat), normalizeKey(name)]);
      const existing = new Set(content.categories.flatMap(cat => cat.items.map(item => key(cat.name, item.name))));
      const links = new Map();
      for (const row of result.validRows) {
        const id = key(row.categoria, row.nome);
        if (hideNew.checked && !existing.has(id)) row.active = false;
        if (row.imageUrl) links.set(id, row.imageUrl);
        if (!photos.checked) delete row.imageUrl;
      }
      field('import-photo-label').hidden = !links.size;
      field('import-photo-hint').textContent = isOnline()
        ? 'Copiar fotos para a biblioteca (' + links.size + ')'
        : 'Usar links das fotos nesta prévia (' + links.size + '). Entre para salvar na biblioteca.';
      candidate = applyCSVToCatalog(content, result.validRows, replace ? 'replace' : 'merge');
      if (photos.checked) pending = candidate.categories.flatMap(cat => cat.items.filter(item =>
        item.imageUrl && links.get(key(cat.name, item.name)) === item.imageUrl));
      count = result.summary.addedItemsCount + result.summary.updatedItemsCount;
      errors = result.errors;
      rows = result.validRows.map(row => ['Linha ' + row.lineNum, row.categoria, row.nome, row.priceCents]);
    }
    const limits = validateCatalogLimits(candidate, activeLimit());
    if (!limits.ok) errors.push(limits.message);
    if (!count && !errors.length) errors.push('Nenhuma alteração para aplicar.');
    field('import-replace-warning').hidden = !replace;
    field('csv-summary-text').textContent = count + ' itens para aplicar · ' + limits.activeCount + ' ativos no resultado' + (duplicates ? ' · ' + duplicates + ' repetições ignoradas' : '');
    field('csv-errors-list').textContent = errors.join('\n');
    const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
    field('import-items').replaceChildren(...rows.map(([status, category, name, cents]) => {
      const line = document.createElement('li');
      line.textContent = [status, category, name, cents == null ? '' : money.format(cents / 100)].filter(Boolean).join(' · ');
      return line;
    }));
    apply.disabled = !count || errors.length > 0 || (replace && !confirm.checked);
    step.hidden = true;
    apply.hidden = false;
    preview.hidden = false;
  }

  field('csv-modes').addEventListener('change', () => {
    confirm.checked = false;
    review();
  });
  confirm.addEventListener('change', review);
  function readPage(text) {
    try {
      const page = readIfoodPage(text, getContent());
      raw = page.csv;
      notice.textContent = page.summary;
      review();
      field('import-review').focus();
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      paste.value = '';
      file.value = '';
    }
  }
  field('ifood-read-html').addEventListener('click', () => {
    clearPreview();
    readPage(paste.value);
  });
  file.addEventListener('change', async () => {
    clearPreview();
    const selected = file.files[0];
    if (!selected) return;
    notice.textContent = 'Lendo ' + selected.name + '…';
    const token = version;
    try {
      if (selected.size > (html() ? 25 : 1) * 1048576) throw new Error('size');
      const text = await selected.text();
      if (version !== token) return;
      if (html()) return readPage(text);
      notice.textContent = 'Arquivo selecionado · ' + selected.name;
      raw = text;
      review();
      field('import-review').focus();
    } catch {
      if (version !== token) return;
      file.value = '';
      notice.textContent = html() ? 'Selecione uma página salva ou TXT de até 25 MB.' : 'Não foi possível abrir o arquivo. Selecione uma exportação válida de até 1 MB.';
    }
  });
  hideNew.addEventListener('change', review);
  photos.addEventListener('change', review);
  apply.addEventListener('click', async () => {
    if (apply.disabled || !candidate) return;
    review();
    if (apply.disabled) return;
    if (!pending.length || !isOnline()) return commit(candidate, true);
    const token = version;
    const original = getContent();
    const next = candidate;
    controller = new AbortController();
    const { signal } = controller;
    busy(true);
    try {
      await storeCatalogPhotos(pending, (url, id) => uploadPhoto(url, id, signal), cache, (i, total) => {
        if (!signal.aborted) field('csv-summary-text').textContent = 'Copiando foto ' + i + ' de ' + total + '…';
      });
      if (token !== version || !dialog.open || getContent() !== original) return;
      const limits = validateCatalogLimits(next, activeLimit());
      if (!limits.ok) throw new Error(limits.message);
      commit(next, true);
    } catch (error) {
      if (token !== version) return;
      review();
      field('csv-errors-list').textContent = error.message + ' Tente novamente ou desmarque a opção de fotos.';
    } finally {
      if (token === version) busy(false);
    }
  });
  dialog.addEventListener('close', () => {
    guideUrl = undefined;
    source.value = 'csv';
    reset();
  });
}
