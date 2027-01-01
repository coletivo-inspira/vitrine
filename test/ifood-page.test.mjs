import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceForGuide, pageMarkup } from '../web/portal/ifood-page.mjs';

test('orientações por aparelho, inclusive iPad em modo desktop', () => {
  assert.equal(deviceForGuide({userAgent:'Android'}), 'android');
  assert.equal(deviceForGuide({userAgent:'iPhone'}), 'ios');
  assert.equal(deviceForGuide({platform:'MacIntel', maxTouchPoints:5}), 'ios');
  assert.equal(deviceForGuide({platform:'MacIntel'}), 'desktop');
  assert.equal(deviceForGuide({userAgent:'Windows'}), 'desktop');
});

test('MHTML do Chrome lê só a parte HTML e decodifica preço e acentos', () => {
  const mime = 'MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="abc"\r\n\r\n--abc\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n<html class=3D"x">Caf=C3=A9=\r\n R$ 5,00</html>\r\n--abc\r\nContent-Type: image/png\r\n\r\nfake\r\n--abc--';
  assert.equal(pageMarkup(mime), '<html class="x">Café R$ 5,00</html>');
});

test('arquivo do Safari com documento UTF-8 e erros de formato', () => {
  assert.equal(pageMarkup('bplist00binary<html><body>Suco</body></html>binary'), '<html><body>Suco</body></html>');
  assert.throws(() => pageMarkup('bplist00sem página'), /HTML/);
  assert.throws(() => pageMarkup('%PDF-1.7'), /PDF/);
  assert.throws(() => pageMarkup('https://www.ifood.com.br/delivery/teste'), /link/);
});
