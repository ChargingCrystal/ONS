alter table public.spaces add column deletion_pending boolean not null default false;

create function public.space_deletion_retry_at() returns timestamptz
language sql stable security definer set search_path = '' as $$
  -- Even a confirmed reservation can have an outstanding signed upload URL.
  select max(reservation.hold_until)
  from public.photo_upload_reservations as reservation
  where reservation.space_id = public.my_space() and reservation.hold_until > statement_timestamp()
$$;

create or replace function public.space_details() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', space.id,
    'invite', space.invite,
    'members', (
      select jsonb_agg(jsonb_build_object(
        'user_id', member.user_id,
        'slot', member.slot,
        'display_name', profile.display_name
      ) order by member.slot)
      from public.members as member
      left join public.profiles as profile on profile.user_id = member.user_id
      where member.space_id = space.id
    ),
    'deletion', case when space.deletion_pending
      then jsonb_build_object('retryAt', public.space_deletion_retry_at())
      else null
    end
  )
  from public.spaces as space
  where space.id = public.my_space()
$$;

create function public.prepare_space_deletion(target_space_id uuid default null, leave_only boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  room uuid;
  deleting boolean;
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

  return jsonb_build_object('spaceId', room, 'retryAt', public.space_deletion_retry_at());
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

  if public.space_deletion_retry_at() is not null then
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

create or replace function public.reserve_photo_upload(upload_mime text, upload_size integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  room uuid;
  deleting boolean;
  reserved_id uuid;
  held_bytes bigint;
  stored_bytes bigint;
  requested_at timestamptz;
begin
  if upload_size is null or upload_size not between 1 and 5242880
    or upload_mime is null or upload_mime not in ('image/jpeg', 'image/png', 'image/webp') then
    raise exception 'Unsupported photo metadata' using errcode = 'PT400';
  end if;

  select id, deletion_pending into room, deleting
  from public.spaces where id = public.my_space() for update;
  if room is null or public.my_space() is distinct from room then
    raise exception 'No space' using errcode = 'PT403';
  end if;
  if deleting then
    raise exception 'Space deletion is pending' using errcode = 'PT423';
  end if;
  requested_at := clock_timestamp();

  -- Count each active reservation at the bucket limit and all other objects at their stored size.
  with held_reservations as (
    select reservation.id
    from public.photo_upload_reservations as reservation
    where reservation.space_id = room and reservation.hold_until > requested_at
      and not reservation.closed
      and not exists (select 1 from public.photos as photo where photo.id = reservation.id)
  )
  select
    (select count(*) * 5242880 from held_reservations),
    (
      select coalesce(sum(coalesce(public.gallery_object_size(object.metadata), 5242880)), 0)
      from storage.objects as object
      where object.bucket_id = 'gallery' and (storage.foldername(object.name))[1] = room::text
        and not exists (
          select 1 from held_reservations as reservation
          where object.name = room::text || '/' || reservation.id::text
        )
    )
  into held_bytes, stored_bytes;
  if held_bytes + stored_bytes + 5242880 > 52428800 then
    raise exception 'Photo quota exceeded' using errcode = 'PT409';
  end if;

  -- Allow signing for one minute, then cover the two-hour token and a transfer grace period.
  insert into public.photo_upload_reservations (space_id, uploaded_by, mime, size, sign_before, hold_until)
  values (room, auth.uid(), upload_mime, upload_size, requested_at + interval '1 minute',
    requested_at + interval '2 hours 16 minutes')
  returning id into reserved_id;
  return jsonb_build_object('uploadId', reserved_id, 'path', room::text || '/' || reserved_id::text);
end
$$;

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
  deleting boolean;
  new_invite text;
begin
  select id, deletion_pending into room, deleting
  from public.spaces where id = public.my_space() for update;
  if room is null or public.my_space() is distinct from room then
    raise exception 'No space available for invitations' using errcode = 'PT403';
  end if;
  if deleting then
    raise exception 'Space deletion is pending' using errcode = 'PT423';
  end if;
  if exists (select 1 from public.members where space_id = room and user_id <> auth.uid()) then
    raise exception 'Space already has two members' using errcode = 'PT409';
  end if;

  new_invite := replace(gen_random_uuid()::text, '-', '');
  update public.spaces set invite = new_invite where id = room;
  return new_invite;
end
$$;

revoke all on function public.space_deletion_retry_at(), public.prepare_space_deletion(uuid, boolean), public.delete_space(uuid)
  from public, anon, authenticated;
grant execute on function public.space_deletion_retry_at(), public.prepare_space_deletion(uuid, boolean), public.delete_space(uuid)
  to authenticated;
