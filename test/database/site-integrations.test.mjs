import { PGlite } from '@electric-sql/pglite';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  currentIntegrationsKeyVersion,
  openIntegrationSecret,
  reencryptIntegrationSecret,
  sealIntegrationSecret,
  sha256Hex
} from '../../src/integrations/crypto.mjs';
import {
  FORBIDDEN_PUBLIC_KEYS,
  assertNoPrivateLeakage,
  compilePublicStorefront
} from '../../src/publication-engine.mjs';

const OWNER_A = '10000000-0000-0000-0000-0000000000a1';
const ADMIN_A = '10000000-0000-0000-0000-0000000000a2';
const EDITOR_A = '10000000-0000-0000-0000-0000000000a3';
const OWNER_B = '10000000-0000-0000-0000-0000000000b1';
const SITE_A = '20000000-0000-0000-0000-0000000000a1';
const SITE_B = '20000000-0000-0000-0000-0000000000b1';
const KEY_V1 = 'chave-mestria-v1-com-mais-de-trinta-e-dois-caracteres-001';
const KEY_V2 = 'chave-mestria-v2-rotacionada-mais-de-trinta-e-dois-bytes-002';

async function setupDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon, service_role;
    grant execute on function auth.uid() to authenticated, anon, service_role;
  `);
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const migrationsDir = resolve(root, 'supabase/migrations');
  for (const file of (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(await readFile(resolve(migrationsDir, file), 'utf8'));
  }
  for (const id of [OWNER_A, ADMIN_A, EDITOR_A, OWNER_B]) {
    await db.query('insert into auth.users (id) values ($1)', [id]);
  }
  await db.query(
    'insert into public.sites(id, owner_user_id, slug, name) values ($1, $2, $3, $4)',
    [SITE_A, OWNER_A, 'forno-a', 'Forno A']
  );
  await db.query(
    'insert into public.sites(id, owner_user_id, slug, name) values ($1, $2, $3, $4)',
    [SITE_B, OWNER_B, 'outra-b', 'Outra B']
  );
  await db.query(
    "insert into public.site_memberships(site_id, user_id, role) values ($1, $2, 'admin'), ($1, $3, 'editor')",
    [SITE_A, ADMIN_A, EDITOR_A]
  );
  return db;
}

async function as(db, role, userId, fn) {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${role}`);
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? '']);
    const result = await fn();
    await db.exec('commit');
    return result;
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}

const rpc = (db, role, userId, sql, params) => as(db, role, userId, () => db.query(sql, params));
const service = (db, sql, params) => rpc(db, 'service_role', null, sql, params);

