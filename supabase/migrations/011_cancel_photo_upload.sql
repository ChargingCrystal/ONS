alter table public.photo_upload_reservations
  add column cancelled boolean not null default false,
  add constraint cancelled_photo_upload_is_closed check (not cancelled or closed);

create function public.cancel_photo_upload(photo_upload_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  room uuid;
  cancelled_id uuid;
begin
  -- Serializes cancellation with confirmation, reservation and space deletion.
  select id into room from public.spaces where id = public.my_space() for update;
  if room is null or public.my_space() is distinct from room then
    return null;
  end if;

  update public.photo_upload_reservations as reservation
  set closed = true, cancelled = true
  where reservation.id = photo_upload_id
    and reservation.space_id = room
    and reservation.uploaded_by = auth.uid()
    and (not reservation.closed or reservation.cancelled)
    and not exists (
      select 1 from public.photos as photo
      where photo.id = reservation.id and photo.space_id = room
    )
  returning reservation.id into cancelled_id;

  -- Keep the path on retries so Storage cleanup can finish after a partial failure.
  return room::text || '/' || cancelled_id::text;
end
$$;

revoke all on function public.cancel_photo_upload(uuid) from public, anon, authenticated;
grant execute on function public.cancel_photo_upload(uuid) to authenticated;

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

  -- Count each active reservation and cancelled link at the bucket limit, and other objects at their stored size.
  with held_reservations as (
    select reservation.id
    from public.photo_upload_reservations as reservation
    where reservation.space_id = room and reservation.hold_until > requested_at
      and (not reservation.closed or reservation.cancelled)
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
