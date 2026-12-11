create function public.round_saved_location_coordinates() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Keep out-of-range inputs intact so the existing range checks reject them.
  if new.lat between -90 and 90 then
    new.lat := round(new.lat::numeric, 2)::double precision;
  end if;
  if new.lon between -180 and 180 then
    new.lon := round(new.lon::numeric, 2)::double precision;
  end if;
  return new;
end
$$;

revoke all on function public.round_saved_location_coordinates() from public, anon, authenticated;

create trigger round_saved_location_coordinates
before insert or update of lat, lon on public.locations
for each row execute function public.round_saved_location_coordinates();

update public.locations
set lat = round(lat::numeric, 2)::double precision,
    lon = round(lon::numeric, 2)::double precision
where lat <> round(lat::numeric, 2)::double precision
   or lon <> round(lon::numeric, 2)::double precision;