test('site_integrations: RLS estrito entre Vitrine A e Vitrine B e leitura de tokens restrita a service_role', async () => {
  const db = await setupDb();
  const envV1 = { INTEGRATIONS_ENCRYPTION_KEY: KEY_V1, INTEGRATIONS_KEY_VERSION: '1' };
  const sealedAccess = await sealIntegrationSecret('TOKEN-SECRETO-A', {
    siteId: SITE_A, provider: 'ifood', externalAccountId: 'merchant-a'
  }, envV1);
  const sealedRefresh = await sealIntegrationSecret('REFRESH-SECRETO-A', {
    siteId: SITE_A, provider: 'ifood', externalAccountId: 'merchant-a'
  }, envV1);

  await service(
    db,
    `select public.service_upsert_site_integration_connection(
      $1, $2, 'ifood', 'merchant-a', 'Forno A', 'https://www.ifood.com.br/delivery/bh/forno-a/1',
      'connected', null, true, 'assisted_handoff', false, array['catalog:read'], $3, $4, null, $5
    ) as s`,
    [SITE_A, OWNER_A, sealedAccess.ciphertext, sealedRefresh.ciphertext, sealedAccess.keyVersion]
  );

  // Tabelas privadas fechadas para anon e authenticated
  for (const table of [
    'site_integrations',
    'site_integration_credentials',
    'site_integration_oauth_states',
    'site_integration_sync_logs'
  ]) {
    await assert.rejects(rpc(db, 'authenticated', OWNER_A, `select * from private.${table}`), /permission denied/);
    await assert.rejects(rpc(db, 'anon', null, `select * from private.${table}`), /permission denied/);
  }

  // RPCs exclusivas de service_role negadas para authenticated e anon
  await assert.rejects(
    rpc(db, 'authenticated', OWNER_A, "select * from public.service_read_site_integration_credentials($1, 'ifood')", [SITE_A]),
    /permission denied/
  );
  await assert.rejects(
    rpc(db, 'anon', null, "select * from public.service_read_site_integration_credentials($1, 'ifood')", [SITE_A]),
    /permission denied/
  );
  await assert.rejects(
    rpc(db, 'authenticated', OWNER_B, "select public.service_disconnect_site_integration($1, 'ifood', $2, 'ataque')", [SITE_A, OWNER_B]),
    /permission denied/
  );

  // Equipe da Vitrine A lê status sem ciphertext nem segredos
  const statusEditor = (await rpc(db, 'authenticated', EDITOR_A, 'select public.read_site_integrations($1) as s', [SITE_A])).rows[0].s;
  const serialized = JSON.stringify(statusEditor);
  assert.ok(!serialized.includes(sealedAccess.ciphertext));
  assert.ok(!serialized.includes(sealedRefresh.ciphertext));
  assert.ok(!serialized.includes('TOKEN-SECRETO-A'));

  // Vitrine B não pode ler nem desconectar Vitrine A; editor não pode desconectar
  await assert.rejects(rpc(db, 'authenticated', OWNER_B, 'select public.read_site_integrations($1)', [SITE_A]), /SITE_NOT_FOUND/);
  await assert.rejects(rpc(db, 'authenticated', OWNER_B, "select public.disconnect_site_integration($1, 'ifood')", [SITE_A]), /SITE_NOT_FOUND/);
  await assert.rejects(rpc(db, 'authenticated', EDITOR_A, "select public.disconnect_site_integration($1, 'ifood')", [SITE_A]), /SITE_NOT_FOUND/);

  // Somente service_role consegue ler ciphertext e decifrar com AAD correta
  const creds = (await service(db, "select * from public.service_read_site_integration_credentials($1, 'ifood')", [SITE_A])).rows[0];
  assert.equal(creds.access_token_ciphertext, sealedAccess.ciphertext);
  assert.equal(
    await openIntegrationSecret(creds.access_token_ciphertext, {
      siteId: SITE_A, provider: 'ifood', externalAccountId: 'merchant-a'
    }, envV1),
    'TOKEN-SECRETO-A'
  );

  // Sync log valida pertencimento site_id + provider (bloqueia cruzar Vitrine B com integração A)
  await assert.rejects(
    service(
      db,
      `select public.service_record_site_integration_sync(
        $1, 'ifood', $2, 'official_oauth', 'succeeded', 1, 0, 0, 0, null, $3
      )`,
      [SITE_B, creds.integration_id, OWNER_B]
    ),
    /SITE_INTEGRATION_MISMATCH/
  );

  // Admin/Owner da Vitrine A desconecta, apaga credencial e registra auditoria
  await rpc(db, 'authenticated', ADMIN_A, "select public.disconnect_site_integration($1, 'ifood')", [SITE_A]);
  assert.equal((await db.query('select count(*)::int as n from private.site_integration_credentials')).rows[0].n, 0);
  const audit = await db.query("select action from public.audit_logs where site_id = $1 and action = 'site_integration_disconnect'", [SITE_A]);
  assert.equal(audit.rows.length, 1);
});

