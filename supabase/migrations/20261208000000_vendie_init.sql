-- Vendie initial schema.
-- RLS: default deny; owners read/write their own rows. Stock, budget and purchase
-- rows are never written directly by clients; they only change through the
-- SECURITY DEFINER functions below. Functions named svc_* are callable only by
-- the service role (Edge Functions).

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;

-- ───────────────────────── helpers ─────────────────────────

create or replace function private.new_token() returns text
language sql volatile security definer set search_path = '' as $$
  select translate(rtrim(encode(extensions.gen_random_bytes(18), 'base64'), '='), '+/', '-_')
$$;

create or replace function private.err(code text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception '%', code using errcode = 'P0001', hint = 'vendie';
end $$;

/** keeps created_at, bumps version + updated_at. owner_id is protected by column grants
 *  (clients are never granted UPDATE on it; ON DELETE SET NULL still works). */
create or replace function private.touch_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.created_at := old.created_at;
  new.updated_at := now();
  if to_jsonb(new) ? 'version' then
    new := jsonb_populate_record(new, jsonb_build_object('version', (to_jsonb(old)->>'version')::int + 1));
  end if;
  return new;
end $$;

create or replace function private.valid_transform(t jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select t is not null
     and jsonb_typeof(t) = 'object'
     and coalesce((
       select bool_and(
         jsonb_typeof(t->k) = 'array'
         and jsonb_array_length(t->k) = 3
         and (select bool_and(jsonb_typeof(e) = 'number') from jsonb_array_elements(t->k) e))
       from unnest(array['position','rotation','scale']) k), false)
$$;

/** every {kind:'asset', assetId} in cfg must be an asset owned by p_owner */
create or replace function private.assert_own_assets(p_owner uuid, cfg jsonb) returns void
language plpgsql stable security definer set search_path = '' as $$
declare bad int;
begin
  select count(*) into bad
  from (
    select distinct v #>> '{}' as aid
    from jsonb_path_query(cfg, 'lax $.** ? (@.kind == "asset").assetId') v
  ) x
  where not exists (
    select 1 from public.assets a where a.id::text = x.aid and a.owner_id = p_owner and a.deleted_at is null
  );
  if bad > 0 then perform private.err('VALIDATION'); end if;
end $$;

create or replace function private.asset_ids(cfg jsonb) returns uuid[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct (v #>> '{}')::uuid), '{}')
  from jsonb_path_query(cfg, 'lax $.** ? (@.kind == "asset").assetId') v
  where (v #>> '{}') ~ '^[0-9a-fA-F-]{36}$'
$$;

create or replace function private.config_ok(cfg jsonb, t text, max_bytes int) returns boolean
language sql immutable set search_path = '' as $$
  select cfg is not null
     and jsonb_typeof(cfg) = 'object'
     and cfg->>'type' = t
     and cfg->'schemaVersion' = '1'::jsonb
     and octet_length(cfg::text) <= max_bytes
$$;

-- ───────────────────────── private tables ─────────────────────────

create table private.auth_aliases (
  user_id uuid primary key references auth.users(id) on delete cascade,
  internal_email text not null unique,
  created_at timestamptz not null default now()
);

create table private.recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index recovery_codes_one_active on private.recovery_codes(user_id) where used_at is null;

create table private.nickname_reservations (
  nickname_norm text primary key,
  created_at timestamptz not null default now()
);

create table private.rate_events (
  id bigint generated always as identity primary key,
  bucket text not null,
  key_hash text not null,
  created_at timestamptz not null default now()
);
create index rate_events_lookup on private.rate_events(bucket, key_hash, created_at);

-- ───────────────────────── public tables ─────────────────────────

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 2 and 15),
  nickname_norm text not null unique check (char_length(nickname_norm) between 2 and 15),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles(id) on delete set null default auth.uid(),
  storage_path text not null unique,
  mime text not null check (mime in ('image/png', 'image/jpeg', 'image/webp')),
  size integer not null check (size > 0 and size <= 5242880),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assets_owner on public.assets(owner_id) where deleted_at is null;

create table public.goods (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  type text not null check (type in ('image','photocard','keyring','stand','sticker','badge','block','polaroid','charm')),
  config jsonb not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint goods_config_ok check (private.config_ok(config, type, 200000))
);
create index goods_owner on public.goods(owner_id);

create table public.machines (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  type text not null check (type in ('fixed','category','random')),
  name text not null check (char_length(name) between 1 and 40),
  config jsonb not null,
  status text not null default 'active' check (status in ('active','paused')),
  probability_mode text not null default 'uniform' check (probability_mode in ('uniform','weighted')),
  share_token text not null unique default private.new_token(),
  share_enabled boolean not null default true,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint machines_config_ok check (private.config_ok(config, type, 200000))
);
create index machines_owner on public.machines(owner_id);

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  machine_id uuid not null references public.machines(id) on delete cascade,
  goods_id uuid not null references public.goods(id) on delete cascade,
  price integer not null check (price between 1 and 100000),
  stock integer not null check (stock between 0 and 9999),
  weight integer not null default 1 check (weight between 1 and 1000000),
  rarity text check (rarity in ('common','rare','epic','legendary')),
  category text check (char_length(category) between 1 and 20),
  display_transform jsonb check (display_transform is null or private.valid_transform(display_transform)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index listings_machine on public.listings(machine_id);
create index listings_goods on public.listings(goods_id);

create table public.buy_sessions (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  machine_id uuid not null references public.machines(id) on delete cascade,
  initial_budget integer not null check (initial_budget between 1 and 1000000),
  remaining integer not null check (remaining >= 0),
  status text not null default 'open' check (status in ('open','finished')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint remaining_le_initial check (remaining <= initial_budget)
);
create index buy_sessions_open on public.buy_sessions(buyer_id, machine_id) where status = 'open';

-- session/listing/machine/seller are historical references (no FK) so records
-- and snapshots survive deletion of the machine, listing or seller account.
create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  listing_id uuid not null,
  machine_id uuid not null,
  seller_id uuid,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  request_id text not null check (request_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  price integer not null check (price > 0),
  goods_snapshot jsonb not null,
  rarity text,
  machine_name text not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  constraint purchases_request_unique unique (buyer_id, request_id)
);
create index purchases_listing on public.purchases(listing_id);
create index purchases_buyer on public.purchases(buyer_id, created_at desc);
create index purchases_session on public.purchases(session_id);

create table public.purchase_assets (
  purchase_id uuid not null references public.purchases(id) on delete cascade,
  asset_id uuid not null references public.assets(id) on delete cascade,
  primary key (purchase_id, asset_id)
);
create index purchase_assets_asset on public.purchase_assets(asset_id);

create table public.cabinets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  type text not null check (type in ('glass','pegboard','open','scrapboard')),
  config jsonb not null,
  share_token text not null unique default private.new_token(),
  share_enabled boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cabinets_config_ok check (private.config_ok(config, type, 100000))
);
create index cabinets_owner on public.cabinets(owner_id);

create table public.placements (
  id uuid primary key default gen_random_uuid(),
  cabinet_id uuid not null references public.cabinets(id) on delete cascade,
  purchase_id uuid not null unique references public.purchases(id) on delete cascade,
  transform jsonb not null check (private.valid_transform(transform)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index placements_cabinet on public.placements(cabinet_id);

create table public.rooms (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  config jsonb not null,
  share_token text not null unique default private.new_token(),
  share_enabled boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rooms_config_ok check (
    jsonb_typeof(config) = 'object' and config->'schemaVersion' = '1'::jsonb and octet_length(config::text) <= 100000)
);

create table public.room_objects (
  room_id uuid not null references public.rooms(owner_id) on delete cascade,
  id text not null check (char_length(id) between 1 and 64),
  object_type text not null check (object_type in ('machine','cabinet','workbench','storage','furniture')),
  object_id text check (object_id is null or char_length(object_id) <= 64),
  transform jsonb not null check (private.valid_transform(transform)),
  sort integer not null default 0,
  primary key (room_id, id)
);

-- ───────────────────────── triggers ─────────────────────────

create trigger profiles_touch before update on public.profiles for each row execute function private.touch_row();
create trigger assets_touch before update on public.assets for each row execute function private.touch_row();
create trigger goods_touch before update on public.goods for each row execute function private.touch_row();
create trigger machines_touch before update on public.machines for each row execute function private.touch_row();
create trigger listings_touch before update on public.listings for each row execute function private.touch_row();
create trigger buy_sessions_touch before update on public.buy_sessions for each row execute function private.touch_row();
create trigger cabinets_touch before update on public.cabinets for each row execute function private.touch_row();
create trigger placements_touch before update on public.placements for each row execute function private.touch_row();
create trigger rooms_touch before update on public.rooms for each row execute function private.touch_row();

/** asset row must match an uploaded object in the private bucket; mime/size come from storage metadata */
create or replace function private.assets_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare meta jsonb;
begin
  if new.owner_id is null then perform private.err('UNAUTHORIZED'); end if;
  if new.storage_path !~ ('^' || new.owner_id::text || '/' || new.id::text || '\.(png|jpg|jpeg|webp)$') then
    perform private.err('VALIDATION');
  end if;
  select o.metadata into meta from storage.objects o where o.bucket_id = 'assets' and o.name = new.storage_path;
  if meta is null then perform private.err('NOT_FOUND'); end if;
  new.mime := coalesce(meta->>'mimetype', new.mime);
  new.size := coalesce((meta->>'size')::int, new.size);
  if new.mime not in ('image/png','image/jpeg','image/webp') then perform private.err('FILE_TYPE'); end if;
  if new.size <= 0 or new.size > 5242880 then perform private.err('FILE_SIZE'); end if;
  new.deleted_at := null;
  new.created_at := now();
  return new;
end $$;
create trigger assets_check before insert on public.assets for each row execute function private.assets_before_insert();

create or replace function private.config_assets_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.config is not distinct from old.config then return new; end if;
  perform private.assert_own_assets(new.owner_id, new.config);
  return new;
end $$;
create trigger goods_assets before insert or update on public.goods for each row execute function private.config_assets_check();
create trigger machines_assets before insert or update on public.machines for each row execute function private.config_assets_check();
create trigger cabinets_assets before insert or update on public.cabinets for each row execute function private.config_assets_check();
create trigger rooms_assets before insert or update on public.rooms for each row execute function private.config_assets_check();

/** listing goods must belong to the machine owner */
create or replace function private.listings_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.machines m join public.goods g on g.owner_id = m.owner_id
    where m.id = new.machine_id and g.id = new.goods_id
  ) then perform private.err('VALIDATION'); end if;
  return new;
end $$;
create trigger listings_owner before insert or update of goods_id, machine_id on public.listings
  for each row execute function private.listings_check();

/** purchase records are immutable except claimed_at (set once) */
create or replace function private.purchases_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - 'claimed_at') is distinct from (to_jsonb(old) - 'claimed_at')
     or (old.claimed_at is not null and new.claimed_at is distinct from old.claimed_at) then
    perform private.err('VALIDATION');
  end if;
  return new;
end $$;
create trigger purchases_immutable before update on public.purchases for each row execute function private.purchases_immutable();

/** placement: own cabinet + own claimed purchase */
create or replace function private.placements_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.cabinet_id <> old.cabinet_id or new.purchase_id <> old.purchase_id) then
    perform private.err('VALIDATION');
  end if;
  if not exists (
    select 1 from public.cabinets c join public.purchases p on p.buyer_id = c.owner_id
    where c.id = new.cabinet_id and p.id = new.purchase_id and p.claimed_at is not null
  ) then perform private.err('NOT_OWNER'); end if;
  return new;
end $$;
create trigger placements_owner before insert or update on public.placements for each row execute function private.placements_check();

-- ───────────────────────── RLS ─────────────────────────

alter table public.profiles enable row level security;
alter table public.assets enable row level security;
alter table public.goods enable row level security;
alter table public.machines enable row level security;
alter table public.listings enable row level security;
alter table public.buy_sessions enable row level security;
alter table public.purchases enable row level security;
alter table public.purchase_assets enable row level security;
alter table public.cabinets enable row level security;
alter table public.placements enable row level security;
alter table public.rooms enable row level security;
alter table public.room_objects enable row level security;
alter table private.auth_aliases enable row level security;
alter table private.recovery_codes enable row level security;
alter table private.nickname_reservations enable row level security;
alter table private.rate_events enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all tables in schema private from anon, authenticated;

/** buyer can read assets referenced by their purchase snapshots */
create or replace function public.vendie_purchased_asset(p_asset uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.purchase_assets pa join public.purchases p on p.id = pa.purchase_id
    where pa.asset_id = p_asset and p.buyer_id = auth.uid()
  )
$$;

create policy profiles_own_select on public.profiles for select to authenticated using (id = auth.uid());
grant select on public.profiles to authenticated;

create policy assets_select on public.assets for select to authenticated
  using (owner_id = auth.uid() or public.vendie_purchased_asset(id));
create policy assets_insert on public.assets for insert to authenticated with check (owner_id = auth.uid());
create policy assets_soft_delete on public.assets for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select on public.assets to authenticated;
grant insert (id, storage_path, mime, size) on public.assets to authenticated;
grant update (deleted_at) on public.assets to authenticated;

create policy goods_owner on public.goods for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, delete on public.goods to authenticated;
grant insert (type, config) on public.goods to authenticated;
grant update (config) on public.goods to authenticated;

create policy machines_owner on public.machines for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, delete on public.machines to authenticated;
grant insert (type, name, config, status, probability_mode, share_enabled) on public.machines to authenticated;
grant update (name, config, status, probability_mode, share_enabled) on public.machines to authenticated;

create policy listings_owner on public.listings for all to authenticated
  using (exists (select 1 from public.machines m where m.id = machine_id and m.owner_id = auth.uid()))
  with check (exists (select 1 from public.machines m where m.id = machine_id and m.owner_id = auth.uid()));
grant select, delete on public.listings to authenticated;
-- stock is settable only at creation; afterwards only restock()/purchase() change it
grant insert (machine_id, goods_id, price, stock, weight, rarity, category, display_transform) on public.listings to authenticated;
grant update (price, weight, rarity, category, display_transform) on public.listings to authenticated;

create policy buy_sessions_own on public.buy_sessions for select to authenticated using (buyer_id = auth.uid());
grant select on public.buy_sessions to authenticated;

create policy purchases_own on public.purchases for select to authenticated using (buyer_id = auth.uid());
grant select on public.purchases to authenticated;

create policy purchase_assets_own on public.purchase_assets for select to authenticated
  using (exists (select 1 from public.purchases p where p.id = purchase_id and p.buyer_id = auth.uid()));
grant select on public.purchase_assets to authenticated;

create policy cabinets_owner on public.cabinets for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, delete on public.cabinets to authenticated;
grant insert (type, config, share_enabled) on public.cabinets to authenticated;
grant update (config, share_enabled) on public.cabinets to authenticated;

create policy placements_owner on public.placements for all to authenticated
  using (exists (select 1 from public.cabinets c where c.id = cabinet_id and c.owner_id = auth.uid()))
  with check (exists (select 1 from public.cabinets c where c.id = cabinet_id and c.owner_id = auth.uid()));
grant select, delete on public.placements to authenticated;
grant insert (cabinet_id, purchase_id, transform) on public.placements to authenticated;
grant update (transform) on public.placements to authenticated;

create policy rooms_owner_select on public.rooms for select to authenticated using (owner_id = auth.uid());
grant select on public.rooms to authenticated;
create policy room_objects_owner_select on public.room_objects for select to authenticated using (room_id = auth.uid());
grant select on public.room_objects to authenticated;

-- ───────────────────────── JSON shapes (camelCase, match src/shared/types.ts) ─────────────────────────

create or replace function private.session_json(s public.buy_sessions) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'buyerId', s.buyer_id, 'machineId', s.machine_id,
    'initialBudget', s.initial_budget, 'remaining', s.remaining, 'status', s.status, 'createdAt', s.created_at)
$$;

create or replace function private.purchase_json(p public.purchases) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'sessionId', p.session_id, 'listingId', p.listing_id, 'buyerId', p.buyer_id,
    'requestId', p.request_id, 'price', p.price,
    'goodsSnapshot', p.goods_snapshot || jsonb_build_object('imageUrls', '{}'::jsonb),
    'rarity', p.rarity, 'machineName', p.machine_name, 'createdAt', p.created_at, 'claimedAt', p.claimed_at)
$$;

create or replace function private.listing_json(l public.listings) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', l.id, 'machineId', l.machine_id, 'goodsId', l.goods_id, 'price', l.price,
    'stock', l.stock, 'weight', l.weight, 'rarity', l.rarity, 'category', l.category,
    'displayTransform', l.display_transform,
    'soldCount', (select count(*) from public.purchases p where p.listing_id = l.id),
    'createdAt', l.created_at)
$$;

create or replace function private.machine_json(m public.machines) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', m.id, 'ownerId', m.owner_id, 'type', m.type, 'name', m.name, 'config', m.config,
    'status', m.status, 'shareToken', m.share_token, 'shareEnabled', m.share_enabled, 'version', m.version,
    'createdAt', m.created_at, 'updatedAt', m.updated_at)
