import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiHandler } from '../workers/api.mjs';
import { startColetivo, finishColetivo, hasColetivoCallback } from '../web/portal/coletivo-login.mjs';

const origin = 'https://painel.inspira.dev.br';
const config = { PORTAL_ORIGIN: origin, supabaseUrl: 'https://local.supabase.co', publishableKey: 'sb_publishable_123456789012345678901234567890', coletivoEnabled: true };

test('A configuração do Worker só ativa o Coletivo por opção explícita', async () => {
  const api = createApiHandler();
  for (const flag of [undefined, 'false', 'true']) {
    const result = await api.fetch(new Request(origin+'/api/auth/config'), {
      SUPABASE_URL: config.supabaseUrl, SUPABASE_ANON_KEY: config.publishableKey,
      COLETIVO_SSO_ENABLED: flag, VITRINE_OAUTH_SECRET: 'private-example'
    });
    const data = await result.json();
    assert.equal(result.status, 200);
    assert.equal(Boolean(data.coletivoEnabled), flag === 'true');
    assert.ok(!JSON.stringify(data).includes('private-example'));
  }
});

test('Coletivo preserva a sessão local, exige PKCE e permite nova tentativa após recusa', async t => {
  const map = new Map();
  const location = { origin, href:origin+'/', assign(url){this.href=String(url);} };
  globalThis.window = {location, history:{replaceState(a,b,url){location.href=String(url);}},
    sessionStorage:{getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}};
  await assert.rejects(startColetivo({...config,coletivoEnabled:false}));
  await startColetivo(config);
  location.href=origin+'/?error=access_denied';
  assert.ok(hasColetivoCallback());
  await assert.rejects(finishColetivo(config));
  assert.equal(location.href,origin+'/');
  await startColetivo(config);
  const url=new URL(location.href);
  assert.equal(url.searchParams.get('provider'),'custom:coletivo');
  assert.equal(url.searchParams.get('redirect_to'),origin+'/');
  const id=crypto.randomUUID();
  const api = createApiHandler({authVerifier: token=>token==='local'?{id}:null});
  let cookie;
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    if (String(path)===config.supabaseUrl+'/auth/v1/token?grant_type=pkce') {
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.parse(options.body).code_verifier));
      assert.equal(Buffer.from(digest).toString('base64url'),url.searchParams.get('code_challenge'));
      return Response.json({access_token:'local',user:{id},expires_in:300,refresh_token:'never-store'});
    }
    assert.equal(path,'/api/auth/session');
    const req = new Request(origin+path,options);
    req.headers.set('Origin',origin);
    const res=await api.fetch(req);
    cookie=res.headers.get('set-cookie');
    return res;
  });
  location.href=origin+'/?code=local-code';
  assert.ok(hasColetivoCallback());
  await finishColetivo(config);
  assert.match(cookie,/HttpOnly/i);
  assert.equal(location.href,origin+'/');
  assert.equal(map.size,0);
  location.href=origin+'/?code=local-code';
  assert.equal(hasColetivoCallback(),false);
  await assert.rejects(finishColetivo(config));
});