test('site_integrations: oauth_state rejeita inválido, expirado, de outra vitrine/usuário/provedor e reutilizado', async () => {
  const db = await setupDb();
  const hashA = await sha256Hex('nonce-valido-vitrine-a');
  const hashExp = await sha256Hex('nonce-expirado-vitrine-a');
  const hashBad = await sha256Hex('nonce-inexistente');

  await service(
    db,
    "select public.service_create_integration_oauth_state($1, $2, $3, 'ifood', null, 'hint', 600)",
    [hashA, SITE_A, OWNER_A]
  );

  // Inválido
  assert.equal((await service(db, "select * from public.service_consume_integration_oauth_state($1, $2, $3, 'ifood')", [hashBad, SITE_A, OWNER_A])).rows.length, 0);
  // Outra vitrine (não deve queimar o state original!)
  assert.equal((await service(db, "select * from public.service_consume_integration_oauth_state($1, $2, $3, 'ifood')", [hashA, SITE_B, OWNER_A])).rows.length, 0);
  // Outro usuário
  assert.equal((await service(db, "select * from public.service_consume_integration_oauth_state($1, $2, $3, 'ifood')", [hashA, SITE_A, OWNER_B])).rows.length, 0);
  // Outro provedor
  assert.equal((await service(db, "select * from public.service_consume_integration_oauth_state($1, $2, $3, 'food99')", [hashA, SITE_A, OWNER_A])).rows.length, 0);
  // Consumo legítimo (uso único)
  const first = (await service(db, "select * from public.service_consume_integration_oauth_state($1, $2, $3, 'ifood')", [hashA, SITE_A, OWNER_A])).rows;
  assert.equal(first.length, 1);
  assert.equal(first[0].site_id, SITE_A);
  // Reutilização recusada
  assert.equal((await service(db, "select * from public.service_consume_integration_oauth_state($1, $2, $3, 'ifood')", [hashA, SITE_A, OWNER_A])).rows.length, 0);

  // Estado expirado recusado
  await service(
    db,
    "select public.service_create_integration_oauth_state($1, $2, $3, 'food99', null, null, 60)",
    [hashExp, SITE_A, OWNER_A]
  );
  await db.query("update private.site_integration_oauth_states set expires_at = now() - interval '1 minute' where nonce_hash = $1", [hashExp]);
  assert.equal((await service(db, "select * from public.service_consume_integration_oauth_state($1, $2, $3, 'food99')", [hashExp, SITE_A, OWNER_A])).rows.length, 0);
});

test('site_integrations: AES-GCM com AAD, rotação de chaves e atualização condicional no banco', async () => {
  const db = await setupDb();
  const contextA = { siteId: SITE_A, provider: 'ifood', externalAccountId: 'merchant-rot' };
  const contextB = { siteId: SITE_B, provider: 'ifood', externalAccountId: 'merchant-rot' };
  const envV1 = { INTEGRATIONS_ENCRYPTION_KEY: KEY_V1, INTEGRATIONS_KEY_VERSION: '1' };
  const envDual = {
    INTEGRATIONS_ENCRYPTION_KEY: KEY_V2,
    INTEGRATIONS_ENCRYPTION_KEY_PREVIOUS: KEY_V1,
    INTEGRATIONS_KEY_VERSION: '2'
  };
  const envV2Only = { INTEGRATIONS_ENCRYPTION_KEY: KEY_V2, INTEGRATIONS_KEY_VERSION: '2' };
  const secret = 'SEGREDO-CRED-ROTACAO-999';

  const v1 = await sealIntegrationSecret(secret, contextA, envV1);
  assert.equal(v1.keyVersion, 1);
  assert.ok(!v1.ciphertext.includes(secret));

  // AAD de outra vitrine falha sem vazar o segredo
  await assert.rejects(openIntegrationSecret(v1.ciphertext, contextB, envV1), (err) => {
    assert.equal(err.message, 'INTEGRATION_SECRET_UNREADABLE');
    assert.ok(!err.message.includes(secret));
    return true;
  });

  // Em janela dupla (v2 + previous v1), lê v1 e recifra para v2
  assert.equal(await openIntegrationSecret(v1.ciphertext, contextA, envDual), secret);
  assert.equal(currentIntegrationsKeyVersion(envDual), 2);
  const v2 = await reencryptIntegrationSecret(v1.ciphertext, contextA, envDual);
  assert.equal(v2.keyVersion, 2);
  assert.notEqual(v2.ciphertext, v1.ciphertext);
  assert.equal(await openIntegrationSecret(v2.ciphertext, contextA, envV2Only), secret);

  // Grava v1 e valida rotação condicional no banco
  await service(
    db,
    `select public.service_upsert_site_integration_connection(
      $1, $2, 'ifood', 'merchant-rot', 'Forno A', null, 'connected', null, false, 'assisted_handoff', false, array[]::text[], $3, null, null, 1
    )`,
    [SITE_A, OWNER_A, v1.ciphertext]
  );
  const row = (await service(db, "select * from public.service_read_site_integration_credentials($1, 'ifood')", [SITE_A])).rows[0];
  const staleRotate = (await service(
    db,
    'select public.service_rotate_site_integration_credentials($1, $2, $3, null, 2, null) as ok',
    [row.integration_id, v2.ciphertext, v2.ciphertext]
  )).rows[0].ok;
  assert.equal(staleRotate, false);

  const okRotate = (await service(
    db,
    'select public.service_rotate_site_integration_credentials($1, $2, $3, null, 2, null) as ok',
    [row.integration_id, v1.ciphertext, v2.ciphertext]
  )).rows[0].ok;
  assert.equal(okRotate, true);

  const updated = (await db.query('select access_token_ciphertext, key_version from private.site_integration_credentials')).rows[0];
  assert.deepEqual(updated, { access_token_ciphertext: v2.ciphertext, key_version: 2 });
});