$$;

create or replace function private.cabinet_json(c public.cabinets) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'ownerId', c.owner_id, 'type', c.type, 'config', c.config,
    'shareToken', c.share_token, 'shareEnabled', c.share_enabled, 'version', c.version,
    'createdAt', c.created_at, 'updatedAt', c.updated_at)
$$;

create or replace function private.room_json(r public.rooms) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('ownerId', r.owner_id, 'config', r.config,
    'objects', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'objectType', o.object_type,
        'objectId', o.object_id, 'transform', o.transform) order by o.sort)
      from public.room_objects o where o.room_id = r.owner_id), '[]'::jsonb),
    'shareToken', r.share_token, 'shareEnabled', r.share_enabled, 'version', r.version)
$$;

/** cabinet + placements (+ purchase) and the asset ids needed to render it */
create or replace function private.cabinet_full_json(c public.cabinets) returns jsonb
language sql stable set search_path = '' as $$
  select private.cabinet_json(c) || jsonb_build_object('placements', coalesce((
    select jsonb_agg(jsonb_build_object('id', pl.id, 'cabinetId', pl.cabinet_id, 'purchaseId', pl.purchase_id,
      'transform', pl.transform, 'purchase', private.purchase_json(p)) order by pl.created_at)
    from public.placements pl join public.purchases p on p.id = pl.purchase_id
    where pl.cabinet_id = c.id), '[]'::jsonb))
