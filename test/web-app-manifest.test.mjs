import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  WEB_APP_MANIFEST_CONTENT_TYPE,
  buildMarketingWebManifest,
  buildPortalWebManifest,
  buildStorefrontWebManifest,
  shortWebAppTitle
} from '../src/web-app-manifest.mjs';
import { customDomainPath, customDomainPublicPaths } from '../src/item-page.mjs';
import { renderStorefrontHtml } from '../src/publication-engine.mjs';
import { createApiHandler } from '../workers/api.mjs';

const brandDir = resolve('web/assets/brand');

function readPngHeader(filePath) {
  const buf = readFileSync(filePath);
  const sig = buf.subarray(0, 8);
  assert.deepEqual(
    [...sig],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    `${filePath} must have valid PNG signature`
  );
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25]
  };
}

test('Ícones PNG da marca são RGB opacos e nas dimensões exatas de iOS/PWA', () => {
  const expected = [
    ['apple-touch-icon.png', 180],
    ['icon-192.png', 192],
    ['icon-512.png', 512],
    ['icon-maskable-512.png', 512]
  ];
  for (const [name, size] of expected) {
    const header = readPngHeader(resolve(brandDir, name));
    assert.equal(header.width, size, `${name} width`);
    assert.equal(header.height, size, `${name} height`);
    assert.equal(header.bitDepth, 8, `${name} bitDepth`);
    assert.equal(header.colorType, 2, `${name} must be opaque RGB (no alpha channel)`);
  }
});

test('Manifests estáticos do site e do painel são válidos e apontam para ícones existentes', () => {
  for (const [relPath, expectedShort] of [
    ['web/manifest.webmanifest', 'Vitrine'],
    ['web/portal/manifest.webmanifest', 'Painel']
  ]) {
    const raw = readFileSync(resolve(relPath), 'utf8');
    const manifest = JSON.parse(raw);
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.short_name, expectedShort);
    assert.ok(manifest.short_name.length <= 15);
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
    for (const icon of manifest.icons) {
      const iconPath = resolve('web', '.' + icon.src);
      readFileSync(iconPath);
    }
  }
});

test('shortWebAppTitle e buildStorefrontWebManifest geram títulos curtos e caminhos corretos', () => {
  assert.equal(shortWebAppTitle('Vitrine Inspira — Seu negócio, em vitrine'), 'Vitrine Inspira — Seu');
  assert.equal(shortWebAppTitle('Pizzaria Forno de Minas — Vitrine'), 'Pizzaria Forno de Minas');
  const menu = { slug: 'forno-de-minas', name: 'Pizzaria Forno de Minas', messages: { welcomeText: 'Pizzas artesanais' } };
  const pathManifest = buildStorefrontWebManifest(menu);
  assert.equal(pathManifest.start_url, '/forno-de-minas');
  assert.equal(pathManifest.scope, '/forno-de-minas');
  assert.ok(pathManifest.short_name.length <= 15);
  const customDomainManifest = buildStorefrontWebManifest(menu, { basePath: '' });
  assert.equal(customDomainManifest.start_url, '/');
  assert.equal(customDomainManifest.scope, '/');
});

test('renderStorefrontHtml inclui apple-touch-icon, viewport-fit=cover e manifest nos modos template e SSR', () => {
  const template = readFileSync(resolve('web/vitrine/index.html'), 'utf8');
  const menu = {
    template: 'pizzeria-v1',
    slug: 'loja1',
    name: 'Pastus Fogo & Parrilla',
    whatsapp: '5511999999999',
    categories: [{ id: 'c1', name: 'Pratos', items: [{ id: 'i1', name: 'Pizza', priceCents: 4500, active: true }] }],
    items: [{ id: 'i1', name: 'Pizza', priceCents: 4500, active: true }]
  };
  for (const html of [
    renderStorefrontHtml(menu, template),
    renderStorefrontHtml(menu),
    renderStorefrontHtml(menu, undefined, { basePath: '' })
  ]) {
    assert.ok(html.includes('viewport-fit=cover'), 'viewport-fit=cover');
    assert.ok(html.includes('rel="apple-touch-icon" sizes="180x180" href="/assets/brand/apple-touch-icon.png"'), 'apple-touch-icon');
    assert.ok(html.includes('apple-mobile-web-app-title'), 'apple-mobile-web-app-title');
    assert.ok(!html.includes('content="Cardápio Digital'), 'no legacy title');
  }
  assert.ok(renderStorefrontHtml(menu, template).includes('href="/loja1/manifest.webmanifest"'));
  assert.ok(renderStorefrontHtml(menu).includes('href="/loja1/manifest.webmanifest"'));
  assert.ok(renderStorefrontHtml(menu, undefined, { basePath: '' }).includes('href="/manifest.webmanifest"'));
});

test('customDomainPath e customDomainPublicPaths aceitam /manifest.webmanifest', () => {
  assert.equal(customDomainPath('loja', '/manifest.webmanifest'), '/loja/manifest.webmanifest');
  assert.ok(customDomainPublicPaths('loja', '/loja/manifest.webmanifest').has('/loja/manifest.webmanifest'));
});

test('Worker serve manifests do Painel e das Vitrines com Content-Type correto', async () => {
  const portalManifestBody = JSON.stringify(buildPortalWebManifest());
  const marketingManifestBody = JSON.stringify(buildMarketingWebManifest());
  const assets = {
    async fetch(req) {
      const { pathname } = new URL(req.url);
      if (pathname === '/portal/manifest.webmanifest') {
        return new Response(portalManifestBody, { status: 200, headers: { 'content-type': 'text/plain' } });
      }
      if (pathname === '/manifest.webmanifest') {
        return new Response(marketingManifestBody, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
      }
      if (pathname === '/data/vitrines/loja1/menu.json') {
        return new Response(JSON.stringify({ slug: 'loja1', name: 'Loja Exemplo', items: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return new Response('Not found', { status: 404 });
    }
  };
  const handler = createApiHandler({ assets });

  const portalRes = await handler(new Request('https://painel.inspira.dev.br/manifest.webmanifest'));
  assert.equal(portalRes.status, 200);
  assert.equal(portalRes.headers.get('content-type'), WEB_APP_MANIFEST_CONTENT_TYPE);
  assert.equal((await portalRes.json()).short_name, 'Painel');

  const storefrontRes = await handler(new Request('https://vitrine.inspira.dev.br/loja1/manifest.webmanifest'));
  assert.equal(storefrontRes.status, 200);
  assert.equal(storefrontRes.headers.get('content-type'), WEB_APP_MANIFEST_CONTENT_TYPE);
  const sfJson = await storefrontRes.json();
  assert.equal(sfJson.start_url, '/loja1');
  assert.equal(sfJson.scope, '/loja1');
  assert.ok(sfJson.short_name.length > 0 && sfJson.short_name.length <= 15);
});