test('site_integrations: métricas SQL espelham o código e assertNoPrivateLeakage bloqueia vazamento aninhado', async () => {
  const db = await setupDb();
  const metricNames = (await db.query('select private.site_metric_names() as names')).rows[0].names;
  assert.ok(metricNames.includes('integration_checkout_click'));
  assert.ok(metricNames.includes('integration_checkout_ifood'));
  assert.ok(metricNames.includes('integration_checkout_food99'));
  assert.ok(metricNames.includes('whatsapp_order'));

  const draft = {
    schemaVersion: 1,
    template: 'pizzeria-v1',
    slug: 'forno-a',
    businessName: 'Forno A',
    whatsapp: '553135828479',
    deliveryPlatforms: {
      ifood: {
        storeUrl: 'https://www.ifood.com.br/delivery/bh/forno-a/1',
        enabled: true,
        checkoutMode: 'assisted_handoff'
      }
    },
    categories: [{
      id: 'pizzas',
      name: 'Pizzas',
      items: [{
        id: 'pizza-1',
        name: 'Marguerita',
        priceCents: 3990,
        active: true,
        externalRef: {
          provider: 'ifood',
          merchantId: 'segredo-merchant',
          externalCategoryId: 'cat-segredo',
          externalItemId: 'dish-1',
          syncedAt: '2027-01-01T18:00:00.000Z'
        },
        externalProtectedFields: ['priceCents']
      }]
    }]
  };

  const { menu } = await compilePublicStorefront(
    draft,
    { slug: 'forno-a', name: 'Forno A', template: 'pizzeria-v1' },
    { revision: 1 }
  );
  assert.doesNotThrow(() => assertNoPrivateLeakage(menu));

  // Qualquer chave proibida aninhada em qualquer nível deve ser bloqueada antes do snapshot
  for (const forbiddenKey of ['provider', 'merchantId', 'externalCategoryId', 'syncedAt', 'externalRef', 'access_token', 'refresh_token', 'tokenCiphertext', 'clientSecret', 'userCode']) {
    assert.ok(FORBIDDEN_PUBLIC_KEYS.includes(forbiddenKey), `Chave ausente em FORBIDDEN_PUBLIC_KEYS: ${forbiddenKey}`);
    const leaked = structuredClone(menu);
    leaked.categories[0].items[0].externalBridge.ifood.nested = [{ [forbiddenKey]: 'valor-sensivel' }];
    assert.throws(
      () => assertNoPrivateLeakage(leaked),
      { code: 'PRIVATE_FIELD_LEAKAGE' },
      `Deveria bloquear chave aninhada proibida: ${forbiddenKey}`
    );
  }
});
