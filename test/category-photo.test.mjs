import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { compilePublicStorefront, renderStorefrontHtml } from '../src/publication-engine.mjs';

test('foto da categoria acompanha o título publicado e rejeita URL insegura', async () => {
  const draft = JSON.parse(await readFile(new URL('../content/vitrines/loja1.json', import.meta.url)));
  const cat = draft.categories[0];
  cat.imageUrl = 'https://example.org/pizzas.webp';
  const result = await compilePublicStorefront(draft);
  assert.equal(result.menu.categories[0].imageUrl, cat.imageUrl);
  assert.ok(renderStorefrontHtml(result.menu).includes('src="https://example.org/pizzas.webp"'));
  cat.imageUrl = 'javascript:alert(1)';
  await assert.rejects(compilePublicStorefront(draft));
});
