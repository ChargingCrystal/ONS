alter table public.photos add constraint photos_id_space_unique unique (id, space_id);
alter table public.members add constraint members_user_id_space_unique unique (user_id, space_id);

create table public.photo_reactions (
  photo_id uuid not null,
  user_id uuid not null default auth.uid(),
  space_id uuid not null default public.my_space(),
  reaction text not null check (reaction in ('heart', 'laugh', 'wow', 'sad', 'thumbs_up')),
  primary key (photo_id, user_id),
  foreign key (photo_id, space_id) references public.photos (id, space_id) on delete cascade,
  foreign key (user_id, space_id) references public.members (user_id, space_id) on delete cascade
);

create index photo_reactions_member on public.photo_reactions (user_id, space_id);

alter table public.photo_reactions enable row level security;
revoke all on public.photo_reactions from public, anon, authenticated;
grant select (photo_id, user_id, space_id, reaction), insert (photo_id, reaction), update (reaction), delete
  on public.photo_reactions to authenticated;

create policy read_space_photo_reactions on public.photo_reactions for select to authenticated
using (space_id = (select public.my_space()));

create policy write_own_photo_reactions on public.photo_reactions to authenticated
using (space_id = (select public.my_space()) and user_id = (select auth.uid()))
with check (
  space_id = (select public.my_space()) and user_id = (select auth.uid())
  and exists (
    select 1 from public.photos as photo
    where photo.id = photo_reactions.photo_id and photo.space_id = photo_reactions.space_id
  )
);

create function public.set_photo_reaction(target_photo_id uuid, reaction_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  room uuid;
  actor uuid := auth.uid();
begin
  -- Use the same lock as photo confirmation, removal, and space departure.
  select id into room from public.spaces where id = public.my_space() for update;
  if actor is null or room is null or public.my_space() is distinct from room then
    raise exception 'No space' using errcode = 'PT403';
  end if;
  if not exists (select 1 from public.photos where id = target_photo_id and space_id = room) then
    raise exception 'Photo not found' using errcode = 'PT404';
  end if;
  if reaction_key is not null and reaction_key not in ('heart', 'laugh', 'wow', 'sad', 'thumbs_up') then
    raise exception 'Invalid reaction' using errcode = 'PT400';
  end if;

  if reaction_key is null then
    delete from public.photo_reactions where photo_id = target_photo_id and user_id = actor and space_id = room;
  else
    insert into public.photo_reactions as existing (photo_id, user_id, space_id, reaction)
    values (target_photo_id, actor, room, reaction_key)
    on conflict (photo_id, user_id) do update set reaction = excluded.reaction
    where existing.reaction is distinct from excluded.reaction;
  end if;
end
$$;

revoke all on function public.set_photo_reaction(uuid, text) from public, anon, authenticated;
grant execute on function public.set_photo_reaction(uuid, text) to authenticated;

create function public.broadcast_photo_reaction() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  room uuid;
  target_photo uuid;
  recipient uuid;
begin
  if tg_relid <> 'public.photo_reactions'::regclass then
    raise exception 'Invalid table for photo reaction notifications' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.reaction is not distinct from new.reaction then
    return null;
  end if;

  room := case when tg_op = 'DELETE' then old.space_id else new.space_id end;
  target_photo := case when tg_op = 'DELETE' then old.photo_id else new.photo_id end;
  -- The existing photo trigger sends the refresh when the photo itself is deleted.
  if not exists (select 1 from public.photos where id = target_photo and space_id = room) then
    return null;
  end if;

  for recipient in select user_id from public.members where space_id = room loop
    perform realtime.send('{}'::jsonb, 'photos.changed', 'ons:user:' || recipient::text, true);
  end loop;
  return null;
end
$$;

revoke all on function public.broadcast_photo_reaction() from public, anon, authenticated;
grant execute on function public.broadcast_photo_reaction() to authenticated;

create trigger broadcast_photo_reaction
after insert or update or delete on public.photo_reactions
for each row execute function public.broadcast_photo_reaction();
