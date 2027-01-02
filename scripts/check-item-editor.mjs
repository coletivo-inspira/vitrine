// Run after npm run build: CHROME_BIN=/path/to/chromium node scripts/check-item-editor.mjs
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

async function exerciseEditor() {
  const { loadEditor, showEditorTab } = await import('./editor.js');
  const site = { id: 'test', slug: 'test', name: 'Exemplo', role: 'owner' };
  const category = { id: 'a', name: 'Produtos', items: [{ id: 'b', name: 'Livro', priceCents: 500 }] };
  localStorage.setItem('vitrine_local_draft_test', JSON.stringify({ content: { categories: [category] } }));
  await loadEditor(site, false);
  const find = (selector) => document.querySelector(selector);
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const fire = (element, value, event) => {
    element.value = value;
    element.dispatchEvent(new Event(event, { bubbles: true }));
  };
  // The local fixture opens only the editor, without authenticating the portal shell.
  function hidden(element) {
    for (; element && element.id !== 'panel-itens'; element = element.parentElement) {
      if (element.hidden || getComputedStyle(element).display === 'none') return true;
    }
    return false;
  }

  find('#auth-section').hidden = true;
  find('#authenticated-app').hidden = false;
  find('#inicio-section').hidden = true;
  find('#editor-section').hidden = false;
  const middle = element => {
    const rect = element.getBoundingClientRect();
    return rect.top + rect.height / 2;
  };
  const nameCenter = middle(find('.category-title-input'));
  const buttons = [...document.querySelectorAll('.category-controls button')];
  check(nameCenter > 0 && buttons.length >= 5 && buttons.every(button =>
    Math.abs(middle(button) - nameCenter) < 1), 'Nome e ações da categoria alinhados');
  const plus = find('#toolbar-add-item');
  plus.click();
  const menu = find('#toolbar-add-item-menu');
  const box = menu.getBoundingClientRect();
  const trigger = plus.getBoundingClientRect();
  check(box.height > 0 && box.top >= 0 && box.bottom <= innerHeight &&
    box.left >= 0 && box.right <= innerWidth, 'Menu de tipos dentro da tela');
  if (matchMedia('(max-width: 1100px)').matches) {
    check(box.bottom < trigger.top, 'Menu de tipos acima da barra inferior');
  } else {
    check(box.right < trigger.left, 'Menu de tipos ao lado da barra lateral');
  }
  menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  check(menu.hidden, 'Escape fecha o menu de tipos');
  plus.click();
  const importOption = find('#toolbar-import');
  check(importOption && !hidden(importOption), 'Importar pelo botão de adicionar');
  importOption.click();
  check(find('#import-guide').open && menu.hidden, 'Importar sem criar item vazio');
  const source = find('#import-source');
  fire(source, 'ifood', 'change');
  const link = find('#ifood-store-url');
  fire(link, 'https://ifood.com.br.example.org/loja', 'input');
  check(find('#ifood-save').disabled, 'Recusar domínio falso');
  fire(link, 'https://www.ifood.com.br/delivery/belo-horizonte-mg/minha-loja/8f67d3bb-0d15-45b0-88c3-67c68183ad29', 'input');
  check(!find('#ifood-save').disabled && find('#import-file-step').hidden, 'Aguardar confirmação');
  find('#ifood-save').click();
  check(find('#import-file-step').hidden && !find('#ifood-profile').hidden &&
    find('#ifood-profile').href === link.value, 'Perfil sem seletor de arquivo');
  find('#ifood-use-page').click();
  const device = find('#ifood-device');
  check(find('#ifood-steps a').href.includes('minha-loja'), 'Abrir perfil informado no guia');
  for (const [mode, hint] of [['ios', 'Compartilhar'], ['android', 'três pontos'], ['desktop', 'Ctrl+S']]) {
    fire(device, mode, 'change');
    check(find('#ifood-steps').textContent.includes(hint), 'Instrução para ' + mode);
  }
  const paste = find('#ifood-html');
  check(paste && !hidden(paste), 'Oferecer HTML salvo ou colado');
  const card = '<a class="dish-card" href="/delivery/x/y/z?prato=abc">' +
    '<h3 class="dish-card__description">Café &amp; leite</h3>' +
    '<span class="dish-card__price">R$ 7,50<span class="dish-card__price--original">R$ 9,50</span></span></a>';
  paste.value = '<h2 class="restaurant-menu-group__title">Destaques</h2>' + card +
    '<h2 class="restaurant-menu-group__title">Bebidas</h2>' + card + '<img src="/nao-carregar">';
  find('#ifood-read-html').click();
  const rows = find('#import-items');
  check(rows.children.length === 1 && rows.textContent.includes('Bebidas') &&
    rows.textContent.includes('Café & leite') && rows.textContent.includes('7,50') &&
    !find('#csv-apply-btn').disabled && !paste.value, 'Revisar HTML sem destaques duplicados');
  find('#import-change-file').click();
  paste.value = '<html><body>Sem itens</body></html>';
  find('#ifood-read-html').click();
  check(find('#csv-apply-btn').disabled && find('#file-notice').textContent.includes('Nenhum item'), 'Rejeitar página vazia');
  fire(source, 'csv', 'change');
  const transfer = new DataTransfer();
  transfer.items.add(new File(['categoria;nome;descricao;preco;quantidade_minima;ativo\nLivros;Caderno;;10,00;1;sim'], 'teste.csv', {type:'text/csv'}));
  const file = find('#csv-file-input');
  file.files = transfer.files;
  file.dispatchEvent(new Event('change'));
  await new Promise(resolve => setTimeout(resolve, 100));
  check(find('#import-file-step').hidden && !find('#csv-apply-btn').disabled, 'Arquivo pronto para revisão ' + find('#file-notice').textContent + find('#csv-errors-list').textContent);
  find('#csv-apply-btn').click();
  check(find('#items-container').textContent.includes('Caderno') && !find('#import-guide').open, 'Aplicar CSV');
  await loadEditor({...site, id:'teste-original'}, false);
  localStorage.setItem('vitrine_local_draft_test', JSON.stringify({ content: { categories: [category] } }));
  await loadEditor(site, false);
  find('#import-guide').close();
  // Isolate the online flow from local draft persistence and use no partner credentials.
  const { bindImportGuide } = await import('./import-guide.mjs');
  const guide = find('#import-guide').cloneNode(true);
  const control = id => guide.querySelector('#' + id);
  const storeUrl = 'https://www.ifood.com.br/delivery/belo-horizonte-mg/minha-loja/8f67d3bb-0d15-45b0-88c3-67c68183ad29';
  const merchantId = storeUrl.split('/').at(-1);
  const draft = {categories:[], deliveryPlatforms:{ifood:storeUrl}};
  const calls = [];
  let imported;
  bindImportGuide(guide, {
    uploadPhoto: async () => 'https://example.com/foto.webp',
    commit: content => { imported = content; },
    getContent: () => draft, activeLimit: () => 20, isOnline: () => true,
    authorize: async (action, body) => {
      check(body.merchantId === merchantId, 'Identificar loja pelo link');
      calls.push(action);
      if (action === 'connect') return {state:'sample', userCode:'TEST', verificationUrl:'https://portal.ifood.com.br/apps/code'};
      check(body.state === 'sample' && body.authorizationCode === 'returned', 'Concluir autorização');
      return {};
    },
    fetchMenu: async id => {
      check(id === merchantId, 'Buscar somente a loja confirmada');
      calls.push('preview');
      return {categories:[{name:'Bebidas', items:[{name:'Mate', priceCents:500}]}]};
    }
  });
  fire(control('import-source'), 'ifood', 'change');
  control('ifood-connect').click();
  await Promise.resolve();
  check(!control('ifood-auth').hidden, 'Autorizar no portal parceiro');
  control('ifood-code').value = 'returned';
  control('ifood-complete').click();
  await Promise.resolve();
  await Promise.resolve();
  check(calls.join() === 'connect,callback,preview' && control('import-items').textContent.includes('Mate')
    && !draft.categories.length && !control('ifood-code').value, 'Prévia após autorização sem alterar o rascunho');
  fire(control('import-source'), 'csv', 'change');
  guide.open = true;
  const photos = new DataTransfer();
  const csvPhoto = 'categoria;nome;descricao;preco;quantidade_minima;ativo;url_imagem\nPratos;Pizza;;25,00;1;sim;https://storage.googleapis.com/prod-cardapio-web/uploads/item/image/1/thumb.jpg';
  photos.items.add(new File([csvPhoto], 'foto.csv'));
  control('csv-file-input').files = photos.files;
  control('csv-file-input').dispatchEvent(new Event('change'));
  await new Promise(resolve => setTimeout(resolve, 100));
  check(!control('import-photo-label').hidden, 'Oferecer cópia das fotos');
  control('import-hide-new').click();
  control('csv-apply-btn').click();
  await new Promise(resolve => setTimeout(resolve, 50));
  const saved = imported?.categories[0].items[0];
  check(saved?.imageUrl === 'https://example.com/foto.webp' && !saved.active, 'Aplicar foto da biblioteca no item oculto');
  const groups = () => document.querySelectorAll('.category-block');
  check(groups()[0].querySelector('#item-card-b'), 'Item dentro da categoria');
  find('[aria-label^="Copiar categoria"]').click();
  check(groups().length === 2 && groups()[1].querySelector('.item-block').id !== 'item-card-b', 'Cópia independente');
  groups()[1].querySelector('.sort-grip').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowUp'}));
  check(groups()[1].querySelector('#item-card-b'), 'Mover categoria com seus itens');
  groups()[0].querySelector('.sort-grip').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown'}));
  check(find('#json-export-btn'), 'Botão de exportar JSON disponível');
  check(document.querySelector('a[href="./modelo-alimentacao.csv"]'), 'Planilha-modelo de alimentação disponível');
  find('[aria-label^="Adicionar item em"]').click();
  const select = find('.item-header-row select');
  check(select && select.value === '' && select.options.length === 6, 'Escolha de tipo no título');
  check(document.querySelectorAll('.item-type-choice').length === 5, 'Cinco opções visuais de tipo de item');
  check(!find('.item-fields input'), 'Somente tipo antes de iniciar');
  fire(select, 'trade', 'change');
  const name = find('[id^="item-name-"]');
  check(name && !hidden(name), 'Nome após tipo');
  check(hidden(find('[id^="item-desc-"]')), 'Detalhes ocultos');
  fire(name, 'Revista', 'input');
  check(!hidden(find('[id^="item-desc-"]')) && find('[id^="item-trade-"]'), 'Detalhes após nome');
  const moreBtn = find('.item-advanced-toggle');
  check(moreBtn && !hidden(moreBtn), 'Botão de opções avançadas após nome');
  check(hidden(find('.item-visibility')), 'Visibilidade recolhida na criação progressiva');
  moreBtn.click();
  check(!hidden(find('.item-visibility')), 'Visibilidade revelada após expandir opções');
  check(groups()[0].querySelector('[aria-label^="Copiar categoria"] svg'), 'Ícone SVG no botão copiar categoria');
  check(groups()[0].querySelector('[aria-label^="Excluir categoria"] svg'), 'Ícone SVG no botão excluir categoria');
  find('.item-header-row .item-toggle').click();
  check(!find('.item-fields'), 'Recolher item');
  const tradeCardId = document.querySelectorAll('.item-block')[1].id;
  find('#' + tradeCardId + ' .item-preview-header').click();
  check(!find('.item-fields'), 'Proteção contra reabertura imediata em duplo clique');
  find('#item-card-b .item-preview-header').click();
  check(find('#item-name-b').value === 'Livro', 'Abrir item salvo');
  find('.item-preview-header').click();
  check(!find('#item-name-b') && find('.item-header-row select').value === 'trade' &&
    find('[id^="item-name-"]').value === 'Revista', 'Trocar item sem perder nome e tipo');
  find('#toolbar-add-section').click();
  const section = groups()[2];
  const title = section.querySelector('.category-title-input');
  check(title.value === '' && hidden(section.querySelector('.category-controls button')), 'Categoria começa pelo nome');
  fire(title, 'A', 'input');
  fire(title, 'Arte', 'input');
  check(!hidden(section.querySelector('.category-controls')) &&
    section.querySelector('[aria-label="Adicionar item em Arte"]'), 'Ações liberadas após nome');
  const handle = groups()[1].querySelector('.item-block .sort-grip');
  handle.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowUp'}));
  check(groups()[0].querySelectorAll('.item-block').length === 3 &&
    !groups()[1].querySelector('.item-block'), 'Mover entre categorias');
  const jump = find('.category-jump');
  check(jump.options[3].text === 'Arte', 'Atalho acompanha o nome da categoria');
  fire(jump, jump.options[3].value, 'change');
  check(document.activeElement === groups()[2].querySelector('.category-title-input'), 'Atalho leva o foco à categoria');

  showEditorTab('config', 'atendimento');
  const service = find('#config-atendimento');
  check(service.open && !find('#config-pedido').open, 'Abrir somente a primeira seção');
  service.querySelector('summary').click();
  showEditorTab('config', 'midia');
  check(find('#config-itens').open, 'Exibir componentes dos itens');
  showEditorTab('config', 'atendimento');
  check(!service.open, 'Preservar seção recolhida ao voltar');
  find('#topic-atendimento').dispatchEvent(new KeyboardEvent('keydown', {
    key: matchMedia('(min-width: 960px)').matches ? 'ArrowDown' : 'ArrowRight', bubbles: true
  }));
  check(!find('#settings-entrega').hidden, 'Navegar entre tópicos pelo teclado');
  showEditorTab('pedidos');
  check(!find('#panel-pedidos').hidden && find('#panel-config').hidden, 'Abrir pedidos');
}

const root = resolve('dist');
const page = readFileSync(join(root, 'portal/index.html'), 'utf8');
const script = `<script type="module">(${exerciseEditor})().then(
  () => document.title = "PASS",
  error => document.title = error.stack
)</script>`;
const server = createServer((request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/portal/index.html') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      return response.end(page.replace('</body>', () => script + '</body>'));
    }
    const file = resolve(root, '.' + path);
    if (file.startsWith(root + sep) && /\.(css|m?js)$/.test(file)) {
      const data = readFileSync(file);
      response.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/javascript');
      return response.end(data);
    }
  } catch {
    // Unavailable resources get the same response as unsupported routes.
  }
  response.writeHead(404).end();
});

const profile = mkdtempSync(join(tmpdir(), 'vitrine-editor-'));
try {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { stdout } = await promisify(execFile)(process.env.CHROME_BIN || 'chromium', [
    '--headless', '--window-size=896,901', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`,
    '--virtual-time-budget=3000', '--dump-dom',
    `http://127.0.0.1:${server.address().port}/portal/index.html`
  ], { windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(stdout.match(/<title>(.*?)<\/title>/s)?.[1], 'PASS');
  console.log('Editor de itens: criação progressiva e alternância verificadas.');
} finally {
  server.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
