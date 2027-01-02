import { catalogPhotoUrl } from './csv-catalog.js';

export async function downloadCatalogPhoto(url, signal) {
  const safe = catalogPhotoUrl(url);
  if (!safe) throw new Error('Link de foto inválido.');
  const response = await fetch(safe, {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])
  });
  if (!response.ok || !/^image\/(jpeg|png|webp|avif)(;|$)/i.test(response.headers.get('content-type') || '')) {
    throw new Error('O endereço não retornou uma foto compatível.');
  }
  const max = 8 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > max) throw new Error('Foto maior que 8 MB.');
  const blob = await response.blob();
  if (!blob.size || blob.size > max) throw new Error('Foto vazia ou maior que 8 MB.');
  return blob;
}

// Mantém as URLs de origem na prévia até todas as cópias terminarem.
export async function storeCatalogPhotos(items, upload, cache, progress = () => {}) {
  for (const [index, item] of items.entries()) {
    const src = item.imageUrl;
    progress(index + 1, items.length);
    if (cache.has(src)) continue;
    try {
      const saved = await upload(src, item.id);
      if (!saved || new URL(saved).protocol !== 'https:') throw new Error('A biblioteca não devolveu o link da foto.');
      cache.set(src, saved);
    } catch (error) {
      throw new Error('Não foi possível copiar a foto de “' + item.name + '”. ' + error.message);
    }
  }
  for (const item of items) item.imageUrl = cache.get(item.imageUrl);
}
