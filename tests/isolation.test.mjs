import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, test } from 'vitest'
import { DATE_CATEGORIES } from '../shared/date-categories'

let pg
let users

const migrations = new URL('../supabase/migrations/', import.meta.url)

beforeEach(async () => {
  pg = new PGlite()
  // Model the Supabase-owned tables and roles that the project migrations depend on.
  await pg.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to authenticated;
    insert into auth.users select gen_random_uuid() from generate_series(1, 3);

    create schema storage;
    create table storage.buckets (
      id text primary key,
      name text not null,
      public boolean not null default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table storage.objects (
      bucket_id text not null references storage.buckets(id),
      name text not null,
      metadata jsonb,
      owner_id text,
      created_at timestamptz not null default now(),
      primary key (bucket_id, name)
    );
    create function storage.foldername(name text) returns text[] language sql immutable as $$
      select parts[1:cardinality(parts) - 1]
      from (select string_to_array(name, '/') as parts) as path
    $$;
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select on storage.buckets to authenticated;
    grant select, insert, delete on storage.objects to authenticated;

    create schema realtime;
    create table realtime.messages (
      topic text not null,
      extension text not null,
      event text,
      payload jsonb,
      private boolean not null default true
    );
    alter table realtime.messages enable row level security;
    grant usage on schema realtime to anon, authenticated;
    grant select, insert on realtime.messages to anon, authenticated;
    create function realtime.topic() returns text language sql stable as
      $$select nullif(current_setting('realtime.topic', true), '')$$;
    create function realtime.send(payload jsonb, event text, topic text, private boolean)
    returns void language sql as $$
      insert into realtime.messages(payload, event, topic, private, extension)
      values (payload, event, topic, private, 'broadcast')
    $$;
  `)
  users = (await pg.query('select id from auth.users order by id')).rows
}, 15_000)

async function migrate(seedLegacyRows, seedAfterFile = '002_private_gallery.sql') {
  const migrationFiles = (await readdir(migrations))
    .filter(name => /^\d+_.+\.sql$/.test(name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  for (const filename of migrationFiles) {
    await pg.exec(await readFile(new URL(filename, migrations), 'utf8'))
    if (filename === seedAfterFile && seedLegacyRows) {
      await seedLegacyRows()
    }
  }

  await pg.exec('set role authenticated')
}

afterEach(async () => {
  await pg.close()
})

const login = i => pg.query("select set_config('request.jwt.claim.sub',$1,false)", [users[i].id])

const userTopic = index => 'ons:user:' + users[index].id
const setTopic = topic => pg.query("select set_config('realtime.topic',$1,false)", [topic])

async function pairForRealtime() {
  await migrate()
  await login(0)
  await pg.query('select create_space()')
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  await login(1)
  await pg.query('select join_space($1)', [invite])
  await login(2)
  await pg.query('select create_space()')
  await login(0)
  await clearBroadcasts()
}

async function clearBroadcasts() {
  await pg.exec('reset role; delete from realtime.messages; set role authenticated')
}

async function assertBroadcasts(...signals) {
  await pg.exec('reset role')
  const { rows } = await pg.query('select topic, event, payload, private from realtime.messages order by topic, event')
  const expected = signals.flatMap(({ event, recipients, payload = {} }) => recipients.map(index => ({
    topic: userTopic(index), event, payload, private: true,
  })))
  expected.sort((a, b) => a.topic.localeCompare(b.topic) || a.event.localeCompare(b.event))
  assert.deepEqual(rows, expected)
  await clearBroadcasts()
}

async function assertBroadcast(event, recipients, payload) {
  await assertBroadcasts({ event, recipients, payload })
}

test('weather membership returns only the current space with rounded saved locations in slot order', async () => {
  await pairForRealtime()
  await pg.query('insert into locations(lat, lon) values (52.5162, 13.3777)')
  await login(2)
  await pg.query('insert into locations(lat, lon) values (40, 30)')
  assert.deepEqual((await pg.query('select * from weather_members()')).rows, [
    { user_id: users[2].id, slot: 1, lat: 40, lon: 30 },
  ])
  await login(1)
  assert.deepEqual((await pg.query('select * from weather_members()')).rows, [
    { user_id: users[0].id, slot: 1, lat: 52.52, lon: 13.38 },
    { user_id: users[1].id, slot: 2, lat: null, lon: null },
  ])
  await pg.query('select leave_space()')
  assert.deepEqual((await pg.query('select * from weather_members()')).rows, [])
  await pg.exec('set role anon')
  await assert.rejects(pg.query('select * from weather_members()'), { code: '42501' })
})

test('external cache entries are caller-scoped and expire after 24 hours or ten minutes', async () => {
  await pairForRealtime()
  const key = 'a'.repeat(64)
  const data = { results: [] }
  const read = provider => pg.query('select read_external_data_cache($1, $2) as data', [provider, key])
  const write = provider => pg.query('select write_external_data_cache($1, $2, $3)', [provider, key, data])
  await write('geocode')
  await write('weather')
  assert.deepEqual((await read('geocode')).rows, [{ data }])
  await login(2)
  assert.deepEqual((await read('geocode')).rows, [{ data: null }])
  assert.deepEqual((await read('weather')).rows, [{ data: null }])
  await assert.rejects(pg.query('select * from ons_external.cache'), { code: '42501' })
  await pg.exec('set role anon')
  await assert.rejects(read('geocode'), { code: '42501' })
  await pg.exec('reset role')
  const { rows } = await pg.query(`
    select provider, extract(epoch from (expires_at - created_at))::int as ttl
    from ons_external.cache order by provider
  `)
  assert.deepEqual(rows, [{ provider: 'geocode', ttl: 86400 }, { provider: 'weather', ttl: 600 }])
  await pg.exec("update ons_external.cache set expires_at = clock_timestamp() - interval '1 second'; set role authenticated")
  await login(0)
  assert.deepEqual((await read('geocode')).rows, [{ data: null }])
  assert.deepEqual((await read('weather')).rows, [{ data: null }])
})

test('the geocoding permit is global, protected from other callers, and blocks dispatch during cooldown', async () => {
  await pairForRealtime()
  const acquire = async () => (await pg.query('select acquire_geocode_permit() as lease')).rows[0].lease
  const lease = await acquire()
  assert.match(lease, /^[0-9a-f-]{36}$/)
  await login(2)
  assert.equal(await acquire(), null)
  await pg.query('select release_geocode_permit($1)', [lease])
  assert.equal(await acquire(), null)
  await login(0)
  await pg.query('select release_geocode_permit($1)', [lease])
  assert.equal(await acquire(), null)
  await pg.exec("reset role; update ons_external.geocode_gate set blocked_until = clock_timestamp() - interval '1 second'; set role authenticated")
  await login(2)
  assert.notEqual(await acquire(), null)
  await pg.exec('set role anon')
  await assert.rejects(acquire(), { code: '42501' })
})

test('Realtime grants only owner access to private Broadcast topics and denies client sends', async () => {
  await migrate()
  await pg.exec('reset role')
  await pg.query("insert into realtime.messages(topic, extension) values ($1, 'broadcast'), ($1, 'presence')", [userTopic(0)])
  await pg.exec('set role authenticated')
  await login(0)
  await setTopic(userTopic(0))
  assert.deepEqual((await pg.query('select extension from realtime.messages')).rows, [{ extension: 'broadcast' }])
  await assert.rejects(pg.query("insert into realtime.messages(topic, extension) values ($1, 'broadcast')", [userTopic(0)]), { code: '42501' })
  await setTopic(userTopic(1))
  assert.deepEqual((await pg.query('select extension from realtime.messages')).rows, [])
  await login(2)
  await setTopic(userTopic(0))
  assert.deepEqual((await pg.query('select extension from realtime.messages')).rows, [])
  await pg.exec('set role anon')
  assert.deepEqual((await pg.query('select extension from realtime.messages')).rows, [])
})

test('Realtime emits empty private refresh signals for date, location and photo changes to both partners only', async () => {
  await pairForRealtime()
  for (const sql of [
    "insert into dates(title, category) values ('Private title', 'movie')",
    "update dates set status = 'done'",
    'delete from dates',
  ]) {
    await pg.query(sql)
    await assertBroadcast('dates.changed', [0, 1])
  }
  for (const sql of [
    'insert into locations(lat, lon) values (52, 12)',
    'update locations set lat = 53',
    'select delete_my_location()',
  ]) {
    await pg.query(sql)
    await assertBroadcast('locations.changed', [0, 1])
  }

  const { uploadId, path } = (await pg.query("select reserve_photo_upload('image/png', 10) as data")).rows[0].data
  await pg.query("insert into storage.objects(bucket_id, name, metadata) values ('gallery', $1, $2)", [path, { size: 10, mimetype: 'image/png' }])
  await assertBroadcast('photos.changed', [])
  await pg.query('select confirm_photo($1)', [uploadId])
  await assertBroadcast('photos.changed', [0, 1])
  await pg.exec('reset role')
  await pg.query('update photos set uploaded_by = null where id = $1', [uploadId])
  await assertBroadcast('photos.changed', [0, 1])
  await pg.query("delete from storage.objects where bucket_id = 'gallery' and name = $1", [path])
  await pg.query('select forget_photo($1)', [uploadId])
  await assertBroadcast('photos.changed', [0, 1])
})

test('Realtime stops routing space changes to a former partner and rolls back aborted notifications', async () => {
  await pairForRealtime()
  await login(1)
  await pg.query('insert into locations(lat, lon) values (52, 12)')
  await assertBroadcast('locations.changed', [0, 1])
  await pg.query('select leave_space()')
  await assertBroadcasts(
    { event: 'locations.changed', recipients: [0] },
    { event: 'space.changed', recipients: [0, 1], payload: { reason: 'left' } },
  )
  await pg.query('select leave_space()')
  await assertBroadcasts()

  await login(0)
  await pg.exec("begin; insert into dates(title, category) values ('Canceled', 'movie'); rollback")
  await assertBroadcast('dates.changed', [])
  await pg.query("insert into dates(title, category) values ('New plan', 'movie')")
  await assertBroadcast('dates.changed', [0])
})

test('Realtime signals a new membership to both partners and profile changes only to current members', async () => {
  await migrate()
  await login(2)
  await pg.query('select create_space()')
  await assertBroadcast('space.changed', [2], { reason: 'joined' })

  await login(0)
  await pg.query('select create_space()')
  await assertBroadcast('space.changed', [0], { reason: 'joined' })
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  await login(1)
  await pg.query('select join_space($1)', [invite])
  await assertBroadcast('space.changed', [0, 1], { reason: 'joined' })

  await pg.query("insert into profiles(display_name) values ('Personal name')")
  await assertBroadcast('space.changed', [0, 1], { reason: 'profile' })
  await pg.query("update profiles set display_name = 'Updated name' where user_id = auth.uid()")
  await assertBroadcast('space.changed', [0, 1], { reason: 'profile' })
  await pg.query('select leave_space()')
  await assertBroadcast('space.changed', [0, 1], { reason: 'left' })
  await pg.query("update profiles set display_name = 'Unpaired name' where user_id = auth.uid()")
  await assertBroadcasts()
})

test('Realtime signals a committed space deletion to both members before cascading membership deletion', async () => {
  await pairForRealtime()
  const { id } = (await pg.query('select id from spaces')).rows[0]
  await pg.query("insert into dates(title, category) values ('Date to remove', 'walk')")
  await pg.query('insert into locations(lat, lon) values (52, 12)')
  await clearBroadcasts()

  await pg.exec('reset role; begin')
  await pg.query('delete from spaces where id = $1', [id])
  await pg.exec('rollback')
  await assertBroadcasts()

  await pg.exec('reset role')
  await pg.query('delete from spaces where id = $1', [id])
  await assertBroadcast('space.changed', [0, 1], { reason: 'deleted' })
  assert.deepEqual((await pg.query('select id from spaces')).rows, [])
  await login(2)
  assert.equal((await pg.query('select id from spaces')).rows.length, 1)
})

test('a user cannot forge notifications by reusing the Realtime trigger on a temporary table', async () => {
  await pairForRealtime()
  await pg.exec(`
    create temp table spoof(space_id uuid);
    create trigger forge_broadcast after insert on spoof
      for each row execute function public.broadcast_space_change();
  `)
  await assert.rejects(pg.query('insert into spoof values (public.my_space())'), { code: '42501' })
  await assertBroadcast('spoof.changed', [])
})

const mebibyte = 1024 * 1024

async function createPhotoSpace() {
  await migrate()
  await login(0)
  const { id } = (await pg.query('select create_space() as id')).rows[0]
  return id
}

async function reservePhoto(size) {
  const { data } = (await pg.query("select reserve_photo_upload('image/png', $1) as data", [size])).rows[0]
  return data
}

function storePhoto(path, size) {
  return pg.query("insert into storage.objects(bucket_id, name, metadata) values ('gallery', $1, $2)", [
    path, { size, mimetype: 'image/png' },
  ])
}

async function uploadAndConfirmPhoto(size) {
  const reservation = await reservePhoto(size)
  await storePhoto(reservation.path, size)
  await pg.query('select confirm_photo($1)', [reservation.uploadId])
  return reservation
}

function deletePhotoObject(path) {
  return pg.query("delete from storage.objects where bucket_id = 'gallery' and name = $1", [path])
}

test('photo reactions replace one entry, refresh both partners and disappear when the author leaves', async () => {
  await pairForRealtime()
  const { uploadId } = await uploadAndConfirmPhoto(100)
  await clearBroadcasts()

  await pg.query('select set_photo_reaction($1, $2)', [uploadId, 'heart'])
  await assertBroadcast('photos.changed', [0, 1])
  await pg.query('select set_photo_reaction($1, $2)', [uploadId, 'laugh'])
  await assertBroadcast('photos.changed', [0, 1])
  await pg.query('select set_photo_reaction($1, $2)', [uploadId, 'laugh'])
  await assertBroadcasts()
  assert.deepEqual((await pg.query('select user_id, reaction from photo_reactions')).rows, [
    { user_id: users[0].id, reaction: 'laugh' },
  ])

  await login(1)
  await pg.query('select set_photo_reaction($1, $2)', [uploadId, 'wow'])
  await assertBroadcast('photos.changed', [0, 1])
  await pg.query('select set_photo_reaction($1, null)', [uploadId])
  await assertBroadcast('photos.changed', [0, 1])
  await pg.query('select set_photo_reaction($1, null)', [uploadId])
  await assertBroadcasts()
  assert.deepEqual((await pg.query('select user_id, reaction from photo_reactions')).rows, [
    { user_id: users[0].id, reaction: 'laugh' },
  ])

  await pg.query('select set_photo_reaction($1, $2)', [uploadId, 'sad'])
  await clearBroadcasts()
  await pg.query('select leave_space()')
  await assertBroadcasts(
    { event: 'photos.changed', recipients: [0] },
    { event: 'space.changed', recipients: [0, 1], payload: { reason: 'left' } },
  )
  assert.deepEqual((await pg.query('select user_id from photo_reactions')).rows, [])
  await assert.rejects(pg.query('select set_photo_reaction($1, $2)', [uploadId, 'heart']), { code: 'PT403' })
  await login(0)
  assert.deepEqual((await pg.query('select user_id from photo_reactions')).rows, [{ user_id: users[0].id }])
})

test('photo reaction RLS isolates spaces and limits authenticated writes to known keys and the caller', async () => {
  await pairForRealtime()
  const { uploadId } = await uploadAndConfirmPhoto(100)
  const unconfirmed = await reservePhoto(100)
  await assert.rejects(pg.query('select set_photo_reaction($1, $2)', [unconfirmed.uploadId, 'heart']), { code: 'PT404' })
  await assert.rejects(pg.query('select set_photo_reaction($1, $2)', [uploadId, 'invalid']), { code: 'PT400' })
  await assert.rejects(pg.query('insert into photo_reactions(photo_id, reaction) values ($1, $2)', [uploadId, 'invalid']), { code: '23514' })
  await pg.query('insert into photo_reactions(photo_id, reaction) values ($1, $2)', [uploadId, 'heart'])
  await assert.rejects(pg.query('insert into photo_reactions(photo_id, reaction) values ($1, $2)', [uploadId, 'wow']), { code: '23505' })

  await login(1)
  assert.deepEqual((await pg.query('select reaction from photo_reactions')).rows, [{ reaction: 'heart' }])
  assert.deepEqual((await pg.query("update photo_reactions set reaction = 'sad' returning reaction")).rows, [])
  assert.deepEqual((await pg.query('delete from photo_reactions returning reaction')).rows, [])
  await assert.rejects(pg.query('insert into photo_reactions(photo_id, user_id, reaction) values ($1, $2, $3)', [uploadId, users[0].id, 'sad']), { code: '42501' })

  await login(2)
  assert.deepEqual((await pg.query('select reaction from photo_reactions')).rows, [])
  await assert.rejects(pg.query('select set_photo_reaction($1, null)', [uploadId]), { code: 'PT404' })
  await assert.rejects(pg.query('insert into photo_reactions(photo_id, reaction) values ($1, $2)', [uploadId, 'heart']), { code: '42501' })

  await pg.exec('set role anon')
  await assert.rejects(pg.query('select reaction from photo_reactions'), { code: '42501' })
  await assert.rejects(pg.query('select set_photo_reaction($1, null)', [uploadId]), { code: '42501' })
})

test('photo reaction writes remain available while deletion is pending and cascade with their photo', async () => {
  const spaceId = await createPhotoSpace()
  const photo = await uploadAndConfirmPhoto(100)
  await pg.query('select prepare_space_deletion($1)', [spaceId])
  await pg.query('select set_photo_reaction($1, $2)', [photo.uploadId, 'thumbs_up'])
  assert.deepEqual((await pg.query('select reaction from photo_reactions')).rows, [{ reaction: 'thumbs_up' }])
  await pg.query('select set_photo_reaction($1, null)', [photo.uploadId])
  await pg.query('select set_photo_reaction($1, $2)', [photo.uploadId, 'heart'])
  await deletePhotoObject(photo.path)
  await pg.query('select forget_photo($1)', [photo.uploadId])
  await pg.exec('reset role')
  assert.deepEqual((await pg.query('select reaction from photo_reactions')).rows, [])
})

test('photo upload cancellation is scoped to the uploader and prevents signing or confirming again', async () => {
  await pairForRealtime()
  const upload = await reservePhoto(100)
  await storePhoto(upload.path, 100)

  for (const index of [1, 2]) {
    await login(index)
    const result = await pg.query('select cancel_photo_upload($1) as path', [upload.uploadId])
    assert.equal(result.rows[0].path, null)
  }

  await login(0)
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await pg.query('select cancel_photo_upload($1) as path', [upload.uploadId])
    assert.equal(result.rows[0].path, upload.path)
  }
  assert.equal((await pg.query('select may_upload_gallery_object($1) as allowed', [upload.path])).rows[0].allowed, false)
  await assert.rejects(pg.query('select confirm_photo($1)', [upload.uploadId]), { code: 'PT404' })
  assert.deepEqual((await pg.query('select name from storage.objects')).rows, [{ name: upload.path }])
  await pg.exec('set role anon')
  await assert.rejects(pg.query('select cancel_photo_upload($1)', [upload.uploadId]), { code: '42501' })
})

test('photo upload cancellation preserves an already confirmed photo', async () => {
  await createPhotoSpace()
  const upload = await uploadAndConfirmPhoto(100)
  const result = await pg.query('select cancel_photo_upload($1) as path', [upload.uploadId])
  assert.equal(result.rows[0].path, null)
  assert.deepEqual((await pg.query('select id from photos')).rows, [{ id: upload.uploadId }])
  assert.deepEqual((await pg.query('select name from storage.objects')).rows, [{ name: upload.path }])
})

test('photo upload cancellation keeps the expiry of a possibly issued link for deletion and quota', async () => {
  await createPhotoSpace()
  const upload = await reservePhoto(100)
  const before = (await pg.query('select space_deletion_retry_at() as retry_at')).rows[0].retry_at
  await pg.query('select cancel_photo_upload($1)', [upload.uploadId])
  const after = (await pg.query('select space_deletion_retry_at() as retry_at')).rows[0].retry_at
  assert.notEqual(before, null)
  assert.deepEqual(after, before)

  for (let index = 0; index < 9; index++) {
    await reservePhoto(1)
  }
  await assert.rejects(reservePhoto(1), { code: 'PT409' })
  await expireUploadReservation(upload.uploadId)
  await reservePhoto(1)
})

test.each(['cancelled', 'never confirmed'])('counts stored bytes after a %s photo hold expires', async state => {
  await createPhotoSpace()
  const upload = await reservePhoto(100)
  if (state === 'cancelled') {
    await pg.query('select cancel_photo_upload($1)', [upload.uploadId])
    // Supabase's signed upload endpoint can finish a previously authorized transfer after cancellation.
    await pg.exec('reset role')
  }
  await storePhoto(upload.path, 100)
  await pg.exec('set role authenticated')
  for (let index = 0; index < 9; index++) {
    await reservePhoto(1)
  }

  await expireUploadReservation(upload.uploadId)
  await assert.rejects(reservePhoto(1), { code: 'PT409' })
  await deletePhotoObject(upload.path)
  await reservePhoto(1)
})

async function expireUploadReservation(id) {
  await pg.exec('reset role')
  await pg.query(`
    update photo_upload_reservations
    set sign_before = now() - interval '1 minute', hold_until = now() - interval '1 second'
    where id = $1
  `, [id])
  await pg.exec('set role authenticated')
}

test('space deletion protects other spaces and cascades only after the partner removes gallery files', async () => {
  await pairForRealtime()
  const { id } = (await pg.query('select id from spaces')).rows[0]
  await pg.query("insert into dates(title, category) values ('Shared date', 'walk')")
  await pg.query('insert into locations(lat, lon) values (52, 12)')
  const photo = await uploadAndConfirmPhoto(100)
  await expireUploadReservation(photo.uploadId)

  await login(2)
  const { id: otherSpace } = (await pg.query('select id from spaces')).rows[0]
  const otherPhoto = await uploadAndConfirmPhoto(100)
  const denied = (await pg.query('select prepare_space_deletion($1) as plan', [id])).rows[0].plan
  assert.equal(denied, null)
  await pg.query('select delete_space($1)', [id])

  await pg.exec('set role anon')
  await assert.rejects(pg.query('select prepare_space_deletion($1)', [id]), { code: '42501' })
  await assert.rejects(pg.query('select delete_space($1)', [id]), { code: '42501' })
  await pg.exec('set role authenticated')
  await login(1)
  const { plan } = (await pg.query('select prepare_space_deletion($1) as plan', [id])).rows[0]
  assert.deepEqual(plan, { spaceId: id, retryAt: null })
  await assert.rejects(pg.query('select delete_space($1)', [id]), { code: 'PT412' })
  assert.deepEqual((await pg.query('select name from storage.objects')).rows, [{ name: photo.path }])
  assert.equal((await pg.query('select my_space() as id')).rows[0].id, id)

  await clearBroadcasts()
  await deletePhotoObject(photo.path)
  await pg.query('select delete_space($1)', [id])
  await assertBroadcast('space.changed', [0, 1], { reason: 'deleted' })
  await pg.exec('reset role')
  for (const table of ['dates', 'locations', 'members', 'photos', 'photo_upload_reservations']) {
    assert.deepEqual((await pg.query('select 1 from public.' + table + ' where space_id = $1', [id])).rows, [])
  }
  assert.deepEqual((await pg.query('select id from spaces order by id')).rows, [{ id: otherSpace }])
  assert.deepEqual((await pg.query('select name from storage.objects')).rows, [{ name: otherPhoto.path }])
  await pg.exec('set role authenticated')
  await pg.query('select create_space()')
  await pg.query('select delete_space($1)', [id])
  for (let index = 0; index < 10; index++) {
    await reservePhoto(1)
  }
})

test('starting deletion stops new reservations and signing while a previously issued link can still write', async () => {
  const id = await createPhotoSpace()
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  const photo = await uploadAndConfirmPhoto(100)
  const pending = await reservePhoto(100)
  assert.equal((await pg.query('select may_upload_gallery_object($1) as allowed', [pending.path])).rows[0].allowed, true)
  await deletePhotoObject(photo.path)
  for (let index = 0; index < 9; index++) {
    await reservePhoto(1)
  }

  const { plan } = (await pg.query('select prepare_space_deletion($1) as plan', [id])).rows[0]
  assert.equal(plan.spaceId, id)
  assert.ok(Date.parse(plan.retryAt) > Date.now())
  assert.equal((await pg.query('select may_upload_gallery_object($1) as allowed', [pending.path])).rows[0].allowed, false)
  await assert.rejects(reservePhoto(1), { code: 'PT423' })
  await assert.rejects(pg.query('select regenerate_invite()'), { code: 'PT423' })
  await login(2)
  await assert.rejects(pg.query('select join_space($1)', [invite]), { code: '22023' })

  await login(0)
  await pg.exec('reset role')
  await pg.query(`
    update photo_upload_reservations
    set sign_before = now() - interval '1 minute', hold_until = now() - interval '1 second'
    where space_id = $1 and id <> $2
  `, [id, photo.uploadId])
  await pg.exec('set role authenticated')
  await assert.rejects(pg.query('select delete_space($1)', [id]), { code: 'PT409' })
  assert.equal((await pg.query('select my_space() as id')).rows[0].id, id)
  await expireUploadReservation(photo.uploadId)
  const { plan: retry } = (await pg.query('select prepare_space_deletion($1) as plan', [id])).rows[0]
  assert.deepEqual(retry, { spaceId: id, retryAt: null })
  await pg.query('select delete_space($1)', [id])
  assert.equal((await pg.query('select my_space() as id')).rows[0].id, null)
})

test('both members see the pending cleanup and the same retry time after reloading the space', async () => {
  await pairForRealtime()
  const { data: active } = (await pg.query('select space_details() as data')).rows[0]
  assert.equal(active.deletion, null)
  const confirmed = await uploadAndConfirmPhoto(100)
  const { plan } = (await pg.query('select prepare_space_deletion($1) as plan', [active.id])).rows[0]
  assert.ok(plan.retryAt)

  for (const index of [0, 1]) {
    await login(index)
    const { data } = (await pg.query('select space_details() as data')).rows[0]
    assert.deepEqual(data.deletion, { retryAt: plan.retryAt })
    assert.equal(data.members.length, 2)
  }
  await login(2)
  assert.equal((await pg.query('select space_details() as data')).rows[0].data.deletion, null)

  await login(0)
  await expireUploadReservation(confirmed.uploadId)
  assert.deepEqual((await pg.query('select space_details() as data')).rows[0].data.deletion, { retryAt: null })
})

test('leaving as the final member deletes a space with an empty gallery', async () => {
  const id = await createPhotoSpace()
  await pg.query("insert into dates(title, category) values ('Unshared date', 'walk')")
  await pg.query('select leave_space()')
  await pg.exec('reset role')
  assert.deepEqual((await pg.query('select id from spaces where id = $1', [id])).rows, [])
  assert.deepEqual((await pg.query('select id from dates where space_id = $1', [id])).rows, [])
})

test('reserves the maximum upload size before allocating signed paths', async () => {
  await createPhotoSpace()
  for (let index = 0; index < 10; index++) {
    await reservePhoto(1)
  }
  await assert.rejects(reservePhoto(1), { code: 'PT409' })
  await login(2)
  await pg.query('select create_space()')
  await reservePhoto(1)
})

test('photo quota allows twelve sequential 100 KB uploads and confirmations', async () => {
  await createPhotoSpace()
  for (let index = 0; index < 12; index++) {
    await uploadAndConfirmPhoto(100_000)
  }
  assert.deepEqual((await pg.query('select size from photos')).rows, Array.from({ length: 12 }, () => ({ size: 100_000 })))
})

test('photo quota charges a confirmed upload by its stored bytes and closes its signing window', async () => {
  const space = await createPhotoSpace()
  const size = 100_000
  const confirmed = await uploadAndConfirmPhoto(size)
  for (let index = 0; index < 8; index++) {
    await reservePhoto(1)
  }

  const fillerPath = space + '/quota-filler'
  await pg.exec('reset role')
  await storePhoto(fillerPath, 5 * mebibyte - size)
  await storePhoto(space + '/one-extra-byte', 1)
  await pg.exec('set role authenticated')
  await assert.rejects(reservePhoto(1), { code: 'PT409' })
  await deletePhotoObject(space + '/one-extra-byte')

  // Eight holds, the two stored objects, and the new hold add up to exactly 50 MiB.
  await reservePhoto(1)
  const { allowed } = (await pg.query('select may_upload_gallery_object($1) as allowed', [confirmed.path])).rows[0]
  assert.equal(allowed, false)
})

test('photo quota is available immediately after deleting a confirmed photo', async () => {
  await createPhotoSpace()
  const photo = await uploadAndConfirmPhoto(5 * mebibyte)
  for (let index = 0; index < 9; index++) {
    await reservePhoto(1)
  }
  await assert.rejects(reservePhoto(1), { code: 'PT409' })

  await deletePhotoObject(photo.path)
  await pg.query('select forget_photo($1)', [photo.uploadId])
  await reservePhoto(1)
  await assert.rejects(pg.query('select confirm_photo($1)', [photo.uploadId]), { code: 'PT404' })
})

test('photo quota holds 5 MiB for an unconfirmed upload through hold_until', async () => {
  await createPhotoSpace()
  const pending = await reservePhoto(100_000)
  await storePhoto(pending.path, 100_000)
  for (let index = 0; index < 9; index++) {
    await reservePhoto(1)
  }

  await pg.exec('reset role')
  await pg.query("update photo_upload_reservations set sign_before = now() - interval '1 second' where id = $1", [pending.uploadId])
  await pg.exec('set role authenticated')
  await assert.rejects(reservePhoto(1), { code: 'PT409' })

  await pg.exec('reset role')
  await pg.query("update photo_upload_reservations set hold_until = now() - interval '1 second' where id = $1", [pending.uploadId])
  await pg.exec('set role authenticated')
  await assert.rejects(reservePhoto(1), { code: 'PT409' })
  await deletePhotoObject(pending.path)
  await reservePhoto(1)
})

test('photo quota rejects a new hold when stored bytes alone would put it over 50 MiB', async () => {
  const space = await createPhotoSpace()
  await pg.exec('reset role')
  for (let index = 0; index < 9; index++) {
    await storePhoto(space + '/stored-' + index, 5 * mebibyte)
  }
  await storePhoto(space + '/one-extra-byte', 1)
  await pg.exec('set role authenticated')

  await assert.rejects(reservePhoto(1), { code: 'PT409' })
  await deletePhotoObject(space + '/one-extra-byte')
  await reservePhoto(1)
})

test('confirms stored photo metadata at most once and isolates foreign spaces', async () => {
  await migrate()
  await login(0)
  const { id: space } = (await pg.query('select create_space() as id')).rows[0]
  const { uploadId, path } = (await pg.query("select reserve_photo_upload('image/png', 10) as data")).rows[0].data
  assert.equal(path, space + '/' + uploadId)
  await assert.rejects(pg.query('select confirm_photo($1)', [uploadId]), { code: 'PT404' })
  await pg.query("insert into storage.objects(bucket_id, name, metadata) values ('gallery', $1, $2)", [path, { size: 11, mimetype: 'image/png' }])
  await assert.rejects(pg.query('select confirm_photo($1)', [uploadId]), { code: 'PT400' })
  await pg.exec('reset role')
  await pg.query('update storage.objects set metadata = $2 where name = $1', [path, { size: 10, mimetype: 'image/png' }])
  await pg.exec('set role authenticated')
  const { photo } = (await pg.query('select confirm_photo($1) as photo', [uploadId])).rows[0]
  assert.equal(photo.id, uploadId)
  assert.equal(photo.size, 10)
  assert.deepEqual((await pg.query('select confirm_photo($1) as photo', [uploadId])).rows[0].photo, photo)
  await login(2)
  await pg.query('select create_space()')
  assert.deepEqual((await pg.query('select id from photos')).rows, [])
  await assert.rejects(pg.query('select confirm_photo($1)', [uploadId]), { code: 'PT404' })
  await assert.rejects(pg.query('select forget_photo($1)', [uploadId]), { code: 'PT404' })
})

test('preserves compatible legacy gallery objects and charges incompatible objects to the quota', async () => {
  const id = '11111111-1111-4111-8111-111111111111'
  let path
  await migrate(async () => {
    await pg.exec('set role authenticated')
    await login(0)
    const { space } = (await pg.query('select create_space() as space')).rows[0]
    path = space + '/' + id
    await pg.query("insert into storage.objects(bucket_id, name, metadata, owner_id) values ('gallery', $1, $2, $3)", [
      path, { size: 10, mimetype: 'image/png' }, users[0].id,
    ])
    await pg.query("insert into storage.objects(bucket_id, name) values ('gallery', $1)", [space + '/legacy-missing-metadata'])
    await pg.exec('reset role')
  })
  await login(0)
  assert.deepEqual((await pg.query('select id, path, size, uploaded_by from photos')).rows, [
    { id, path, size: 10, uploaded_by: users[0].id },
  ])
  for (let index = 0; index < 8; index++) {
    await pg.query("select reserve_photo_upload('image/png', 1)")
  }
  await assert.rejects(pg.query("select reserve_photo_upload('image/png', 1)"), { code: 'PT409' })
})

test('profiles are visible to the owner and current partner, with owner-only writes', async () => {
  await migrate()
  await login(0)
  await pg.query("insert into profiles(display_name) values ('Alex')")
  await pg.query('select create_space()')
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  await login(1)
  await pg.query('select join_space($1)', [invite])
  assert.deepEqual((await pg.query('select display_name from profiles')).rows, [{ display_name: 'Alex' }])
  const { data } = (await pg.query('select space_details() as data')).rows[0]
  assert.deepEqual(data.members, [
    { user_id: users[0].id, slot: 1, display_name: 'Alex' },
    { user_id: users[1].id, slot: 2, display_name: null },
  ])
  assert.deepEqual((await pg.query("update profiles set display_name = 'Changed' returning display_name")).rows, [])
  await assert.rejects(pg.query("insert into profiles(display_name) values (' Sam ')"), { code: '23514' })
  await pg.query("insert into profiles(display_name) values ('Sam')")
  await pg.query("insert into profiles(display_name) values ('Sammy') on conflict (user_id) do update set display_name = excluded.display_name")
  assert.deepEqual((await pg.query('select my_profile() as data')).rows[0].data, { display_name: 'Sammy' })
  await login(2)
  assert.deepEqual((await pg.query('select display_name from profiles')).rows, [])
  await pg.exec('set role anon')
  await assert.rejects(pg.query('select display_name from profiles'), { code: '42501' })
})

test('a sole member can rotate the invite and a full space cannot issue another', async () => {
  await migrate()
  await login(0)
  await assert.rejects(pg.query('select regenerate_invite()'), { code: 'PT403' })
  await pg.query('select create_space()')
  const { invite: oldInvite } = (await pg.query('select invite from spaces')).rows[0]
  const { invite } = (await pg.query('select regenerate_invite() as invite')).rows[0]
  assert.notEqual(invite, oldInvite)
  await login(1)
  await assert.rejects(pg.query('select join_space($1)', [oldInvite]), { code: '22023' })
  await pg.query('select join_space($1)', [invite])
  await assert.rejects(pg.query('select regenerate_invite()'), { code: 'PT409' })
})

test('leaving removes membership and location and lets the remaining partner re-invite', async () => {
  await migrate()
  await login(0)
  await pg.query('select create_space()')
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  await pg.query("insert into dates(title, category) values ('Shared walk', 'walk')")
  const { path: photo } = (await pg.query("select reserve_photo_upload('image/png', 10) as data")).rows[0].data
  await pg.query("insert into storage.objects(bucket_id, name) values ('gallery', $1)", [photo])
  await pg.query('insert into locations(lat, lon) values (52, 12)')
  await pg.query("insert into profiles(display_name) values ('Alex')")
  await login(1)
  await pg.query('select join_space($1)', [invite])
  await pg.query('insert into locations(lat, lon) values (53, 13)')
  await login(0)
  await pg.query('select leave_space()')
  await pg.query('select leave_space()')
  assert.deepEqual((await pg.query('select title from dates')).rows, [])
  assert.deepEqual((await pg.query('select name from storage.objects')).rows, [])
  await login(1)
  assert.deepEqual((await pg.query('select title from dates')).rows, [{ title: 'Shared walk' }])
  assert.deepEqual((await pg.query('select name from storage.objects')).rows, [{ name: photo }])
  assert.deepEqual((await pg.query('select user_id from locations')).rows, [{ user_id: users[1].id }])
  assert.deepEqual((await pg.query('select display_name from profiles')).rows, [])
  const { invite: replacement } = (await pg.query('select regenerate_invite() as invite')).rows[0]
  await login(2)
  await pg.query('select join_space($1)', [replacement])
  await pg.query('select leave_space()')
  await login(1)
  const { invite: finalInvite } = (await pg.query('select regenerate_invite() as invite')).rows[0]
  const { plan } = (await pg.query('select prepare_space_deletion(leave_only => true) as plan')).rows[0]
  assert.ok(plan.retryAt)
  assert.equal((await pg.query('select my_space() as id')).rows[0].id, plan.spaceId)
  await login(2)
  await assert.rejects(pg.query('select join_space($1)', [finalInvite]), { code: '22023' })
})

test('a user can delete only their own location and can repeat the deletion', async () => {
  await migrate()
  await login(0)
  await pg.query('select create_space()')
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  await pg.query('insert into locations(lat, lon) values (52, 12)')
  await login(1)
  await pg.query('select join_space($1)', [invite])
  await pg.query('insert into locations(lat, lon) values (53, 13)')
  assert.deepEqual((await pg.query('delete from locations where user_id = $1 returning user_id', [users[0].id])).rows, [])
  await pg.query('select delete_my_location()')
  await pg.query('select delete_my_location()')
  assert.deepEqual((await pg.query('select user_id from locations')).rows, [{ user_id: users[0].id }])
})

test('operator Auth deletion removes personal rows while the surviving partner can pair again', async () => {
  await migrate()
  await login(0)
  await pg.query('select create_space()')
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  await pg.query("insert into profiles(display_name) values ('Alex')")
  await pg.query('insert into locations(lat, lon) values (52, 12)')
  await login(1)
  await pg.query('select join_space($1)', [invite])
  await pg.exec('reset role')
  await pg.query('delete from auth.users where id = $1', [users[0].id])
  for (const table of ['profiles', 'members', 'locations']) {
    assert.deepEqual((await pg.query('select user_id from ' + table + ' where user_id = $1', [users[0].id])).rows, [])
  }
  await pg.exec('set role authenticated')
  const { invite: replacement } = (await pg.query('select regenerate_invite() as invite')).rows[0]
  await login(2)
  await pg.query('select join_space($1)', [replacement])
  await pg.query('select leave_space()')
  await login(1)
  const { invite: finalInvite } = (await pg.query('select regenerate_invite() as invite')).rows[0]
  await pg.exec('reset role')
  await pg.query('delete from auth.users where id = $1', [users[1].id])
  await pg.exec('set role authenticated')
  await login(2)
  await assert.rejects(pg.query('select join_space($1)', [finalInvite]), { code: '22023' })
})

function expectedUtcMonths(serverTime) {
  const now = new Date(serverTime)
  return Array.from({ length: 12 }, (_, index) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + index, 1)).toISOString().slice(0, 7))
}

test('dashboard fills all twelve months when the space is empty', async () => {
  await migrate()
  await login(0)
  await pg.query('select create_space()')
  const { dashboard } = (await pg.query('select dashboard()')).rows[0]
  assert.deepEqual(dashboard.datesByMonth, expectedUtcMonths(dashboard.serverTime).map(month => ({ month, total: 0 })))
  assert.deepEqual(dashboard.meetingDaysByMonth, expectedUtcMonths(dashboard.serverTime).map(month => ({ month, meetingDays: 0 })))
  assert.equal(dashboard.averageDaysBetweenMeetings, null)
  assert.deepEqual(dashboard.categoriesByMonth, [])
  assert.equal(dashboard.nextMeeting, null)
})

test('dashboard uses UTC month boundaries and excludes other spaces and dates outside the series', async () => {
  await migrate()
  await pg.exec("set time zone 'Pacific/Kiritimati'; begin")
  await login(0)
  await pg.query('select create_space()')
  await login(1)
  await pg.query('select create_space()')
  await pg.query("insert into dates(title, category) values ('Foreign', 'game')")

  await pg.exec('reset role')
  await login(0)
  await pg.query(`
    with boundary as (
      select date_trunc('month', now() at time zone 'UTC') as month
    )
    insert into public.dates(space_id, title, category, created_at)
    select public.my_space(), seed.title, seed.category, seed.created_at at time zone 'UTC'
    from boundary cross join lateral (values
      ('Too old', 'walk', month - interval '11 months 1 microsecond'),
      ('Window start', 'walk', month - interval '11 months'),
      ('Previous month', 'walk', month - interval '1 microsecond'),
      ('Current month', 'walk', month),
      ('Another category', 'movie', month),
      ('Next month', 'walk', month + interval '1 month')
    ) as seed(title, category, created_at)
  `)
  await pg.exec('set role authenticated')
  const { dashboard } = (await pg.query('select dashboard()')).rows[0]
  const months = expectedUtcMonths(dashboard.serverTime)
  const totals = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]
  assert.deepEqual(dashboard.datesByMonth, months.map((month, index) => ({ month, total: totals[index] })))
  assert.deepEqual(dashboard.categoriesByMonth.filter(row => row.month === months[11]), [
    { month: months[11], category: 'movie', total: 1 },
    { month: months[11], category: 'walk', total: 1 },
  ])
  assert.equal(dashboard.categoriesByMonth.reduce((total, row) => total + row.total, 0), 6)
  await pg.exec('commit')
})

test('dashboard counts distinct completed UTC meeting days and averages gaps across months for both partners', async () => {
  await pairForRealtime()
  await pg.exec("set time zone 'Pacific/Kiritimati'; begin")
  await pg.query(`
    with bounds as (
      select now() as server_time, date_trunc('month', now() at time zone 'UTC') as current_month
    )
    insert into public.dates (title, category, status, meeting_at)
    select seed.title, 'walk', seed.status, seed.meeting_time at time zone 'UTC'
    from bounds cross join lateral (values
      ('Earlier month', 'done', current_month - interval '1 month 1 day'),
      ('One meeting day', 'done', current_month - interval '1 month'),
      ('Same UTC day', 'done', current_month - interval '1 month' + interval '23 hours'),
      ('Six days later', 'done', current_month - interval '1 month' + interval '6 days'),
      ('Planned in the past', 'planned', current_month - interval '1 month' + interval '2 days'),
      ('Missing timestamp', 'done', null),
      ('Future', 'done', (server_time at time zone 'UTC') + interval '1 second'),
      ('Before the window', 'done', current_month - interval '11 months 1 microsecond')
    ) as seed(title, status, meeting_time)
  `)
  await login(2)
  await pg.query(`
    insert into public.dates (title, category, status, meeting_at)
    values ('Foreign meeting', 'walk', 'done', (date_trunc('month', now() at time zone 'UTC')
      - interval '1 month' + interval '3 days') at time zone 'UTC')
  `)

  for (const index of [0, 1]) {
    await login(index)
    const { dashboard } = (await pg.query('select dashboard()')).rows[0]
    assert.deepEqual(dashboard.meetingDaysByMonth, expectedUtcMonths(dashboard.serverTime).map((month, monthIndex) => ({
      month,
      meetingDays: monthIndex === 9 ? 1 : monthIndex === 10 ? 2 : 0,
    })))
    assert.equal(dashboard.averageDaysBetweenMeetings, 3.5)
  }
  await login(2)
  const { dashboard } = (await pg.query('select dashboard()')).rows[0]
  assert.equal(dashboard.meetingDaysByMonth.reduce((total, row) => total + row.meetingDays, 0), 1)
  assert.equal(dashboard.averageDaysBetweenMeetings, null)
  await pg.exec('commit')
})

test('dashboard includes the first day of its UTC window and leaves the average null for one meeting day', async () => {
  await migrate()
  await login(0)
  await pg.query('select create_space()')
  await pg.exec('begin')
  await pg.query(`
    insert into public.dates (title, category, status, meeting_at)
    values ('First day', 'walk', 'done', (date_trunc('month', now() at time zone 'UTC')
      - interval '11 months') at time zone 'UTC')
  `)
  const { dashboard } = (await pg.query('select dashboard()')).rows[0]
  assert.deepEqual(dashboard.meetingDaysByMonth[0], {
    month: expectedUtcMonths(dashboard.serverTime)[0],
    meetingDays: 1,
  })
  assert.equal(dashboard.averageDaysBetweenMeetings, null)
  await pg.exec('commit')
})

test('the anonymous health probe can run without access to private data or other RPCs', async () => {
  await migrate()
  await assert.rejects(pg.query('select public.database_health()'), { code: '42501' })
  await pg.exec('set role anon')
  assert.deepEqual((await pg.query('select public.database_health()')).rows, [{ database_health: true }])
  await assert.rejects(pg.query('select * from public.dates'), { code: '42501' })
  await assert.rejects(pg.query('select public.dashboard()'), { code: '42501' })
})

test('rounds saved coordinates during migration and enforces precision on direct authenticated writes', async () => {
  await migrate(async () => {
    await pg.exec('set role authenticated')
    await login(0)
    await pg.query('select create_space()')
    await pg.query('insert into locations(lat, lon) values (1.005, -12.345)')
    await pg.exec('reset role')
  }, '010_dashboard_meeting_history.sql')

  assert.deepEqual((await pg.query('select lat, lon from locations')).rows, [{ lat: 1.01, lon: -12.35 }])
  const updated = await pg.query('update locations set lon = 17.123 returning lat, lon')
  assert.deepEqual(updated.rows, [{ lat: 1.01, lon: 17.12 }])
  await assert.rejects(pg.query('update locations set lon = 180.001'), { code: '23514' })
  await pg.query('delete from locations')
  await assert.rejects(pg.query('insert into locations(lat, lon) values (90.001, 13)'), { code: '23514' })
  const saved = await pg.query('insert into locations(lat, lon) values (-89.999, 179.999) returning lat, lon')
  assert.deepEqual(saved.rows, [{ lat: -90, lon: 180 }])
})

test('pairing, one-time invite, shared dates, private locations and outsider isolation', async () => {
  await migrate()
  await login(0)
  await pg.query('select create_space()')
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  await pg.query("insert into dates(title,category) values('Cinema','movie')")
  await pg.query('insert into locations(lat,lon) values(52,12)')
  await login(1)
  await pg.query('select join_space($1)', [invite])
  assert.equal((await pg.query('select title from dates')).rows[0].title, 'Cinema')
  assert.equal((await pg.query('update locations set lat=0 returning *')).rows.length, 0)
  await pg.query("update dates set status='done'")
  assert.equal((await pg.query('select dashboard() as data')).rows[0].data.categoriesByMonth[0].total, 1)
  await assert.rejects(pg.query('select create_space()'))
  await login(2)
  await assert.rejects(pg.query('select join_space($1)', [invite]))
  await pg.query('select create_space()')
  for (const table of ['dates', 'locations']) {
    assert.equal((await pg.query('select * from ' + table)).rows.length, 0)
  }
  assert.equal((await pg.query('select * from members')).rows.length, 1)
  assert.equal((await pg.query('select * from spaces')).rows.length, 1)
})

test('a partner can read the other partner’s location', async () => {
  await migrate()
  await login(0)
  await pg.query('select create_space()')
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  await pg.query('insert into locations(lat, lon) values (52, 12)')

  await login(1)
  await pg.query('select join_space($1)', [invite])
  const { rows } = await pg.query('select user_id, lat, lon from locations')
  assert.deepEqual(rows, [{ user_id: users[0].id, lat: 52, lon: 12 }])
})

test('dashboard returns the earliest upcoming planned meeting in the caller’s space', async () => {
  await migrate()
  await login(1)
  await pg.query('select create_space()')
  await pg.query("insert into dates(title, category, meeting_at) values ('Other space', 'movie', now() + interval '1 hour')")

  await login(0)
  await pg.query('select create_space()')
  await pg.query(`insert into dates(title, category, status, meeting_at) values
    ('Past', 'movie', 'planned', now() - interval '1 day'),
    ('Done', 'movie', 'done', now() + interval '2 hours'),
    ('Next', 'movie', 'planned', now() + interval '1 day'),
    ('Later', 'movie', 'planned', now() + interval '2 days')`)
  const { data } = (await pg.query('select dashboard() as data')).rows[0]
  assert.equal(data.nextMeeting.title, 'Next')
})

test('the private gallery allows shared access and enforces space boundaries for reads, uploads and deletions', async () => {
  await migrate()
  await login(0)
  const { id } = (await pg.query('select create_space() as id')).rows[0]
  const { invite } = (await pg.query('select invite from spaces')).rows[0]
  assert.deepEqual((await pg.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'gallery'")).rows, [
    { public: false, file_size_limit: 5242880, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'] }
  ])
  const { path: photo } = (await pg.query("select reserve_photo_upload('image/png', 10) as data")).rows[0].data
  const insertPhoto = name => pg.query("insert into storage.objects(bucket_id, name) values ('gallery', $1)", [name])
  const listPhotos = () => pg.query("select name from storage.objects where bucket_id = 'gallery'")
  const removePhoto = () => pg.query("delete from storage.objects where bucket_id = 'gallery' and name = $1 returning name", [photo])
  await assert.rejects(insertPhoto(id + '/11111111-1111-4111-8111-111111111111'), { code: '42501' })
  await insertPhoto(photo)

  await login(2)
  await pg.query('select create_space()')
  assert.deepEqual((await listPhotos()).rows, [])
  await assert.rejects(insertPhoto(id + '/22222222-2222-4222-8222-222222222222'), { code: '42501' })
  assert.deepEqual((await removePhoto()).rows, [])

  await login(1)
  await pg.query('select join_space($1)', [invite])
  assert.deepEqual((await listPhotos()).rows, [{ name: photo }])
  assert.deepEqual((await removePhoto()).rows, [{ name: photo }])
  assert.deepEqual((await listPhotos()).rows, [])
})

test('migrates legacy dates and combines localized aliases in the dashboard', async () => {
  const mapping = [
    ['dinner', 'dinner'],
    [' Abendessen ', 'dinner'],
    ['AVONDETEN', 'dinner'],
    ['movie', 'movie'],
    ['film', 'movie'],
    ['cinema', 'movie'],
    ['\tKiNo\n', 'movie'],
    ['bioscoop', 'movie'],
    ['walk', 'walk'],
    ['Spaziergang', 'walk'],
    ['wandeling', 'walk'],
    ['trip', 'trip'],
    ['Ausflug', 'trip'],
    ['uitstapje', 'trip'],
    ['video_call', 'video_call'],
    ['video call', 'video_call'],
    ['Videoanruf', 'video_call'],
    ['videobellen', 'video_call'],
    ['game', 'game'],
    ['Spiel', 'game'],
    ['spel', 'game'],
    ['other', 'other'],
    ['Unknown legacy category', 'other'],
  ]
  const legacyDates = mapping.map(([category], index) => ({
    title: 'Legacy date ' + String(index).padStart(2, '0'),
    category,
  }))
  await migrate(async () => {
    await pg.exec('set role authenticated')
    await login(0)
    await pg.query('select create_space()')
    for (const { title, category } of legacyDates) {
      await pg.query("insert into dates(title, category, meeting_at) values ($1, $2, '2099-01-01T00:00:00Z')", [title, category])
    }
    await pg.exec('reset role')
  })

  await login(0)
  const { rows } = await pg.query('select title, category from dates order by title')
  assert.deepEqual(rows, legacyDates.map(({ title }, index) => ({ title, category: mapping[index][1] })))
  const { data } = (await pg.query('select dashboard() as data')).rows[0]
  assert.equal(data.categoriesByMonth.find(({ category }) => category === 'movie')?.total, 5)
  assert.ok(mapping.some(([, category]) => category === data.nextMeeting.category))
})

test('Postgres rejects unsupported categories on insert and update', async () => {
  await migrate()
  await login(0)
  await pg.query('select create_space()')
  const { rows } = await pg.query(`
    insert into dates(title, category)
    select 'Date ' || category, category from unnest($1::text[]) as category
    returning category
  `, [DATE_CATEGORIES])
  assert.deepEqual(rows.map(row => row.category).sort(), [...DATE_CATEGORIES].sort())
  await assert.rejects(pg.query("insert into dates(title, category) values ('Cinema', 'cinema')"), { code: '23514' })
  await assert.rejects(pg.query("update dates set category = 'Movie'"), { code: '23514' })
})
