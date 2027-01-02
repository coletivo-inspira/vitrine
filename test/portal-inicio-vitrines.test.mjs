import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  catalogTypeOfSite,
  extractSiteCardSummary,
  filterSitesForHome,
  getSafeCoverUrl,
  getSiteStatusInfo,
  hasActiveHomeFilters,
  isSitePublished,
  parseRoute,
  routeRedirectTarget,
  vitrineHash
} from '../web/portal/portal.js';

const root = resolve(import.meta.dirname, '..');
const js = await readFile(resolve(root, 'web/portal/portal.js'), 'utf8');
const editorJs = await readFile(resolve(root, 'web/portal/editor.js'), 'utf8');
const css = await readFile(resolve(root, 'web/portal/portal.css'), 'utf8');
const html = await readFile(resolve(root, 'web/portal/index.html'), 'utf8');

test('Início: sem grade fixa, com FAB + e diálogo/bottom sheet de modelos sem <form>', () => {
  const inicio = html.slice(html.indexOf('<section id="inicio-section"'), html.indexOf('</section>', html.indexOf('<section id="inicio-section"')));
  assert.doesNotMatch(inicio, /home-start-band|home-start-title|class="template-card"/);
  assert.match(inicio, /aria-labelledby="home-recent-title"/);
  assert.match(inicio, /<h1 id="home-recent-title" class="home-recent-title">Vitrines recentes<\/h1>/);
  assert.match(inicio, /id="home-filters-bar"/);
  assert.match(inicio, /id="home-clear-filters-btn"/);
  assert.match(inicio, /<ul id="sites-list-container" class="vitrine-grid" aria-labelledby="home-recent-title"><\/ul>/);
  assert.match(inicio, /<button type="button" id="home-new-vitrine-fab" class="home-fab"[^>]*aria-label="Criar nova vitrine"[^>]*aria-haspopup="dialog"[^>]*aria-controls="new-vitrine-model-dialog"/);
  assert.match(inicio, /<use href="#icon-plus"><\/use>/);

  const modelDialog = html.slice(html.indexOf('<dialog id="new-vitrine-model-dialog"'), html.indexOf('</dialog>', html.indexOf('<dialog id="new-vitrine-model-dialog"')));
  assert.ok(modelDialog.length > 0, 'diálogo #new-vitrine-model-dialog existe');
  assert.doesNotMatch(modelDialog, /<form\b/i, 'seletor de modelos não deve usar <form>');
  assert.match(modelDialog, /class="sheet-grabber"/);
  const templates = [...modelDialog.matchAll(/class="template-card" data-template="([a-z]+)"/g)].map(([, id]) => id);
  assert.deepEqual(templates, ['products', 'services', 'booking', 'quote', 'custom']);
  assert.match(html, /<dialog id="new-vitrine-dialog"[\s\S]*id="new-site-name"[\s\S]*id="new-site-slug"/);
  assert.doesNotMatch(html, /id="wizard-section"|id="vitrines-section"|dashboard-hub-grid|onboarding-checklist-card/);
  assert.match(js, /Nenhuma vitrine ainda\. Toque no botão \+ para criar sua primeira vitrine\./);
});