$$;

create or replace function private.cabinet_asset_ids(c public.cabinets) returns uuid[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(distinct x), '{}') from (
    select unnest(private.asset_ids(c.config)) x
    union
    select pa.asset_id from public.placements pl join public.purchase_assets pa on pa.purchase_id = pl.purchase_id
    where pl.cabinet_id = c.id
  ) s
$$;

-- ───────────────────────── buying RPCs (authenticated) ─────────────────────────

create or replace function public.start_session(p_token text, p_budget integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); m public.machines; s public.buy_sessions;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  if p_budget is null or p_budget < 1 or p_budget > 1000000 then perform private.err('VALIDATION'); end if;
  select * into m from public.machines where share_token = p_token for share;
  if m.id is null then perform private.err('NOT_FOUND'); end if;
  if not m.share_enabled then perform private.err('LINK_DISABLED'); end if;
  if m.status <> 'active' then perform private.err('MACHINE_PAUSED'); end if;
  update public.buy_sessions set status = 'finished'
    where buyer_id = uid and machine_id = m.id and status = 'open';
  insert into public.buy_sessions (buyer_id, machine_id, initial_budget, remaining)
    values (uid, m.id, p_budget, p_budget) returning * into s;
  return private.session_json(s);
end $$;

create or replace function public.get_open_session(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); m public.machines; s public.buy_sessions;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  select * into m from public.machines where share_token = p_token;
  if m.id is null then perform private.err('NOT_FOUND'); end if;
  if not m.share_enabled then perform private.err('LINK_DISABLED'); end if;
  select * into s from public.buy_sessions
    where buyer_id = uid and machine_id = m.id and status = 'open' order by created_at desc limit 1;
  if s.id is null then return null; end if;
  return private.session_json(s);
