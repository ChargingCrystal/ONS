create schema ons_external;
revoke all on schema ons_external from public, anon, authenticated;

create table ons_external.cache (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('geocode', 'weather')),
  key text not null check (key ~ '^[0-9a-f]{64}$'),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 16384),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  primary key (user_id, provider, key)
);

create table ons_external.geocode_gate (
  singleton boolean primary key default true check (singleton),
  leased_by uuid references auth.users(id) on delete set null,
  lease_token uuid,
  blocked_until timestamptz not null default '-infinity'
);

alter table ons_external.cache enable row level security;
alter table ons_external.geocode_gate enable row level security;
revoke all on ons_external.cache, ons_external.geocode_gate from public, anon, authenticated;
insert into ons_external.geocode_gate default values;

create function public.read_external_data_cache(provider_name text, cache_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select c.data from ons_external.cache c
  where c.user_id = auth.uid() and c.provider = provider_name and c.key = cache_key
    and c.expires_at > statement_timestamp()
$$;

create function public.write_external_data_cache(provider_name text, cache_key text, response_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  stored_at timestamptz := clock_timestamp();
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = 'PT401';
  end if;

  delete from ons_external.cache where user_id = actor and expires_at <= stored_at;

  insert into ons_external.cache (user_id, provider, key, data, created_at, expires_at)
  values (actor, provider_name, cache_key, response_data, stored_at,
    stored_at + case when provider_name = 'geocode' then interval '24 hours' else interval '10 minutes' end)
  on conflict (user_id, provider, key) do update
  set data = excluded.data, created_at = excluded.created_at, expires_at = excluded.expires_at;

  -- Keep at most the most recent 128 entries per caller and provider.
  delete from ons_external.cache c where c.user_id = actor and c.provider = provider_name and c.key in (
    select older.key from ons_external.cache older
    where older.user_id = actor and older.provider = provider_name
    order by older.created_at desc, older.key offset 128
  );
end
$$;

create function public.acquire_geocode_permit()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  token uuid;
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = 'PT401';
  end if;

  -- A crashed worker's permit expires automatically. Nitro only starts a timed request within the lease.
  update ons_external.geocode_gate g
  set leased_by = actor, lease_token = gen_random_uuid(), blocked_until = clock_timestamp() + interval '15 seconds'
  where g.singleton and g.blocked_until <= clock_timestamp()
  returning g.lease_token into token;
  return token;
end
$$;

create function public.release_geocode_permit(token uuid)
returns void language sql security definer set search_path = '' as $$
  update ons_external.geocode_gate g
  set leased_by = null, lease_token = null, blocked_until = clock_timestamp() + interval '1 second'
  where g.singleton and g.lease_token = token and g.leased_by = auth.uid()
$$;

create function public.weather_members()
returns table (user_id uuid, slot smallint, lat double precision, lon double precision)
language sql stable security invoker set search_path = '' as $$
  select m.user_id, m.slot, l.lat, l.lon
  from public.members m
  left join public.locations l on l.user_id = m.user_id and l.space_id = m.space_id
  where m.space_id = public.my_space()
  order by m.slot
$$;

revoke all on function public.read_external_data_cache(text, text), public.write_external_data_cache(text, text, jsonb),
  public.acquire_geocode_permit(), public.release_geocode_permit(uuid), public.weather_members() from public, anon;
grant execute on function public.read_external_data_cache(text, text), public.write_external_data_cache(text, text, jsonb),
  public.acquire_geocode_permit(), public.release_geocode_permit(uuid), public.weather_members() to authenticated;
