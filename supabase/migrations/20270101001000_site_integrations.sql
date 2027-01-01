-- Integrações externas por vitrine (Epic #216 / Sub-issue #218, specs/025-integracoes-delivery, ADR 0019 proposta).
-- Append-only. Isolamento estrito por vitrine no schema private (RLS habilitado, sem acesso direto
-- para anon/authenticated). Credenciais OAuth entram exclusivamente cifradas pelo Worker (AES-GCM
-- com HKDF da INTEGRATIONS_ENCRYPTION_KEY e AAD siteId:provider:externalAccountId).
-- Nenhuma função acessível ao painel retorna ciphertext, tokens ou verifier_ciphertext.
begin;

-- 1. Conexões de integração por vitrine e provedor (ifood, food99).
create table if not exists private.site_integrations (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  provider text not null check (provider in ('ifood', 'food99')),
  external_account_id text not null check (length(btrim(external_account_id)) between 1 and 128),
  merchant_name text null check (merchant_name is null or length(merchant_name) <= 160),
  store_url text null check (store_url is null or (length(store_url) <= 500 and store_url ~ '^https://')),
  status text not null check (
    status in ('pending_authorization', 'connected', 'reconnect_required', 'disconnected', 'error')
  ),
  status_reason text null check (status_reason is null or status_reason ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  checkout_enabled boolean not null default false,
  checkout_mode text not null default 'assisted_handoff' check (
    checkout_mode in ('assisted_handoff', 'direct_cart')
  ),
  homologated boolean not null default false,
  scopes text[] not null default '{}'::text[],
  connected_by uuid null references auth.users(id) on delete set null,
  connected_at timestamptz null,
  last_synced_at timestamptz null,
  expires_at timestamptz null,
  updated_at timestamptz not null default now(),
  unique (site_id, provider)
);

create index if not exists idx_site_integrations_site_id
  on private.site_integrations(site_id);
create index if not exists idx_site_integrations_connected_by
  on private.site_integrations(connected_by)
  where connected_by is not null;

-- 2. Credenciais cifradas (nunca retornadas às RPCs do painel).
create table if not exists private.site_integration_credentials (
  integration_id uuid primary key references private.site_integrations(id) on delete cascade,
  access_token_ciphertext text not null check (
    access_token_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
    and length(access_token_ciphertext) <= 8192
  ),
  refresh_token_ciphertext text null check (
    refresh_token_ciphertext is null or (
      refresh_token_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
      and length(refresh_token_ciphertext) <= 8192
    )
  ),
  expires_at timestamptz null,
  refreshed_at timestamptz not null default now(),
  key_version integer not null default 1 check (key_version between 1 and 32767)
);

-- 3. Estados OAuth de uso único (apenas hash SHA-256 do nonce e verifier cifrado).
create table if not exists private.site_integration_oauth_states (
  nonce_hash text primary key check (nonce_hash ~ '^[a-f0-9]{64}$'),
  site_id uuid not null references public.sites(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('ifood', 'food99')),
  verifier_ciphertext text null check (
    verifier_ciphertext is null or (
      verifier_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
      and length(verifier_ciphertext) <= 4096
    )
  ),
  external_hint text null check (external_hint is null or length(external_hint) <= 256),
  expires_at timestamptz not null,
  consumed_at timestamptz null,
  created_at timestamptz not null default now()
);

create index if not exists idx_site_integration_oauth_states_site_id
  on private.site_integration_oauth_states(site_id);
create index if not exists idx_site_integration_oauth_states_user_id
  on private.site_integration_oauth_states(user_id);
create index if not exists idx_site_integration_oauth_states_expires_at
  on private.site_integration_oauth_states(expires_at);

-- 4. Registro de sincronizações (sem payloads brutos, sem tokens, sem PII).
create table if not exists private.site_integration_sync_logs (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  integration_id uuid null references private.site_integrations(id) on delete set null,
  provider text not null check (provider in ('ifood', 'food99')),
  mode text not null check (mode in ('official_oauth', 'assisted_file')),
  status text not null check (status in ('running', 'succeeded', 'partial', 'failed')),
  items_imported integer not null default 0 check (items_imported >= 0),
  items_updated integer not null default 0 check (items_updated >= 0),
  items_skipped integer not null default 0 check (items_skipped >= 0),
  warnings_count integer not null default 0 check (warnings_count >= 0),
  error_code text null check (error_code is null or error_code ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  triggered_by uuid null references auth.users(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz null
);

create index if not exists idx_site_integration_sync_logs_site_started
  on private.site_integration_sync_logs(site_id, started_at desc);
create index if not exists idx_site_integration_sync_logs_integration_id
  on private.site_integration_sync_logs(integration_id)
  where integration_id is not null;
create index if not exists idx_site_integration_sync_logs_triggered_by
  on private.site_integration_sync_logs(triggered_by)
  where triggered_by is not null;

-- Habilita RLS e bloqueia qualquer acesso direto de public, anon e authenticated.
alter table private.site_integrations enable row level security;
alter table private.site_integration_credentials enable row level security;
alter table private.site_integration_oauth_states enable row level security;
alter table private.site_integration_sync_logs enable row level security;

revoke all on table
  private.site_integrations,
  private.site_integration_credentials,
  private.site_integration_oauth_states,
  private.site_integration_sync_logs
from public, anon, authenticated;

-- 5. Funções auxiliares privadas.
create or replace function private.site_integration_audit(
  target_site uuid,
  actor uuid,
  target_action text,
  target_entity_id text,
  target_summary jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if actor is null then
    return;
  end if;
  insert into public.audit_logs (site_id, actor_user_id, action, entity_type, entity_id, summary)
  values (
    target_site,
    actor,
    target_action,
    'site_integration',
    target_entity_id,
    coalesce(target_summary, '{}'::jsonb)
  );
end;
$$;
revoke all on function private.site_integration_audit(uuid, uuid, text, text, jsonb)
  from public, anon, authenticated;

create or replace function private.site_integrations_status(target_site uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'siteId', target_site,
    'integrations', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', si.id,
          'siteId', si.site_id,
          'provider', si.provider,
          'externalAccountId', si.external_account_id,
          'merchantName', si.merchant_name,
          'storeUrl', si.store_url,
          'status', si.status,
          'statusReason', si.status_reason,
          'checkoutEnabled', si.checkout_enabled,
          'checkoutMode', si.checkout_mode,
          'homologated', si.homologated,
          'scopes', to_jsonb(si.scopes),
          'connectedAt', si.connected_at,
          'lastSyncedAt', si.last_synced_at,
          'expiresAt', si.expires_at,
          'updatedAt', si.updated_at,
          'hasCredentials', exists (
            select 1
            from private.site_integration_credentials sc
            where sc.integration_id = si.id
          )
        )
        order by si.provider
      )
      from private.site_integrations si
      where si.site_id = target_site
    ), '[]'::jsonb),
    'syncLogs', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'integrationId', l.integration_id,
          'provider', l.provider,
          'mode', l.mode,
          'status', l.status,
          'itemsImported', l.items_imported,
          'itemsUpdated', l.items_updated,
          'itemsSkipped', l.items_skipped,
          'warningsCount', l.warnings_count,
          'errorCode', l.error_code,
          'startedAt', l.started_at,
          'finishedAt', l.finished_at
        )
        order by l.started_at desc
      )
      from (
        select sl.*
        from private.site_integration_sync_logs sl
        where sl.site_id = target_site
        order by sl.started_at desc
        limit 20
      ) l
    ), '[]'::jsonb)
  );