end $$;

/**
 * One transaction. Lock order everywhere: buy_session → machine → listings (by id).
 * Fails with a code and changes nothing, or records exactly one purchase.
 */
create or replace function public.purchase(p_session uuid, p_selection jsonb, p_request_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  s public.buy_sessions;
  m public.machines;
  existing public.purchases;
  mode text := p_selection->>'mode';
  pool_count int;
  ids uuid[];
  weights int[];
  prices int[];
  total bigint;
  r double precision;
  idx int;
  chosen public.listings;
  g public.goods;
  p public.purchases;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{8,64}$' then perform private.err('VALIDATION'); end if;

  select * into s from public.buy_sessions where id = p_session and buyer_id = uid for update;
  if s.id is null then perform private.err('NOT_FOUND'); end if;

  select * into existing from public.purchases where buyer_id = uid and request_id = p_request_id;
  if existing.id is not null then
    return jsonb_build_object('purchase', private.purchase_json(existing),
      'remaining', (select bs.remaining from public.buy_sessions bs where bs.id = existing.session_id));
  end if;

  if s.status <> 'open' then perform private.err('SESSION_CLOSED'); end if;

  select * into m from public.machines where id = s.machine_id for share;
  if m.id is null then perform private.err('NOT_FOUND'); end if;
  if not m.share_enabled then perform private.err('LINK_DISABLED'); end if;
  if m.status <> 'active' then perform private.err('MACHINE_PAUSED'); end if;

  if not ((m.type = 'fixed' and mode = 'fixed' and p_selection ? 'listingId')
       or (m.type = 'category' and mode = 'category' and p_selection ? 'category')
       or (m.type = 'random' and mode = 'random')) then
    perform private.err('VALIDATION');
  end if;

  -- candidate pool for the selection (existence check before stock filter)
  select count(*) into pool_count from public.listings l
  where l.machine_id = m.id
    and (mode = 'random'
      or (mode = 'fixed' and l.id::text = p_selection->>'listingId')
      or (mode = 'category' and l.category = p_selection->>'category'));
  if pool_count = 0 then perform private.err('NOT_FOUND'); end if;

  -- lock in-stock candidates in id order; rows sold out by concurrent buyers drop out on re-check
  select array_agg(id order by id), array_agg(weight order by id), array_agg(price order by id)
    into ids, weights, prices
  from (
    select l.id, l.weight, l.price from public.listings l
    where l.machine_id = m.id and l.stock > 0
      and (mode = 'random'
        or (mode = 'fixed' and l.id::text = p_selection->>'listingId')
        or (mode = 'category' and l.category = p_selection->>'category'))
    order by l.id
    for update
  ) c;
  if ids is null or cardinality(ids) = 0 then perform private.err('SOLD_OUT'); end if;

  r := random();
  if m.probability_mode = 'weighted' then
    select sum(w) into total from unnest(weights) w;
    r := r * total;
    idx := cardinality(ids);
    for i in 1 .. cardinality(ids) loop
      r := r - weights[i];
      if r < 0 then idx := i; exit; end if;
    end loop;
  else
    idx := least(cardinality(ids), floor(r * cardinality(ids))::int + 1);
  end if;

  if prices[idx] > s.remaining then perform private.err('INSUFFICIENT_BUDGET'); end if;

  begin
    update public.listings set stock = stock - 1 where id = ids[idx] and stock > 0 returning * into chosen;
    if chosen.id is null then perform private.err('SOLD_OUT'); end if;

    select * into g from public.goods where id = chosen.goods_id;
    if g.id is null then perform private.err('NOT_FOUND'); end if;

    update public.buy_sessions set remaining = remaining - chosen.price where id = s.id returning * into s;

    insert into public.purchases (session_id, listing_id, machine_id, seller_id, buyer_id, request_id, price,
                                  goods_snapshot, rarity, machine_name)
    values (s.id, chosen.id, m.id, m.owner_id, uid, p_request_id, chosen.price,
            jsonb_build_object('type', g.type, 'config', g.config), chosen.rarity, m.name)
    returning * into p;

    insert into public.purchase_assets (purchase_id, asset_id)
    select p.id, a.id from public.assets a
    where a.id = any (private.asset_ids(g.config)) and a.owner_id = m.owner_id;
  exception when unique_violation then
    -- same requestId committed concurrently from another session: this block is rolled back
    -- (stock and budget untouched); return the purchase that won.
    select * into existing from public.purchases where buyer_id = uid and request_id = p_request_id;
    return jsonb_build_object('purchase', private.purchase_json(existing),
      'remaining', (select bs.remaining from public.buy_sessions bs where bs.id = existing.session_id));
  end;

  return jsonb_build_object('purchase', private.purchase_json(p), 'remaining', s.remaining);
end $$;

create or replace function public.claim_purchase(p_purchase uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); p public.purchases;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  update public.purchases set claimed_at = now()
    where id = p_purchase and buyer_id = uid and claimed_at is null returning * into p;
  if p.id is null then
    select * into p from public.purchases where id = p_purchase and buyer_id = uid;
    if p.id is null then perform private.err('NOT_FOUND'); end if;
  end if;
  return private.purchase_json(p);
end $$;

create or replace function public.finish_session(p_session uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); s public.buy_sessions;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  update public.buy_sessions set status = 'finished' where id = p_session and buyer_id = uid returning * into s;
  if s.id is null then perform private.err('NOT_FOUND'); end if;
  return private.session_json(s);
end $$;

create or replace function public.restock(p_listing uuid, p_quantity integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); l public.listings; owner uuid;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 9999 then perform private.err('VALIDATION'); end if;
  select m.owner_id into owner from public.listings x join public.machines m on m.id = x.machine_id where x.id = p_listing;
  if owner is null then perform private.err('NOT_FOUND'); end if;
  if owner <> uid then perform private.err('NOT_OWNER'); end if;
  update public.listings set stock = stock + p_quantity
    where id = p_listing and stock + p_quantity <= 9999 returning * into l;
  if l.id is null then perform private.err('VALIDATION'); end if;
  return private.listing_json(l);
end $$;

create or replace function public.regenerate_machine_token(p_machine uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); m public.machines;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  update public.machines set share_token = private.new_token()
    where id = p_machine and owner_id = uid returning * into m;
  if m.id is null then perform private.err('NOT_FOUND'); end if;
  return private.machine_json(m);
end $$;

create or replace function public.listing_sold_counts(p_machine uuid) returns table (listing_id uuid, sold integer)
language sql stable security definer set search_path = '' as $$
  select l.id, (select count(*)::int from public.purchases p where p.listing_id = l.id)
  from public.listings l join public.machines m on m.id = l.machine_id
  where l.machine_id = p_machine and m.owner_id = auth.uid()
$$;

-- ───────────────────────── room RPCs ─────────────────────────

create or replace function public.get_room() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.rooms;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  insert into public.rooms (owner_id, config) values (uid,
    '{"schemaVersion":1,"wall":{"color":"#FAF6ED","finish":"matte","pattern":"stripe","patternColor":"#E8B9C9"},"floor":{"color":"#E6D3B8","finish":"matte","pattern":"grid","patternColor":"#D7C1A1"}}'::jsonb)
    on conflict (owner_id) do nothing;
  select * into r from public.rooms where owner_id = uid;
  return private.room_json(r);
end $$;

create or replace function public.save_room(p_config jsonb, p_objects jsonb, p_expected integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.rooms; o jsonb; i int := 0;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  perform public.get_room();
  select * into r from public.rooms where owner_id = uid for update;
  if r.version <> p_expected then perform private.err('VERSION_CONFLICT'); end if;
  if jsonb_typeof(p_objects) <> 'array' or jsonb_array_length(p_objects) > 100 then perform private.err('VALIDATION'); end if;
  for o in select * from jsonb_array_elements(p_objects) loop
    if o->>'objectType' = 'machine' and not exists (
         select 1 from public.machines m where m.id::text = o->>'objectId' and m.owner_id = uid) then
      perform private.err('NOT_OWNER');
    end if;
    if o->>'objectType' = 'cabinet' and not exists (
         select 1 from public.cabinets c where c.id::text = o->>'objectId' and c.owner_id = uid) then
      perform private.err('NOT_OWNER');
    end if;
  end loop;
  update public.rooms set config = p_config where owner_id = uid returning * into r;
  delete from public.room_objects where room_id = uid;
  for o in select * from jsonb_array_elements(p_objects) loop
    insert into public.room_objects (room_id, id, object_type, object_id, transform, sort)
    values (uid, o->>'id', o->>'objectType', o->>'objectId', o->'transform', i);
    i := i + 1;
  end loop;
  return private.room_json(r);
exception when check_violation or not_null_violation or unique_violation then
  perform private.err('VALIDATION');
end $$;

create or replace function public.set_room_share(p_enabled boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.rooms;
begin
  if uid is null then perform private.err('UNAUTHORIZED'); end if;
  perform public.get_room();
  update public.rooms set share_enabled = coalesce(p_enabled, false) where owner_id = uid returning * into r;
  return private.room_json(r);
end $$;

-- ───────────────────────── service-only RPCs (Edge Functions) ─────────────────────────

create or replace function public.svc_nickname_available(p_norm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles where nickname_norm = p_norm)
     and not exists (select 1 from private.nickname_reservations
                     where nickname_norm = p_norm and created_at > now() - interval '10 minutes')
$$;

create or replace function public.svc_reserve_nickname(p_norm text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.nickname_reservations where created_at < now() - interval '10 minutes';
  if exists (select 1 from public.profiles where nickname_norm = p_norm) then return false; end if;
  insert into private.nickname_reservations (nickname_norm) values (p_norm) on conflict do nothing;
  return found;
end $$;

create or replace function public.svc_release_nickname(p_norm text) returns void
language sql security definer set search_path = '' as $$
  delete from private.nickname_reservations where nickname_norm = p_norm
$$;

create or replace function public.svc_complete_signup(p_user uuid, p_nickname text, p_norm text, p_email text, p_code_hash text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare pr public.profiles;
begin
  insert into public.profiles (id, nickname, nickname_norm) values (p_user, p_nickname, p_norm) returning * into pr;
  insert into private.auth_aliases (user_id, internal_email) values (p_user, p_email);
  insert into private.recovery_codes (user_id, code_hash) values (p_user, p_code_hash);
  delete from private.nickname_reservations where nickname_norm = p_norm;
  return jsonb_build_object('id', pr.id, 'nickname', pr.nickname, 'createdAt', pr.created_at);
end $$;

create or replace function public.svc_get_alias(p_norm text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('userId', a.user_id, 'email', a.internal_email,
    'profile', jsonb_build_object('id', p.id, 'nickname', p.nickname, 'createdAt', p.created_at))
  from public.profiles p join private.auth_aliases a on a.user_id = p.id
  where p.nickname_norm = p_norm
$$;

create or replace function public.svc_get_alias_by_user(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('userId', a.user_id, 'email', a.internal_email,
    'profile', jsonb_build_object('id', p.id, 'nickname', p.nickname, 'createdAt', p.created_at))
  from public.profiles p join private.auth_aliases a on a.user_id = p.id
  where p.id = p_user
$$;

create or replace function public.svc_change_nickname(p_user uuid, p_nickname text, p_norm text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare pr public.profiles;
begin
  if exists (select 1 from private.nickname_reservations
             where nickname_norm = p_norm and created_at > now() - interval '10 minutes') then
    perform private.err('NICKNAME_TAKEN');
  end if;
  begin
    update public.profiles set nickname = p_nickname, nickname_norm = p_norm where id = p_user returning * into pr;
  exception when unique_violation then
    perform private.err('NICKNAME_TAKEN');
  end;
  if pr.id is null then perform private.err('NOT_FOUND'); end if;
  return jsonb_build_object('id', pr.id, 'nickname', pr.nickname, 'createdAt', pr.created_at);
end $$;

/** atomically consumes the active code and stores the next one; null when invalid */
create or replace function public.svc_consume_recovery(p_norm text, p_hash text, p_new_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid; used_id uuid; new_id uuid;
begin
  select id into uid from public.profiles where nickname_norm = p_norm;
  if uid is null then return null; end if;
  update private.recovery_codes set used_at = now()
    where user_id = uid and code_hash = p_hash and used_at is null returning id into used_id;
  if used_id is null then return null; end if;
  insert into private.recovery_codes (user_id, code_hash) values (uid, p_new_hash) returning id into new_id;
  return jsonb_build_object('userId', uid, 'usedId', used_id, 'newId', new_id,
    'email', (select internal_email from private.auth_aliases where user_id = uid));
end $$;

/** compensation when the password update after consumption fails */
create or replace function public.svc_restore_recovery(p_used uuid, p_new uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.recovery_codes where id = p_new;
  update private.recovery_codes set used_at = null where id = p_used;
end $$;

/** removes refresh sessions so no new access tokens can be minted (fallback to admin.signOut) */
create or replace function public.svc_revoke_sessions(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.sessions where user_id = p_user;
end $$;

/** fixed-window limiter; records the hit when allowed and p_record is true */
create or replace function public.svc_rate_limit(p_bucket text, p_key text, p_max integer, p_window_s integer, p_record boolean)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  select count(*) into n from private.rate_events
    where bucket = p_bucket and key_hash = p_key and created_at > now() - make_interval(secs => p_window_s);
  if n >= p_max then return false; end if;
  if p_record then insert into private.rate_events (bucket, key_hash) values (p_bucket, p_key); end if;
  if random() < 0.02 then delete from private.rate_events where created_at < now() - interval '1 day'; end if;
  return true;
end $$;

create or replace function public.svc_rate_record(p_bucket text, p_key text) returns void
language sql security definer set search_path = '' as $$
  insert into private.rate_events (bucket, key_hash) values (p_bucket, p_key)
$$;

/** storage paths of the user's assets that no other account's purchase references */
create or replace function public.svc_deletable_asset_paths(p_user uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(a.storage_path), '{}') from public.assets a
  where a.owner_id = p_user
    and not exists (select 1 from public.purchase_assets pa join public.purchases p on p.id = pa.purchase_id
                    where pa.asset_id = a.id and p.buyer_id <> p_user)
$$;

/** deletes all public data of the user (profile cascade). Referenced assets stay, unowned. */
create or replace function public.svc_delete_account_data(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.assets a where a.owner_id = p_user
    and not exists (select 1 from public.purchase_assets pa join public.purchases p on p.id = pa.purchase_id
                    where pa.asset_id = a.id and p.buyer_id <> p_user);
  update public.assets set deleted_at = now() where owner_id = p_user;
  delete from private.auth_aliases where user_id = p_user;
  delete from private.recovery_codes where user_id = p_user;
  delete from public.profiles where id = p_user;
end $$;

/** shared machine (token) for the `shared` Edge Function; assetIds are signed there */
create or replace function public.svc_shared_machine(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.machines; listings jsonb; ids uuid[];
begin
  select * into m from public.machines where share_token = p_token;
  if m.id is null then perform private.err('NOT_FOUND'); end if;
  if not m.share_enabled then perform private.err('LINK_DISABLED'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'price', l.price, 'stock', l.stock, 'rarity', l.rarity,
           'category', l.category, 'displayTransform', l.display_transform,
           'goods', jsonb_build_object('type', g.type, 'config', g.config,
             'assetIds', to_jsonb(private.asset_ids(g.config)))) order by l.created_at), '[]'::jsonb)
    into listings
  from public.listings l join public.goods g on g.id = l.goods_id where l.machine_id = m.id;
  select coalesce(array_agg(distinct x), '{}') into ids from (
    select unnest(private.asset_ids(m.config)) x
    union select unnest(private.asset_ids(g.config)) from public.listings l join public.goods g on g.id = l.goods_id
      where l.machine_id = m.id) s;
  return jsonb_build_object(
    'machine', jsonb_build_object('id', m.id, 'type', m.type, 'name', m.name, 'config', m.config, 'status', m.status),
    'ownerNickname', coalesce((select nickname from public.profiles where id = m.owner_id), '탈퇴한 사용자'),
    'listings', listings,
    'probabilityMode', m.probability_mode,
    'assetPaths', coalesce((select jsonb_object_agg(a.id, a.storage_path) from public.assets a
                            where a.id = any (ids) and a.owner_id = m.owner_id), '{}'::jsonb));
end $$;

create or replace function public.svc_shared_display(p_kind text, p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.cabinets; r public.rooms; ids uuid[]; cabs jsonb; macs jsonb; owner uuid;
begin
  if p_kind = 'cabinet' then
    select * into c from public.cabinets where share_token = p_token;
    if c.id is null then perform private.err('NOT_FOUND'); end if;
    if not c.share_enabled then perform private.err('LINK_DISABLED'); end if;
    owner := c.owner_id;
    ids := private.cabinet_asset_ids(c);
    return jsonb_build_object('kind', 'cabinet',
      'ownerNickname', coalesce((select nickname from public.profiles where id = owner), '탈퇴한 사용자'),
      'cabinet', private.cabinet_full_json(c),
      'assetPaths', coalesce((select jsonb_object_agg(a.id, a.storage_path) from public.assets a
                              where a.id = any (ids)), '{}'::jsonb));
  elsif p_kind = 'room' then
    select * into r from public.rooms where share_token = p_token;
    if r.owner_id is null then perform private.err('NOT_FOUND'); end if;
    if not r.share_enabled then perform private.err('LINK_DISABLED'); end if;
    owner := r.owner_id;
    select coalesce(jsonb_agg(private.cabinet_full_json(x) order by x.created_at), '[]'::jsonb) into cabs
    from public.cabinets x
    where x.owner_id = owner
      and x.id::text in (select o.object_id from public.room_objects o where o.room_id = owner and o.object_type = 'cabinet');
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'type', m.type, 'name', m.name, 'config', m.config)
                              order by m.created_at), '[]'::jsonb) into macs
    from public.machines m
    where m.owner_id = owner
      and m.id::text in (select o.object_id from public.room_objects o where o.room_id = owner and o.object_type = 'machine');
    select coalesce(array_agg(distinct y), '{}') into ids from (
      select unnest(private.asset_ids(r.config)) y
      union select unnest(private.cabinet_asset_ids(x)) from public.cabinets x
        where x.owner_id = owner
          and x.id::text in (select o.object_id from public.room_objects o where o.room_id = owner and o.object_type = 'cabinet')
      union select unnest(private.asset_ids(m.config)) from public.machines m
        where m.owner_id = owner
          and m.id::text in (select o.object_id from public.room_objects o where o.room_id = owner and o.object_type = 'machine')
    ) s;
    return jsonb_build_object('kind', 'room',
      'ownerNickname', coalesce((select nickname from public.profiles where id = owner), '탈퇴한 사용자'),
      'room', private.room_json(r), 'cabinets', cabs, 'machines', macs,
      'assetPaths', coalesce((select jsonb_object_agg(a.id, a.storage_path) from public.assets a
                              where a.id = any (ids)), '{}'::jsonb));
  end if;
  perform private.err('VALIDATION');
  return null;
end $$;

-- ───────────────────────── function privileges ─────────────────────────

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant usage on schema private to authenticated, service_role;
-- functions used inside RLS policies / column defaults / triggers run as the caller
grant execute on function private.new_token() to authenticated, service_role;
grant execute on function private.config_ok(jsonb, text, integer) to authenticated, service_role;
grant execute on function private.valid_transform(jsonb) to authenticated, service_role;
grant execute on function private.touch_row() to authenticated, service_role;
grant execute on function private.err(text) to authenticated, service_role;
grant execute on function private.purchases_immutable() to authenticated, service_role;
grant execute on function public.vendie_purchased_asset(uuid) to authenticated;

grant execute on function public.start_session(text, integer) to authenticated;
grant execute on function public.get_open_session(text) to authenticated;
grant execute on function public.purchase(uuid, jsonb, text) to authenticated;
grant execute on function public.claim_purchase(uuid) to authenticated;
grant execute on function public.finish_session(uuid) to authenticated;
grant execute on function public.restock(uuid, integer) to authenticated;
grant execute on function public.regenerate_machine_token(uuid) to authenticated;
grant execute on function public.listing_sold_counts(uuid) to authenticated;
grant execute on function public.get_room() to authenticated;
grant execute on function public.save_room(jsonb, jsonb, integer) to authenticated;
grant execute on function public.set_room_share(boolean) to authenticated;

grant execute on function public.svc_nickname_available(text) to service_role;
grant execute on function public.svc_reserve_nickname(text) to service_role;
grant execute on function public.svc_release_nickname(text) to service_role;
grant execute on function public.svc_complete_signup(uuid, text, text, text, text) to service_role;
grant execute on function public.svc_get_alias(text) to service_role;
grant execute on function public.svc_get_alias_by_user(uuid) to service_role;
grant execute on function public.svc_change_nickname(uuid, text, text) to service_role;
grant execute on function public.svc_consume_recovery(text, text, text) to service_role;
grant execute on function public.svc_restore_recovery(uuid, uuid) to service_role;
grant execute on function public.svc_revoke_sessions(uuid) to service_role;
grant execute on function public.svc_rate_limit(text, text, integer, integer, boolean) to service_role;
grant execute on function public.svc_rate_record(text, text) to service_role;
grant execute on function public.svc_deletable_asset_paths(uuid) to service_role;
grant execute on function public.svc_delete_account_data(uuid) to service_role;
grant execute on function public.svc_shared_machine(text) to service_role;
grant execute on function public.svc_shared_display(text, text) to service_role;

-- future functions are not executable by anon/authenticated unless granted explicitly
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ───────────────────────── storage ─────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('assets', 'assets', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy vendie_assets_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'assets'
    and (storage.foldername(name))[1] = auth.uid()::text
    and lower(storage.extension(name)) in ('png', 'jpg', 'jpeg', 'webp')
  );

create policy vendie_assets_select on storage.objects for select to authenticated
  using (
    bucket_id = 'assets'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (select 1 from public.assets a where a.storage_path = name and public.vendie_purchased_asset(a.id))
    )
  );
