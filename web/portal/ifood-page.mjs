import { catalogPhotoUrl, exportCatalogToCSV, normalizeKey } from './csv-catalog.js';


export function deviceForGuide({ userAgent = '', platform, maxTouchPoints = 0 }) {
  if (/Android/i.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)) return 'ios';
  return 'desktop';
}

export function pageMarkup(text) {
  if (/^https?:\/\/\S+$/i.test(text.trim())) throw new Error('Você colou só o link. Selecione a página salva ou cole o HTML completo.');
  if (text.startsWith('%PDF')) throw new Error('PDF não contém o HTML. Salve a página como arquivo da web.');
  if (text.startsWith('bplist00')) {
    // Safari pode incluir um documento HTML UTF-8 junto a imagens e outros recursos.
    const start = text.search(/<html[\s>]/i);
    const end = start + text.slice(start).search(/<\/html>/i);
    if (start < 0 || end < start) throw new Error('Não encontrei HTML legível no arquivo do Safari. Tente salvar no computador.');
    return text.slice(start, end + 7);
  }
  const header = text.slice(0, 4096).split(/\r?\n\r?\n/, 1)[0];
  if (!/^Content-Type:\s*multipart\/related/im.test(header)) return text;
  const boundary = header.match(/boundary\s*=\s*"?([^";\s]+)/i)?.[1];
  if (!boundary) throw new Error('Arquivo MHTML incompleto. Salve a página novamente.');
  const marker = '--' + boundary;
  let start = text.indexOf(marker);
  while (start >= 0) {
    start += marker.length;
    const end = text.indexOf(marker, start);
    if (end < 0) break;
    const part = text.slice(start, end).trim();
    const split = part.search(/\r?\n\r?\n/);
    const headers = part.slice(0, split);
    if (split > 0 && /^Content-Type:\s*text\/html\b/im.test(headers)) {
      const body = part.slice(split).trim();
      let bytes;
      if (/encoding:\s*base64/i.test(headers)) bytes = atob(body);
      else if (/encoding:\s*quoted-printable/i.test(headers)) {
        bytes = body.replace(/=\r?\n/g, '').replace(/=([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      } else return body;
      return new TextDecoder().decode(Uint8Array.from(bytes, c => c.charCodeAt(0)));
    }
    start = end;
  }
  throw new Error('O download não inclui a página HTML. Tente salvar no computador.');
}

export function pageInstructions(device) {
  if (device === 'ios') return [
    'Use o Safari. Se estiver no Chrome ou no app, copie o link da loja e cole na barra de endereços do Safari. Role até o último item.',
    'Toque em Compartilhar → Opções. Se disponível, escolha Arquivo da Web, confirme e toque em Salvar em Arquivos. Imprimir gera um PDF, que não serve para importar.',
    'Volte à Vitrine e escolha o arquivo .webarchive em Arquivos. Se o Safari não oferecer essa opção, use o computador.'
  ];
  if (device === 'android') return [
    'Abra o perfil no Chrome, fora do app do iFood. Role até o fim para carregar os itens.',
    'Toque nos três pontos ⋮ e na seta de download. Procure a página em Downloads.',
    'Volte à Vitrine e selecione o arquivo .mhtml ou .html. Se ele aparecer só dentro do Chrome, tente compartilhar o arquivo ou use o computador.'
  ];
  return [
    'Abra o perfil da loja no navegador e percorra todas as categorias até o último item.',
    'Pressione Ctrl+S (⌘+S no Mac). Escolha “Página da Web, completa” e salve.',
    'Volte à Vitrine e selecione o arquivo .html, sem a pasta de imagens. Se já copiou o HTML, cole no campo abaixo.'
  ];
}

const clean = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
const key = (category, name) => JSON.stringify([normalizeKey(category), normalizeKey(name)]);

// O conteúdo do template permanece inerte. Nenhum nó entra na página do painel.
export function readIfoodPage(text, draft) {
  if (draft.catalogType === 'booking') throw new Error('Use o modelo de serviços para vitrines com horários.');
  const markup = pageMarkup(text);
  if (new Blob([markup]).size > 5 * 1024 * 1024) throw new Error('O HTML da página deve ter até 5 MB, sem as imagens.');
  const template = document.implementation.createHTMLDocument('').createElement('template');
  template.innerHTML = markup;
  const cards = new Map();
  let category = '';
  let duplicates = 0;
  for (const node of template.content.querySelectorAll('.restaurant-menu-group__title, .dish-card')) {
    if (node.matches('.restaurant-menu-group__title')) {
      category = clean(node);
      continue;
    }
    const name = clean(node.querySelector('.dish-card__description'));
    const price = node.querySelector('.dish-card__price');
    price?.querySelectorAll('.dish-card__price--original').forEach(original => original.remove());
    const amount = clean(price).match(/R\$\s*([\d.]+),(\d{2})(?!\d)/i);
    if (!name || !category || !amount) throw new Error('Há um item sem nome, categoria ou preço. Confira a página salva antes de importar.');
    let id;
    try {
      id = new URL(node.getAttribute('href') || '', 'https://www.ifood.com.br').searchParams.get('prato');
    } catch { /* Usa a categoria e o nome quando não há um link legível. */ }
    const identity = id || key(category, name);
    if (cards.has(identity)) {
      duplicates++;
      if (normalizeKey(category) === 'destaques') continue;
    }
    cards.set(identity, {
      imageUrl: catalogPhotoUrl(node.querySelector('img.dish-card__image')?.getAttribute('src')) || cards.get(identity)?.imageUrl,
      category, name, description: clean(node.querySelector('.dish-card__details')),
      priceCents: Number(amount[1].replaceAll('.', '') + amount[2])
    });
  }
  if (!cards.size) throw new Error('Nenhum item encontrado. Abra o perfil, percorra as categorias e salve a página já carregada.');
  const existing = new Map();
  for (const group of draft.categories ?? []) {
    for (const item of group.items ?? []) existing.set(key(group.name, item.name), item);
  }
  const groups = new Map();
  const seen = new Set();
  let shortened = 0;
  for (const { category, name, description, priceCents, imageUrl } of cards.values()) {
    const id = key(category, name);
    if (seen.has(id)) throw new Error('Dois itens com o mesmo nome em ' + category + '. Revise a página ou use o CSV.');
    seen.add(id);
    const previous = existing.get(id);
    if (!groups.has(category)) groups.set(category, { name: category, items: [] });
    if (description.length > 280) shortened++;
    groups.get(category).items.push({
      name, priceCents, imageUrl, active: previous ? previous.active !== false : false,
      minQuantity: previous?.minQuantity ?? 1,
      description: description.length > 280 ? description.slice(0, 279).trimEnd() + '…' : description
    });
  }
  const summary = [
    cards.size + ' itens em ' + groups.size + ' categorias.',
    duplicates ? 'Repetições removidas: ' + duplicates + '.' : '',
    shortened ? 'Descrições reduzidas a 280 caracteres: ' + shortened + '.' : '',
    'Novos itens ficarão ocultos. Itens com o mesmo nome e categoria serão atualizados. Confira os preços promocionais.'
  ].filter(Boolean).join(' ');
  return { csv: exportCatalogToCSV({ categories: [...groups.values()] }), summary };
}