$$;
revoke all on function private.site_integrations_status(uuid) from public, anon, authenticated;

-- 6. RPCs autenticadas para o painel (verificam auth.uid() e vínculo com a vitrine).
create or replace function public.read_site_integrations(target_site uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not private.has_site_role(target_site, array['owner', 'admin', 'editor', 'viewer']) then
    raise exception using errcode = '42501', message = 'SITE_NOT_FOUND';
  end if;
  return private.site_integrations_status(target_site);
end;
$$;
revoke all on function public.read_site_integrations(uuid) from public, anon;
grant execute on function public.read_site_integrations(uuid) to authenticated;

create or replace function public.disconnect_site_integration(
  target_site uuid,
  target_provider text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  integration_row private.site_integrations%rowtype;
begin
  if (select auth.uid()) is null
     or not private.has_site_role(target_site, array['owner', 'admin']) then
    raise exception using errcode = '42501', message = 'SITE_NOT_FOUND';
  end if;
  if target_provider not in ('ifood', 'food99') then
    raise exception using errcode = '22023', message = 'INTEGRATION_PROVIDER_INVALID';
  end if;
  select *
  into integration_row
  from private.site_integrations
  where site_id = target_site and provider = target_provider
  for update;
  if found then
    delete from private.site_integration_credentials
    where integration_id = integration_row.id;
    update private.site_integrations
    set
      status = 'disconnected',
      status_reason = 'owner_disconnect',
      checkout_enabled = false,
      scopes = '{}'::text[],
      expires_at = null,
      updated_at = now()
    where id = integration_row.id;
    perform private.record_audit_log(
      target_site,
      'site_integration_disconnect',
      'site_integration',
      integration_row.id::text,
      jsonb_build_object('provider', target_provider, 'reason', 'owner_disconnect')
    );
  end if;
  return private.site_integrations_status(target_site);
end;
$$;
revoke all on function public.disconnect_site_integration(uuid, text) from public, anon;
grant execute on function public.disconnect_site_integration(uuid, text) to authenticated;

-- 7. RPCs exclusivas do Worker (service_role).
create or replace function public.service_create_integration_oauth_state(
  target_nonce_hash text,
  target_site uuid,
  target_user uuid,
  target_provider text,
  target_verifier_ciphertext text default null,
  target_external_hint text default null,
  ttl_seconds integer default 600
)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.site_integration_oauth_states
  where expires_at < now() - interval '1 day';

  insert into private.site_integration_oauth_states (
    nonce_hash,
    site_id,
    user_id,
    provider,
    verifier_ciphertext,
    external_hint,
    expires_at
  ) values (
    target_nonce_hash,
    target_site,
    target_user,
    target_provider,
    target_verifier_ciphertext,
    target_external_hint,
    now() + make_interval(secs => least(greatest(coalesce(ttl_seconds, 600), 60), 900))
  );
$$;
revoke all on function public.service_create_integration_oauth_state(
  text, uuid, uuid, text, text, text, integer
) from public, anon, authenticated;

-- Consumo atômico de uso único: estado expirado, já consumido ou de outra vitrine/usuário/provedor não casa.
create or replace function public.service_consume_integration_oauth_state(
  target_nonce_hash text,
  target_site uuid default null,
  target_user uuid default null,
  target_provider text default null
)
returns table (
  site_id uuid,
  user_id uuid,
  provider text,
  verifier_ciphertext text,
  external_hint text
)
language sql
security definer
set search_path = ''
as $$
  update private.site_integration_oauth_states s
  set consumed_at = now()
  where s.nonce_hash = target_nonce_hash
    and s.consumed_at is null
    and s.expires_at > now()
    and (target_site is null or s.site_id = target_site)
    and (target_user is null or s.user_id = target_user)
    and (target_provider is null or s.provider = target_provider)
  returning s.site_id, s.user_id, s.provider, s.verifier_ciphertext, s.external_hint;
$$;
revoke all on function public.service_consume_integration_oauth_state(text, uuid, uuid, text)
  from public, anon, authenticated;

create or replace function public.service_upsert_site_integration_connection(
  target_site uuid,
  actor uuid,
  target_provider text,
  target_external_account_id text,
  target_merchant_name text default null,
  target_store_url text default null,
  target_status text default 'connected',
  target_status_reason text default null,
  target_checkout_enabled boolean default false,
  target_checkout_mode text default 'assisted_handoff',
  target_homologated boolean default false,
  target_scopes text[] default '{}'::text[],
  target_access_token_ciphertext text default null,
  target_refresh_token_ciphertext text default null,
  target_expires_at timestamptz default null,
  target_key_version integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing private.site_integrations%rowtype;
  account_changed boolean := false;
  v_integration_id uuid;
begin
  if target_provider not in ('ifood', 'food99') then
    raise exception using errcode = '22023', message = 'INTEGRATION_PROVIDER_INVALID';
  end if;
  if target_status = 'connected' and target_access_token_ciphertext is null then
    raise exception using errcode = '22023', message = 'INTEGRATION_CREDENTIAL_REQUIRED';
  end if;

  select *
  into existing
  from private.site_integrations
  where site_id = target_site and provider = target_provider
  for update;

  account_changed := found and existing.external_account_id <> target_external_account_id;

  insert into private.site_integrations (
    site_id,
    provider,
    external_account_id,
    merchant_name,
    store_url,
    status,
    status_reason,
    checkout_enabled,
    checkout_mode,
    homologated,
    scopes,
    connected_by,
    connected_at,
    expires_at,
    updated_at
  ) values (
    target_site,
    target_provider,
    target_external_account_id,
    target_merchant_name,
    target_store_url,
    target_status,
    target_status_reason,
    coalesce(target_checkout_enabled, false),
    coalesce(target_checkout_mode, 'assisted_handoff'),
    coalesce(target_homologated, false),
    coalesce(target_scopes, '{}'::text[]),
    actor,
    case when target_status = 'connected' then now() else null end,
    target_expires_at,
    now()
  )
  on conflict (site_id, provider) do update set
    external_account_id = excluded.external_account_id,
    merchant_name = excluded.merchant_name,
    store_url = excluded.store_url,
    status = excluded.status,
    status_reason = excluded.status_reason,
    checkout_enabled = excluded.checkout_enabled,
    checkout_mode = excluded.checkout_mode,
    homologated = excluded.homologated,
    scopes = excluded.scopes,
    connected_by = coalesce(excluded.connected_by, private.site_integrations.connected_by),
    connected_at = case
      when excluded.status = 'connected' then now()
      else private.site_integrations.connected_at
    end,
    expires_at = excluded.expires_at,
    updated_at = now()
  returning id into v_integration_id;

  if account_changed then
    delete from private.site_integration_credentials
    where site_integration_credentials.integration_id = v_integration_id;
  end if;

  if target_access_token_ciphertext is not null then
    insert into private.site_integration_credentials (
      integration_id,
      access_token_ciphertext,
      refresh_token_ciphertext,
      expires_at,
      refreshed_at,
      key_version
    ) values (
      v_integration_id,
      target_access_token_ciphertext,
      target_refresh_token_ciphertext,
      target_expires_at,
      now(),
      coalesce(target_key_version, 1)
    )
    on conflict (integration_id) do update set
      access_token_ciphertext = excluded.access_token_ciphertext,
      refresh_token_ciphertext = coalesce(
        excluded.refresh_token_ciphertext,
        private.site_integration_credentials.refresh_token_ciphertext
      ),
      expires_at = excluded.expires_at,
      refreshed_at = now(),
      key_version = excluded.key_version;
  end if;

  perform private.site_integration_audit(
    target_site,
    actor,
    case
      when existing.id is null then 'site_integration_connect'
      when account_changed then 'site_integration_rebind'
      else 'site_integration_update'
    end,
    v_integration_id::text,
    jsonb_build_object(
      'provider', target_provider,
      'status', target_status,
      'homologated', coalesce(target_homologated, false)
    )
  );

  return private.site_integrations_status(target_site);
end;
$$;
revoke all on function public.service_upsert_site_integration_connection(
  uuid, uuid, text, text, text, text, text, text, boolean, text, boolean, text[], text, text, timestamptz, integer
) from public, anon, authenticated;

create or replace function public.service_read_site_integration_credentials(
  target_site uuid,
  target_provider text
)
returns table (
  integration_id uuid,
  site_id uuid,
  provider text,
  external_account_id text,
  merchant_name text,
  store_url text,
  status text,
  checkout_enabled boolean,
  checkout_mode text,
  homologated boolean,
  scopes text[],
  access_token_ciphertext text,
  refresh_token_ciphertext text,
  expires_at timestamptz,
  key_version integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    si.id,
    si.site_id,
    si.provider,
    si.external_account_id,
    si.merchant_name,
    si.store_url,
    si.status,
    si.checkout_enabled,
    si.checkout_mode,
    si.homologated,
    si.scopes,
    sc.access_token_ciphertext,
    sc.refresh_token_ciphertext,
    sc.expires_at,
    sc.key_version
  from private.site_integrations si
  join private.site_integration_credentials sc on sc.integration_id = si.id
  where si.site_id = target_site and si.provider = target_provider;
$$;
revoke all on function public.service_read_site_integration_credentials(uuid, text)
  from public, anon, authenticated;

create or replace function public.service_rotate_site_integration_credentials(
  target_integration uuid,
  old_access_ciphertext text,
  new_access_ciphertext text,
  new_refresh_ciphertext text default null,
  new_key_version integer default 1,
  new_expires_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated_site uuid;
begin
  update private.site_integration_credentials
  set
    access_token_ciphertext = new_access_ciphertext,
    refresh_token_ciphertext = coalesce(new_refresh_ciphertext, refresh_token_ciphertext),
    key_version = new_key_version,
    expires_at = coalesce(new_expires_at, expires_at),
    refreshed_at = now()
  where integration_id = target_integration
    and access_token_ciphertext = old_access_ciphertext
    and key_version <= new_key_version;

  if not found then
    return false;
  end if;

  update private.site_integrations
  set
    expires_at = coalesce(new_expires_at, expires_at),
    status = case when status = 'reconnect_required' then 'connected' else status end,
    status_reason = case when status = 'reconnect_required' then null else status_reason end,
    updated_at = now()
  where id = target_integration
  returning site_id into updated_site;

  return updated_site is not null;
end;
$$;
revoke all on function public.service_rotate_site_integration_credentials(
  uuid, text, text, text, integer, timestamptz
) from public, anon, authenticated;

create or replace function public.service_record_site_integration_sync(
  target_site uuid,
  target_provider text,
  target_integration uuid default null,
  target_mode text default 'official_oauth',
  target_status text default 'succeeded',
  target_items_imported integer default 0,
  target_items_updated integer default 0,
  target_items_skipped integer default 0,
  target_warnings_count integer default 0,
  target_error_code text default null,
  target_triggered_by uuid default null,
  target_started_at timestamptz default now(),
  target_finished_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  matched_integration uuid;
  log_row private.site_integration_sync_logs%rowtype;
begin
  if target_integration is not null then
    select si.id
    into matched_integration
    from private.site_integrations si
    where si.id = target_integration
      and si.site_id = target_site
      and si.provider = target_provider;
    if matched_integration is null then
      raise exception using errcode = '42501', message = 'SITE_INTEGRATION_MISMATCH';
    end if;
  end if;

  insert into private.site_integration_sync_logs (
    site_id,
    integration_id,
    provider,
    mode,
    status,
    items_imported,
    items_updated,
    items_skipped,
    warnings_count,
    error_code,
    triggered_by,
    started_at,
    finished_at
  ) values (
    target_site,
    matched_integration,
    target_provider,
    target_mode,
    target_status,
    greatest(coalesce(target_items_imported, 0), 0),
    greatest(coalesce(target_items_updated, 0), 0),
    greatest(coalesce(target_items_skipped, 0), 0),
    greatest(coalesce(target_warnings_count, 0), 0),
    target_error_code,
    target_triggered_by,
    coalesce(target_started_at, now()),
    case when target_status = 'running' then null else coalesce(target_finished_at, now()) end
  )
  returning * into log_row;

  if matched_integration is not null and target_status in ('succeeded', 'partial') then
    update private.site_integrations
    set
      last_synced_at = coalesce(log_row.finished_at, now()),
      updated_at = now()
    where id = matched_integration;
  end if;

  return jsonb_build_object(
    'id', log_row.id,
    'siteId', log_row.site_id,
    'integrationId', log_row.integration_id,
    'provider', log_row.provider,
    'mode', log_row.mode,
    'status', log_row.status,
    'itemsImported', log_row.items_imported,
    'itemsUpdated', log_row.items_updated,
    'itemsSkipped', log_row.items_skipped,
    'warningsCount', log_row.warnings_count,
    'errorCode', log_row.error_code,
    'startedAt', log_row.started_at,
    'finishedAt', log_row.finished_at
  );
end;
$$;
revoke all on function public.service_record_site_integration_sync(
  uuid, text, uuid, text, text, integer, integer, integer, integer, text, uuid, timestamptz, timestamptz
) from public, anon, authenticated;

create or replace function public.service_disconnect_site_integration(
  target_site uuid,
  target_provider text,
  actor uuid default null,
  target_reason text default 'owner_disconnect'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  integration_row private.site_integrations%rowtype;
begin
  if target_provider not in ('ifood', 'food99') then
    raise exception using errcode = '22023', message = 'INTEGRATION_PROVIDER_INVALID';
  end if;
  select *
  into integration_row
  from private.site_integrations
  where site_id = target_site and provider = target_provider
  for update;
  if found then
    delete from private.site_integration_credentials
    where integration_id = integration_row.id;
    update private.site_integrations
    set
      status = 'disconnected',
      status_reason = coalesce(target_reason, 'owner_disconnect'),
      checkout_enabled = false,
      scopes = '{}'::text[],
      expires_at = null,
      updated_at = now()
    where id = integration_row.id;
    perform private.site_integration_audit(
      target_site,
      actor,
      'site_integration_disconnect',
      integration_row.id::text,
      jsonb_build_object('provider', target_provider, 'reason', coalesce(target_reason, 'owner_disconnect'))
    );
  end if;
  return private.site_integrations_status(target_site);
end;
$$;
revoke all on function public.service_disconnect_site_integration(uuid, text, uuid, text)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.service_create_integration_oauth_state(
      text, uuid, uuid, text, text, text, integer
    ) to service_role;
    grant execute on function public.service_consume_integration_oauth_state(
      text, uuid, uuid, text
    ) to service_role;
    grant execute on function public.service_upsert_site_integration_connection(
      uuid, uuid, text, text, text, text, text, text, boolean, text, boolean, text[], text, text, timestamptz, integer
    ) to service_role;
    grant execute on function public.service_read_site_integration_credentials(uuid, text)
      to service_role;
    grant execute on function public.service_rotate_site_integration_credentials(
      uuid, text, text, text, integer, timestamptz
    ) to service_role;
    grant execute on function public.service_record_site_integration_sync(
      uuid, text, uuid, text, text, integer, integer, integer, integer, text, uuid, timestamptz, timestamptz
    ) to service_role;
    grant execute on function public.service_disconnect_site_integration(uuid, text, uuid, text)
      to service_role;
  end if;
end;
$$;

-- 8. Métricas agregadas de checkout assistido/externo (preserva as 8 métricas existentes).
create or replace function private.site_metric_names()
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select array[
    'visit', 'item_view', 'item_select', 'whatsapp_order', 'route_click', 'qr_visit',
    'notify_click', 'payment_link_click',
    'integration_checkout_click', 'integration_checkout_ifood', 'integration_checkout_food99'
  ]::text[];
$$;
revoke all on function private.site_metric_names() from public;

commit;