test('Início: busca fixa evoluída e filtros selecionáveis', () => {
  assert.match(html, /id="home-search-input"[^>]*placeholder="Buscar por nome, endereço, modelo ou segmento"/);
  assert.match(css, /\.app-top-bar \{[^}]*position: sticky;[^}]*top: 0;/);
  assert.match(css, /\.filter-chip \{[^}]*min-height: 44px;/);
  assert.match(js, /['"]all['"],\s*['"]Todas['"]/);
  assert.match(js, /['"]published['"],\s*['"]Publicada['"]/);
  assert.match(js, /['"]draft['"],\s*['"]Rascunho['"]/);
  assert.match(js, /Alimentação \/ Restaurante/);
  assert.match(js, /createSiteViewFilter\(sites, renderSites\)/);
});

test('Início: cada cartão usa cor temática, capa segura/fallback, menu superior direito e status responsivo', () => {
  const card = js.slice(js.indexOf('function createSiteCard'), js.indexOf('export function createDotsIcon'));
  assert.match(card, /item\.dataset\.catalogModel = catalogType;/);
  assert.match(card, /if \(palette\) item\.dataset\.palette = palette;/);
  assert.match(card, /link\.href = vitrineHash\(site\.id, 'itens'\);/);
  assert.match(card, /link\.setAttribute\('aria-label', `Abrir a vitrine \$\{site\.name\}`\);/);
  assert.match(card, /vitrine-card-thumb/);
  assert.match(card, /vitrine-card-fallback/);
  assert.match(card, /vitrine-card-monogram/);
  assert.match(card, /img\.addEventListener\('error'/);
  assert.match(card, /vitrine-card-status/);
  assert.match(card, /status-tooltip/);
  assert.match(card, /createLifecycleMenuItems\(site,/, 'pausar, arquivar e restaurar ficam no menu do cartão');

  assert.match(editorJs, /extractSiteCardSummary\(draft\.content, site\.template\)/);
  assert.equal(isSitePublished({ publishedAt: '2026-11-20T10:00:00Z' }), true);
  assert.equal(isSitePublished({ publishedAt: null }), false);
  assert.deepEqual(getSiteStatusInfo({ publishedAt: '2026-11-20T10:00:00Z' }), { key: 'published', label: 'Publicada', className: 'is-published' });
  assert.deepEqual(getSiteStatusInfo({ publishedAt: null }), { key: 'draft', label: 'Rascunho', className: 'is-draft' });
  assert.deepEqual(getSiteStatusInfo({ pausedAt: '2026-11-20T10:00:00Z' }), { key: 'paused', label: 'Pausada', className: 'is-paused' });
  assert.deepEqual(getSiteStatusInfo({ archivedAt: '2026-11-20T10:00:00Z' }), { key: 'archived', label: 'Arquivada', className: 'is-archived' });
});

test('Início: getSafeCoverUrl bloqueia og-vitrine e origens fora da CSP', () => {
  assert.equal(getSafeCoverUrl('/assets/brand/og-vitrine.png'), '');
  assert.equal(getSafeCoverUrl('/assets/brand/og-vitrine.png?v=1'), '');
  assert.equal(getSafeCoverUrl('/assets/fotos/capa.webp'), '/assets/fotos/capa.webp');
  assert.equal(
    getSafeCoverUrl('https://qawlpsrfewosxsfgmmpm.supabase.co/storage/v1/object/public/catalog-images/abc/capa.webp'),
    'https://qawlpsrfewosxsfgmmpm.supabase.co/storage/v1/object/public/catalog-images/abc/capa.webp'
  );
  assert.equal(getSafeCoverUrl('https://evil.example/capa.png'), '');
  assert.equal(getSafeCoverUrl('javascript:alert(1)'), '');
  assert.equal(getSafeCoverUrl('//evil.example/capa.png'), '');

  assert.equal(catalogTypeOfSite({ template: 'servicos-produtos-v1', catalogType: 'products' }), 'services');
  assert.equal(catalogTypeOfSite({ template: 'booking-v1', catalogType: 'booking' }), 'booking');
  assert.equal(catalogTypeOfSite({ template: 'quote-v1', catalogType: 'quote' }), 'quote');
  assert.equal(catalogTypeOfSite({ template: 'products-v1', catalogType: 'products' }), 'products');

  assert.deepEqual(
    extractSiteCardSummary({
      catalogType: 'quote',
      structure: {
        themeOverrides: { palette: 'oceano' },
        pages: [{ slug: 'home', sections: [{ moduleCode: 'hero', active: true, config: { imageUrl: '/assets/hero.webp' } }] }]
      }
    }),
    { catalogType: 'quote', palette: 'oceano', coverUrl: '/assets/hero.webp' }
  );
  assert.equal(
    extractSiteCardSummary({ structure: { themeOverrides: { palette: 'invalida' } } }).palette,
    null
  );
});

test('Início: a busca filtra por nome, endereço, modelo, segmento e status sem acento, e ordena pela edição mais recente', () => {
  const sites = [
    { id: 'a', name: 'Pão & Café', slug: 'pao-cafe', template: 'products-v1', businessType: 'food', publishedAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' },
    { id: 'b', name: 'Ateliê Maria', slug: 'atelie-maria', template: 'servicos-produtos-v1', businessType: 'art', publishedAt: null, updatedAt: '2026-11-20T00:00:00Z' },
    { id: 'c', name: 'Studio', slug: 'cafe-studio', template: 'booking-v1', businessType: 'health', pausedAt: '2026-11-10T00:00:00Z', updatedAt: '2026-11-10T00:00:00Z' },
    { id: 'd', name: 'Metalúrgica Sol', slug: 'metal-sol', template: 'quote-v1', businessType: 'tech', archivedAt: '2026-11-05T00:00:00Z', updatedAt: '2026-11-05T00:00:00Z' }
  ];
  // Compatibilidade com 2 argumentos
  assert.deepEqual(filterSitesForHome(sites, '').map((s) => s.id), ['b', 'c', 'd', 'a']);
  assert.deepEqual(filterSitesForHome(sites, 'CAFE').map((s) => s.id), ['c', 'a']);
  assert.deepEqual(filterSitesForHome(sites, 'atelie').map((s) => s.id), ['b']);
  // Busca por modelo, segmento (com sinônimo restaurante -> food) e status
  assert.deepEqual(filterSitesForHome(sites, 'orcamento').map((s) => s.id), ['d']);
  assert.deepEqual(filterSitesForHome(sites, 'agendamento').map((s) => s.id), ['c']);
  assert.deepEqual(filterSitesForHome(sites, 'restaurante').map((s) => s.id), ['a']);
  assert.deepEqual(filterSitesForHome(sites, 'alimentacao').map((s) => s.id), ['a']);
  assert.deepEqual(filterSitesForHome(sites, 'pausada').map((s) => s.id), ['c']);
  // Filtros estruturados
  assert.deepEqual(filterSitesForHome(sites, '', { status: 'published' }).map((s) => s.id), ['a']);
  assert.deepEqual(filterSitesForHome(sites, '', { status: 'draft' }).map((s) => s.id), ['b']);
  assert.deepEqual(filterSitesForHome(sites, '', { model: 'services' }).map((s) => s.id), ['b']);
  assert.deepEqual(filterSitesForHome(sites, '', { segment: 'food' }).map((s) => s.id), ['a']);
  assert.equal(hasActiveHomeFilters('', { status: 'all', model: 'all', segment: 'all' }), false);
  assert.equal(hasActiveHomeFilters('', { status: 'published', model: 'all', segment: 'all' }), true);
  assert.equal(hasActiveHomeFilters('cafe', { status: 'all', model: 'all', segment: 'all' }), true);
});

test('Rotas: #/, #/v/:id/itens|pedidos|config, #/perfil e #/customizacoes', () => {
  assert.deepEqual(parseRoute(''), { section: 'inicio' });
  assert.deepEqual(parseRoute('#/'), { section: 'inicio' });
  assert.deepEqual(parseRoute('#/perfil'), { section: 'perfil' });
  assert.deepEqual(parseRoute('#/customizacoes'), { section: 'customizacoes' });
  assert.deepEqual(parseRoute('#/plano'), { section: 'plano' });
  assert.deepEqual(parseRoute('#/v/abc/pedidos'), { section: 'editor', siteId: 'abc', tab: 'pedidos' });
  assert.deepEqual(parseRoute('#/v/abc'), { section: 'editor', siteId: 'abc', tab: 'itens' });
  assert.equal(parseRoute('#/v/abc/xyz').redirectTab, true);
  assert.equal(vitrineHash('a b', 'config'), '#/v/a%20b/config');
  assert.equal(vitrineHash('abc', 'desconhecida'), '#/v/abc/itens');
});

test('Configurações preserva a vitrine e o tópico ao recarregar um link', () => {
  const hash = vitrineHash('a b', 'config', 'midia');
  assert.equal(hash, '#/v/a%20b/config/midia');
  assert.deepEqual(parseRoute(hash), { section: 'editor', siteId: 'a b', tab: 'config', topic: 'midia' });
  assert.equal(parseRoute('#/v/abc/itens/midia').unknown, true);
  assert.equal(vitrineHash('abc', 'pedidos', 'midia'), '#/v/abc/pedidos');
});

test('Rotas antigas são redirecionadas para o modelo novo', () => {
  const sites = [
    { id: 'ed', role: 'editor' },
    { id: 'own', role: 'owner' }
  ];
  const redirect = (hash, activeSite = null) => routeRedirectTarget(parseRoute(hash), { activeSite, sites });
  assert.equal(redirect('#inicio'), '#/');
  assert.equal(redirect('#vitrines'), '#/');
  assert.equal(redirect('#perfil'), '#/perfil');
  assert.equal(redirect('#pedidos'), '#/customizacoes');
  assert.equal(redirect('#plano'), '#/plano');
  assert.equal(redirect('#administracao'), '#/administracao');
  assert.equal(redirect('#insights'), '#/v/ed/pedidos');
  assert.equal(redirect('#insights', sites[1]), '#/v/own/pedidos');
  assert.equal(redirect('#leiloes'), '#/v/own/pedidos', 'leilões vão para uma vitrine em que a pessoa gerencia lances');
  assert.equal(redirect('#editor'), '#/');
  assert.equal(redirect('#editor', sites[0]), '#/v/ed/itens');
  assert.equal(redirect('#wizard'), '#/');
  assert.equal(redirect('#/v/own/pedidos'), null);
});

test('Início: grade, paleta temática, FAB, bottom sheet mobile, menu superior direito e alvos de 44 px', () => {
  assert.match(css, /\.vitrine-grid \{[^}]*grid-template-columns: repeat\(auto-fill, minmax\(220px, 1fr\)\);/);
  assert.match(css, /\.vitrine-card\[data-catalog-model="services"\]/);
  assert.match(css, /\.vitrine-card\[data-catalog-model="booking"\]/);
  assert.match(css, /\.vitrine-card\[data-catalog-model="quote"\]/);
  assert.match(css, /\.vitrine-card\[data-palette\] \{[^}]*--card-accent: var\(--sf-primary\);[^}]*--card-tint: var\(--sf-apricot\);/);
  assert.match(css, /\.vitrine-card:hover \{[^}]*border-color: var\(--card-accent\);/);
  assert.match(css, /\.vitrine-card-menu \{[^}]*top: 8px;[^}]*right: 8px;[^}]*bottom: auto;/);
  assert.match(css, /\.vitrine-card-menu \.menu-popup \{[^}]*top: calc\(100% \+ 6px\);[^}]*bottom: auto;/);
  assert.match(css, /\.vitrine-card-body \{[^}]*padding: 14px 16px 16px;/);
  assert.match(css, /\.home-recent \{[^}]*padding: 28px 0 calc\(112px \+ env\(safe-area-inset-bottom, 0px\)\);/);
  assert.match(css, /\.home-fab \{[^}]*width: 56px;[^}]*height: 56px;/);
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.model-picker-dialog \{[\s\S]*border-radius: 24px 24px 0 0;/);
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.vitrine-card-status \.status-text \{[\s\S]*display: none;/);
  assert.match(css, /\.icon-button \{[^}]*width: 44px;[^}]*height: 44px;/);
  assert.match(css, /\.menu-item \{[^}]*min-height: 44px;/);
  assert.match(css, /\.vitrine-card-title \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});
