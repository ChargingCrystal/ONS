create policy ons_receive_own_broadcasts on realtime.messages
for select to authenticated
using (
  extension = 'broadcast'
  and topic = (select realtime.topic())
  and topic = 'ons:user:' || (select auth.uid())::text
);

create function public.broadcast_space_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous_space uuid;
  current_space uuid;
  recipient uuid;
begin
  -- Prevent callers from reusing this privileged trigger on another table.
  if tg_relid not in ('public.dates'::regclass, 'public.photos'::regclass, 'public.locations'::regclass) then
    raise exception 'Invalid table for space notifications' using errcode = '42501';
  end if;

  if tg_op <> 'INSERT' then
    previous_space := old.space_id;
  end if;
  if tg_op <> 'DELETE' then
    current_space := new.space_id;
  end if;

  -- Resolve recipients for each change so a cached channel join cannot retain access to a space.
  for recipient in
    select user_id from public.members where space_id in (previous_space, current_space)
  loop
    perform realtime.send('{}'::jsonb, tg_table_name || '.changed', 'ons:user:' || recipient::text, true);
  end loop;

  return null;
end
$$;

revoke all on function public.broadcast_space_change() from public, anon, authenticated;
grant execute on function public.broadcast_space_change() to authenticated;

create trigger broadcast_space_change
after insert or update or delete on public.dates
for each row execute function public.broadcast_space_change();

create trigger broadcast_space_change
after insert or update or delete on public.photos
for each row execute function public.broadcast_space_change();

create trigger broadcast_space_change
after insert or update or delete on public.locations
for each row execute function public.broadcast_space_change();

create function public.broadcast_space_lifecycle() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  room uuid;
  departed_user uuid;
  profile_user uuid;
  reason text;
  recipient uuid;
begin
  case
    when tg_relid = 'public.members'::regclass and tg_op = 'INSERT' then
      room := new.space_id;
      reason := 'joined';
    when tg_relid = 'public.members'::regclass and tg_op = 'DELETE' then
      room := old.space_id;
      -- A whole-space deletion already signals both members before the cascade.
      if not exists (select 1 from public.spaces where id = room) then
        return null;
      end if;
      departed_user := old.user_id;
      reason := 'left';
    when tg_relid = 'public.profiles'::regclass then
      profile_user := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
      select space_id into room from public.members where user_id = profile_user;
      reason := 'profile';
    when tg_relid = 'public.spaces'::regclass and tg_op = 'DELETE' then
      room := old.id;
      reason := 'deleted';
    else
      raise exception 'Invalid table or operation for space lifecycle notifications' using errcode = '42501';
  end case;

  for recipient in
    select user_id from public.members where space_id = room
    union
    select departed_user where departed_user is not null
  loop
    perform realtime.send(jsonb_build_object('reason', reason), 'space.changed', 'ons:user:' || recipient::text, true);
  end loop;

  -- The BEFORE DELETE trigger must return the row so the deletion proceeds.
  if tg_when = 'BEFORE' then
    return old;
  end if;
  return null;
end
$$;

revoke all on function public.broadcast_space_lifecycle() from public, anon, authenticated;
grant execute on function public.broadcast_space_lifecycle() to authenticated;

create trigger broadcast_space_lifecycle
after insert or delete on public.members
for each row execute function public.broadcast_space_lifecycle();

create trigger broadcast_space_lifecycle
after insert or update or delete on public.profiles
for each row execute function public.broadcast_space_lifecycle();

create trigger broadcast_space_lifecycle
before delete on public.spaces
for each row execute function public.broadcast_space_lifecycle();
