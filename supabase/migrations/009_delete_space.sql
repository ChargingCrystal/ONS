alter table public.spaces add column deletion_pending boolean not null default false;

create function public.prepare_space_deletion(target_space_id uuid default null, leave_only boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  room uuid;
  deleting boolean;
  retry_at timestamptz;
begin
  -- The same row lock serializes invitations, departures, and upload reservations.
  select space.id, space.deletion_pending into room, deleting
  from public.spaces as space
  where space.id = public.my_space() and (target_space_id is null or space.id = target_space_id)
  for update;
  if room is null or public.my_space() is distinct from room then
    return null;
  end if;

  if leave_only and not deleting and exists (
    select 1 from public.members where space_id = room and user_id <> auth.uid()
  ) then
    delete from public.members where space_id = room and user_id = auth.uid();
    update public.spaces set invite = null where id = room;
    return null;
  end if;

  if not deleting then
    update public.spaces set deletion_pending = true, invite = null where id = room;
  end if;

  -- Even a confirmed reservation can have an outstanding signed upload URL.
  select max(reservation.hold_until) into retry_at
  from public.photo_upload_reservations as reservation
  where reservation.space_id = room and reservation.hold_until > clock_timestamp();

  return jsonb_build_object('spaceId', room, 'retryAt', retry_at);
end
$$;

create function public.delete_space(target_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  room uuid;
begin
  select id into room from public.spaces
  where id = target_space_id and id = public.my_space() and deletion_pending
  for update;
  if room is null or public.my_space() is distinct from room then
    return;
  end if;

  if exists (
    select 1 from public.photo_upload_reservations
    where space_id = room and hold_until > clock_timestamp()
  ) then
    raise exception 'Photo uploads may still complete' using errcode = 'PT409';
  end if;
  if exists (
    select 1 from storage.objects
    where bucket_id = 'gallery' and (storage.foldername(name))[1] = room::text
  ) then
    raise exception 'Remove gallery files through the Storage API before deleting the space' using errcode = 'PT412';
  end if;

  delete from public.spaces where id = room;
end
$$;

create or replace function public.leave_space() returns void
language plpgsql security definer set search_path = '' as $$
declare
  plan jsonb;
begin
  plan := public.prepare_space_deletion(leave_only => true);
  if plan is null then
    return;
  end if;
  if plan->>'retryAt' is not null then
    raise exception 'Photo uploads may still complete' using errcode = 'PT409';
  end if;

  perform public.delete_space((plan->>'spaceId')::uuid);
end
$$;

create function public.check_photo_reservation_space() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (
    select 1 from public.spaces where id = new.space_id and not deletion_pending for update
  ) then
    raise exception 'No space available for uploads' using errcode = 'PT403';
  end if;
  return new;
end
$$;

create trigger check_photo_reservation_space
before insert on public.photo_upload_reservations
for each row execute function public.check_photo_reservation_space();

create or replace function public.may_upload_gallery_object(object_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.photo_upload_reservations as reservation
    join public.spaces as space on space.id = reservation.space_id
    where reservation.space_id = public.my_space()
      and not space.deletion_pending
      and reservation.uploaded_by = auth.uid()
      and not reservation.closed
      and reservation.sign_before > statement_timestamp()
      and object_path = reservation.space_id::text || '/' || reservation.id::text
  )
$$;

create or replace function public.regenerate_invite() returns text
language plpgsql security definer set search_path = '' as $$
declare
  room uuid;
  new_invite text;
begin
  select id into room from public.spaces
  where id = public.my_space() and not deletion_pending
  for update;
  if room is null or public.my_space() is distinct from room then
    raise exception 'No space available for invitations' using errcode = 'PT403';
  end if;
  if exists (select 1 from public.members where space_id = room and user_id <> auth.uid()) then
    raise exception 'Space already has two members' using errcode = 'PT409';
  end if;

  new_invite := replace(gen_random_uuid()::text, '-', '');
  update public.spaces set invite = new_invite where id = room;
  return new_invite;
end
$$;

revoke all on function public.check_photo_reservation_space() from public, anon, authenticated;
revoke all on function public.prepare_space_deletion(uuid, boolean), public.delete_space(uuid)
  from public, anon, authenticated;
grant execute on function public.prepare_space_deletion(uuid, boolean), public.delete_space(uuid) to authenticated;
