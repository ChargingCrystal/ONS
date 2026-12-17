# Ons · Couple Planner

Ons is a Nuxt 3 app with a Nitro API and Supabase Postgres, Auth, and private Storage. The API forwards the signed-in user's token to Supabase, where row-level security controls data access.

The [ER diagram](docs/ER_DIAGRAM.md) documents the database tables, keys, relationships, and access rules.

## Local setup

Install Node 22.12 or later, Docker, and the Supabase CLI. From the repository root, run:

```sh
npm ci
supabase start
supabase migration up --local
cp .env.example .env
```

Copy the public or anon key from `supabase status` to `NUXT_PUBLIC_SUPABASE_KEY` and start the app with `npm run dev`. Local Auth allows test signups without email confirmation. The home page links to the database health check.

For a new hosted Supabase project, apply all SQL migrations in numerical order. Set the public Supabase URL and key in Vercel, allow the app's HTTPS origin in Supabase Auth URL Configuration, and enable email confirmation for public signups. To enable Google login, configure the Google provider in Supabase Auth and register the callback URL shown there in the Google Console.

## Auth and demo

The Nuxt plugin exposes the browser Supabase client as `useNuxtApp().$supabase`. Use `auth.signUp({ email, password })`, `auth.signInWithPassword({ email, password })`, `auth.signInWithOAuth({ provider: 'google' })`, and `auth.signOut()`. Supabase Auth handles passwords, session refresh, and rate limits. Send the current access token on protected Nitro calls.

This local demo uses Bash, curl, and jq.

```sh
source .env
signup() {
  curl -fsS "$NUXT_PUBLIC_SUPABASE_URL/auth/v1/signup" -H "apikey: $NUXT_PUBLIC_SUPABASE_KEY" \
    -H 'Content-Type: application/json' -d "$(jq -nc --arg email "$1" '{email:$email,password:"Ons-local-demo-2026!"}')" | jq -er .access_token
}
A=$(signup "a-$(date +%s)@example.org")
B=$(signup "b-$(date +%s)@example.org")
api() {
  local token="$1" route="$2"
  shift 2
  curl -fsS "http://localhost:3000/api/$route" -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@"
}
api "$A" space -X POST
CODE=$(api "$A" space | jq -r .invite)
api "$B" space/join -d "$(jq -nc --arg code "$CODE" '{code:$code}')"
api "$A" dates -d '{"title":"Movie night","category":"movie","meeting_at":"2027-01-15T18:00:00Z"}'
api "$B" dates
api "$B" dashboard
```

## API

Send `Authorization: Bearer <access_token>` on authenticated routes and `Accept: application/json` to request JSON errors. The request and response schemas and their TypeScript types are exported from [shared/api-contract.ts](shared/api-contract.ts). The error schema and `ApiErrorCode` are exported from [shared/api-errors.ts](shared/api-errors.ts).

| Method and path | Auth | Request | Success | Error codes |
| --- | --- | --- | --- | --- |
| `GET /api/health` | Public | — | `200` with `{"status":"ok"}` after a Supabase database round trip | `503 internal` if the probe fails or times out |
| `GET /api/space` | Bearer | — | `200` with `id`, `invite`, `members` including nullable `display_name`, and nullable `deletion` with a nullable `retryAt` after migration `009`. `204` when unpaired. | `unauthorized`, `internal` |
| `POST /api/space` | Bearer | — | `200` with the new space `id` | `already_paired`, `unauthorized`, `internal` |
| `POST /api/space/join` | Bearer | JSON `code`, 32 lowercase hex characters | `200` with the joined space `id`. Joining consumes the invite. | `invite_invalid`, `already_paired`, `validation_failed`, `unauthorized`, `internal` |
| `POST /api/space/invite` | Bearer | — | `200` with a new `invite` for a sole member while their space accepts invites. The old code expires immediately. | `no_space`, `space_deleting`, `already_paired`, `unauthorized`, `internal` |
| `DELETE /api/space` | Bearer | JSON `spaceId` from the space being deleted | `204` after deletion or when the caller belongs to a different or no space. `202` with `spaceId` and `retryAt` while existing photo uploads can still complete. | `validation_failed`, `unauthorized`, `internal` |
| `DELETE /api/space/membership` | Bearer | — | `204` after leaving or when already unpaired. Leaving as the last member also removes the space and its gallery. `202` with `spaceId` and `retryAt` if that cleanup needs to wait for existing uploads. | `unauthorized`, `internal` |
| `GET /api/profile` | Bearer | — | `200` with the caller's `display_name`, or null in that field if unset | `unauthorized`, `internal` |
| `PUT /api/profile` | Bearer | JSON `display_name`, 1–60 characters after trimming | `200` with the saved `display_name` | `validation_failed`, `unauthorized`, `internal` |
| `GET /api/dates` | Bearer | Optional `q`, `category` key, `status`, `sort`, `order`, `offset` | `200` with up to 50 date rows containing category keys | `validation_failed`, `unauthorized`, `internal` |
| `POST /api/dates` | Bearer | JSON `title`, `category` key, optional `status` and `meeting_at` | `200` with the created date row | `validation_failed`, `no_space`, `unauthorized`, `internal` |
| `PATCH /api/dates/:id` | Bearer | UUID `id` and at least one writable date field. A supplied `category` must be a key. | `200` with the updated date row | `validation_failed`, `not_found`, `unauthorized`, `internal` |
| `DELETE /api/dates/:id` | Bearer | UUID `id` | `204` | `validation_failed`, `not_found`, `unauthorized`, `internal` |
| `GET /api/location` | Bearer | — | `200` with `partners`, `distanceKm`, and `midpoint`. Unavailable derived values are null. | `unauthorized`, `internal` |
| `PUT /api/location` | Bearer | JSON numbers `lat` (`−90` to `90`) and `lon` (`−180` to `180`) | `200` with the saved location row. The API validates the original ranges, then rounds both inputs to two decimal places using `roundCoordinate` from `shared/location-precision.ts`. Migration `012` rounds existing locations and enforces the precision on direct database writes. | `validation_failed`, `no_space`, `unauthorized`, `internal` |
| `DELETE /api/location` | Bearer | — | `204`, including when the caller has no saved location | `unauthorized`, `internal` |
| `GET /api/geocode` | Bearer | Query `q`, 1–160 characters after trimming | `200` with `results`, up to five `{label, lat, lon}` objects rounded to two decimal places | `validation_failed`, `unauthorized`, `rate_limited`, `upstream_unavailable`, `internal` |
| `GET /api/weather` | Bearer | — | `200` with `members` in space slot order. Each has a `userId` and either `weather` with `temperatureC` and `weatherCode`, or `weather: null`. Unpaired callers receive an empty array. | `validation_failed`, `unauthorized`, `upstream_unavailable`, `internal` |
| `GET /api/dashboard` | Bearer | — | `200` with `serverTime`, `nextMeeting`, twelve UTC `datesByMonth` totals, historical `categoriesByMonth`, twelve UTC `meetingDaysByMonth` counts, and nullable `averageDaysBetweenMeetings` | `unauthorized`, `internal` |
| `GET /api/photos` | Bearer | Optional `offset` | `200` with up to 30 confirmed photos newest first. Each includes metadata, a five-minute signed URL when available, and a `reactions` array. | `validation_failed`, `no_space`, `unauthorized`, `internal` |
| `POST /api/photos/upload-url` | Bearer | JSON `mime` and `size` in bytes, up to 5 MiB | `200` with `uploadId`, `path`, `signedUrl`, and `token` while the space accepts uploads | `validation_failed`, `quota_exceeded`, `no_space`, `space_deleting`, `unauthorized`, `internal` |
| `POST /api/photos/confirm` | Bearer | JSON `uploadId` from the reservation | `200` with the confirmed photo row. The uploader can retry using the same ID. | `validation_failed`, `not_found`, `no_space`, `unauthorized`, `internal` |
| `DELETE /api/photos/uploads/:uploadId` | Bearer | UUID `uploadId` from the reservation | `204` after cancellation or when the caller cannot cancel that ID. Also available while space deletion is pending. | `validation_failed` for malformed UUIDs, `unauthorized`, `internal` |
| `DELETE /api/photos/:name` | Bearer | UUID `name` from the gallery | `204` when a confirmed photo is removed | `validation_failed`, `not_found`, `no_space`, `unauthorized`, `internal` |
| `PUT /api/photos/:name/reaction` | Bearer | Gallery UUID `name` and JSON `reaction` set to `heart`, `laugh`, `wow`, `sad`, or `thumbs_up` | `204` after setting or replacing the caller's reaction | `validation_failed`, `not_found`, `no_space`, `unauthorized`, `internal` |
| `DELETE /api/photos/:name/reaction` | Bearer | Gallery UUID `name` | `204` after removing the caller's own reaction, including when a visible photo has no reaction from that caller | `validation_failed`, `not_found`, `no_space`, `unauthorized`, `internal` |

### External data

Submit place searches explicitly with `GET /api/geocode?q=Berlin`. A response can contain `{"results":[{"label":"Berlin, Deutschland","lat":52.52,"lon":13.40}]}`. A successful search with no matches returns `{"results":[]}`. Nitro calls Nominatim with `format=jsonv2`, `limit=5`, and the Ons User-Agent. Its Supabase cache keeps successful results for up to 24 hours per caller. A shared database permit keeps public Nominatim traffic to at most one request per second across app instances. A busy permit returns `429 rate_limited` with `Retry-After`.

For the public Nominatim service, search on explicit submission only. Avoid autocomplete, background or bulk lookups, and personal or confidential search terms. Display OpenStreetMap attribution with geocoding results. Set the private Vercel environment variable `NUXT_NOMINATIM_SEARCH_URL=https://nominatim.openstreetmap.org/search` on the intended deployment. Deployments using the public service must share the same Supabase rate limiter. An unset URL disables upstream geocoding. The URL can be changed to another Nominatim-compatible HTTPS service without changing app code. [Nominatim Usage Policy](https://operations.osmfoundation.org/policies/nominatim/) · [OpenStreetMap attribution](https://www.openstreetmap.org/copyright)

`GET /api/weather` sends only each member's saved, rounded coordinates to Open-Meteo and caches current conditions for up to ten minutes per caller. Members without a saved location have `weather: null`. This example shows a space with one saved location.

```json
{
  "members": [
    { "userId": "2a25f433-e77c-44ae-a120-b573c60840b0", "weather": { "temperatureC": 12.3, "weatherCode": 3 } },
    { "userId": "b77a61bb-234e-4858-8ba1-ce08d6919af4", "weather": null }
  ]
}
```

Display Open-Meteo attribution with weather data. The free Open-Meteo endpoint is limited to non-commercial use and is subject to its usage quotas. [Open-Meteo terms](https://open-meteo.com/en/terms) · [Current conditions and WMO weather codes](https://open-meteo.com/en/docs)

Both routes send `Cache-Control: no-store`. Provider timeouts, HTTP errors including provider `429`, and invalid provider responses return `502 upstream_unavailable`. Load weather independently of `/api/dashboard` so the dashboard works when the provider is unavailable. Apply and verify migration `014_external_data.sql` before merging the API changes.

### Photo reactions

After migration `013`, `GET /api/photos` returns a `reactions` array for each photo. An item could have `"reactions": [{"userId":"2a25f433-e77c-44ae-a120-b573c60840b0","reaction":"heart"}]` or `"reactions": []` if nobody reacted. The IDs match the members in `GET /api/space`. The client maps each key to a symbol. A member can react once per confirmed photo in their own space, including during pending space deletion. Leaving a space removes the departing member's reactions there.

An unpaired caller receives `403 no_space`. For paired callers, an unconfirmed, unknown, or foreign photo returns `404 not_found`. A malformed path or invalid `PUT` body returns `400 validation_failed`.

The reaction table's trigger emits the existing private `photos.changed` event with the same payload. Clients can refresh the gallery and merge the new `reactions` by photo name using their existing subscription.

### Database health and keep-alive

For the rollout of `007`, the backend owner runs `supabase db push --dry-run` against the intended hosted project after final review. Check that the dry run lists only `007_database_health.sql`, then run `supabase db push` from the same reviewed revision before merging the endpoint into `main`.

Both healthy and degraded responses send `Cache-Control: no-store`. A degraded check returns `503` with `data.code` set to `internal`. The two response schemas are `healthResponseSchema` and `healthUnavailableResponseSchema`.

In GitHub, go to **Settings → Secrets and variables → Actions → Variables → New repository variable**. Set `HEALTH_URL` to `https://<app-domain>/api/health` using the public deployment's domain. After the workflow reaches the default branch, run **Actions → Supabase keep-alive → Run workflow** to verify the setup. The schedule checks the endpoint daily at 07:17 UTC.

### Date category keys

Import `DATE_CATEGORIES` and `DateCategory` from [shared/date-categories.ts](shared/date-categories.ts). The keys are `dinner`, `movie`, `walk`, `trip`, `video_call`, `game`, and `other`. Use them for date forms, the list filter, date responses, and dashboard charts. Translate their display labels in German, English, and Dutch.

For example, `GET /api/dates?category=movie` filters by movie dates. Create or update requests use `"category":"movie"`, and the returned date row contains the same key. To clear the filter, omit `category`. An empty `category`, a translated label such as `Kino`, or any other non-key returns HTTP `400` with `data.code = "validation_failed"`.

Migration `003` trims surrounding whitespace and maps known legacy aliases case-insensitively. For example, `Kino`, `film`, and `cinema` become `movie` and share one dashboard category. Unrecognized values become `other`. Apply the migration before serving this API version.

### Profiles and space lifecycle

After applying migration `004`, clients can display each member's `display_name` in the space response. Use a translated fallback for a null name. `PUT /api/profile` with `{"display_name":"Alex"}` returns `{"display_name":"Alex"}`. Refresh the space after saving a name, rotating the invite, or leaving.

A normal departure removes the caller's membership and saved location and invalidates the invite. The remaining partner keeps the shared dates and photos and can generate another invite. Slot numbers can be either 1 or 2 for a sole member, so determine invite eligibility from the member count.

#### Space deletion

After applying migration `009`, either member can delete their shared space with `DELETE /api/space` and `{"spaceId":"<space UUID>"}`. Ask for explicit confirmation in the UI. The UUID ties a retry to the space the user confirmed. A departure by the last member, or a departure during an already pending deletion, runs the same cleanup through `DELETE /api/space/membership`. The UI can use `members.length === 1` to choose a destructive confirmation for a final departure.

Starting deletion invalidates the invite and stops new photo upload links. Existing signed links can remain usable after the permission change, so the endpoint returns `202` while a reservation still protects an upload. `retryAt` follows the latest hold across all reservations, including confirmed uploads. Deleting a space right after an upload can therefore take about two hours plus the transfer grace period. Both deletion and departure callers handle `SpaceDeletionPendingResponse` by retaining the pending state and retrying `DELETE /api/space` with the returned `spaceId` at or after the ISO timestamp `retryAt`. [Supabase signed upload behavior](https://supabase.com/docs/guides/storage/uploads/faq)

Both members see `deletion: null` for an active space or `deletion: { "retryAt": "<ISO timestamp>" }` during cleanup. If the waiting window has elapsed, a pending space has `deletion: { "retryAt": null }` and cleanup can be retried immediately. Return `409` with `data.code = "space_deleting"` for new invite and upload requests while pending. Dates can still be read and edited during that time.

The API removes the gallery files under the space prefix through the Storage API with the member's JWT. It then deletes the database space, which cascades to dates, locations, memberships, photos, and reservations. If either step fails, the member can repeat the request to finish cleanup. On `204`, reload the space and clear cached space data if the membership is gone. The other member receives `space.changed` with reason `deleted` after the database deletion commits.

#### Operator-managed account deletion

1. Verify the deletion request and the account's UUID in **Supabase → Authentication → Users**. If the requester can still sign in, they can leave their space first to remove membership and their saved location.
2. Check whether the account owns Storage objects. Supabase can reject account deletion until ownership is resolved. Use supported Storage operations to reassign objects that the remaining partner should keep or remove objects approved for deletion. Review the whole project, including the private `gallery` bucket.
3. Delete the verified Auth user using the Supabase dashboard. Foreign keys remove the user's profile, membership, and saved location. Confirm the remaining partner can still access the space and regenerate an invite. An empty space's old invite cannot be redeemed.
4. Coordinate cleanup for abandoned spaces separately. Deleting an Auth user removes their membership but can leave gallery files and a space without members. Deleting the Auth user ends token refresh, while access tokens already issued may remain valid until expiry. The removed membership blocks shared-space reads through RLS.

The app does not expose an Auth account-deletion endpoint or require a service-role key in Nitro. [Supabase user deletion](https://supabase.com/docs/guides/auth/managing-user-data#deleting-users)

### Dashboard charts

Use `datesByMonth` for the monthly trend and `categoriesByMonth` for category breakdowns. Both group dates by their UTC creation month. The trend includes the current UTC month and the eleven preceding months in chronological order, with zeros for gaps. The category breakdown continues to include all recorded months. Use `serverTime` with `nextMeeting` for the countdown.

The planning and countdown fields for a space with three dates created in November 2026 and no upcoming meeting are:

```json
{
  "serverTime": "2026-11-26T11:00:00Z",
  "nextMeeting": null,
  "datesByMonth": [
    {"month":"2025-12","total":0}, {"month":"2026-01","total":0},
    {"month":"2026-02","total":0}, {"month":"2026-03","total":0},
    {"month":"2026-04","total":0}, {"month":"2026-05","total":0},
    {"month":"2026-06","total":0}, {"month":"2026-07","total":0},
    {"month":"2026-08","total":0}, {"month":"2026-09","total":0},
    {"month":"2026-10","total":0}, {"month":"2026-11","total":3}
  ],
  "categoriesByMonth": [{"month":"2026-11","category":"movie","total":3}]
}
```

Apply migration `006` before the frontend depends on `datesByMonth`.

### B7 meeting history contract

Use `datesByMonth` for the F8 line chart and compute the cumulative series in the frontend. It shows when date ideas were created. Apply migration `010` before using the meeting history fields in `DashboardResponse`.

`meetingDaysByMonth` contains twelve `{ month, meetingDays }` entries in the same chronological UTC months as `datesByMonth`, including zero counts. Count a UTC calendar day once if any date on it has `status = 'done'` and `meeting_at` at or before `serverTime`. Entries with an unset `meeting_at` do not contribute.

`averageDaysBetweenMeetings` is one number for the whole window. Sort the distinct meeting days and average the calendar-day gaps between consecutive days with both endpoints in the window. Return `null` when the window contains fewer than two distinct meeting days.

For qualifying meetings on November 1, November 20, and December 8, the added fields are:

```json
{
  "meetingDaysByMonth": [
    {"month":"2026-01","meetingDays":0}, {"month":"2026-02","meetingDays":0},
    {"month":"2026-03","meetingDays":0}, {"month":"2026-04","meetingDays":0},
    {"month":"2026-05","meetingDays":0}, {"month":"2026-06","meetingDays":0},
    {"month":"2026-07","meetingDays":0}, {"month":"2026-08","meetingDays":0},
    {"month":"2026-09","meetingDays":0}, {"month":"2026-10","meetingDays":0},
    {"month":"2026-11","meetingDays":2}, {"month":"2026-12","meetingDays":1}
  ],
  "averageDaysBetweenMeetings": 18.5
}
```

### Direct photo uploads

1. Send `POST /api/photos/upload-url` with JSON such as `{"mime":"image/png","size":5242880}`. Supported MIME types are `image/jpeg`, `image/png`, and `image/webp`. Use the final compressed file's MIME and size.
2. Send the bytes directly to the private `gallery` bucket with the Supabase SDK. The signed token is for that path only. Keep it out of application logs.

   ```ts
   const { error } = await supabase.storage.from('gallery')
     .uploadToSignedUrl(reservation.path, reservation.token, file, { contentType: file.type })
   if (error) throw error
   ```

3. Send `POST /api/photos/confirm` with `{"uploadId":"<reservation UUID>"}`. The server checks the stored MIME and byte count, then returns the registered photo. Retry confirmation with the same ID after an interrupted response. The gallery lists confirmed rows and may return a null URL when a file cannot be signed.

The old binary `POST /api/photos` returns `405`. Both upload POSTs carry JSON so the image bypasses the Vercel Function request-body limit. A space has a **50 MiB** quota. An open, unconfirmed upload holds **5 MiB** through the signing window, the signed token's lifetime, and a 15-minute transfer grace period. Confirmation releases the hold and counts the stored file size. Deleting a confirmed photo frees its stored bytes immediately. [Supabase signed upload URLs](https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl)

Apply migration `005` before serving this API version. Existing gallery objects with a compatible path, MIME, and size are backfilled. Objects without compatible metadata stay in Storage and count toward the quota.

After migration `011`, cancel an unconfirmed upload with `DELETE /api/photos/uploads/:uploadId`. Cancellation closes the caller's reservation for signing and confirmation and removes its file through the Storage API if present. It still works while space deletion is pending. A well-formed ID for an unknown, foreign, or already-confirmed upload returns `204` and leaves Storage untouched. Confirmed photos use `DELETE /api/photos/:name`.

A previously issued signed URL can still upload after cancellation. A cancelled reservation keeps its **5 MiB** hold until the original deadline, and cancellation does not shorten the space deletion's `retryAt`. During the hold, any file at the reserved path is included in that hold. After expiry, the actual size of any remaining unconfirmed file counts toward the quota. [Supabase signed upload behavior](https://supabase.com/docs/guides/storage/uploads/faq)

There is no scheduled sweep. A client with the upload ID can retry cancellation after a late transfer or Storage failure, and can cancel a never-confirmed upload even after the hold expires while still a member of its space. Deleting the space, including through the last member's departure, removes any remaining gallery files and reservations.

### Live updates

After applying migration `008`, use the signed-in Supabase client to subscribe to the private Broadcast topic `ons:user:<user-id>`. Use the Auth user ID from the current session. Date, photo, and location signals carry `{}`. Space signals carry a `reason`. Supabase may add a generated message `id`, which the app can ignore. Refresh the affected views through `useApi()` when the event arrives.

| Source table | Broadcast event | Requests to refresh |
| --- | --- | --- |
| `public.dates` | `dates.changed` | `GET /api/dates` and `GET /api/dashboard` |
| `public.photos`, `public.photo_reactions` | `photos.changed` | `GET /api/photos` |
| `public.locations` | `locations.changed` | `GET /api/location` |
| `public.members`, `public.profiles`, `public.spaces` | `space.changed` | `GET /api/space` |

The `space.changed` payload is `{ "reason": "joined" }` when a membership is added, including the first membership in a new space. The reason is `left` when a member leaves, `profile` when a member’s profile changes, and `deleted` when the entire space is deleted. A departure signals the departing user and the remaining member. A deletion signals both members using the membership at the time of deletion.

Use `space.changed` to replace `useSpaceAutoRefresh` polling. If `GET /api/space` returns `204`, clear cached space data and show the unpaired state. If the user is on a page that requires a space, return them to the space page.

```ts
const channel = supabase.channel(`ons:user:${session.user.id}`, { config: { private: true } })
  .on('broadcast', { event: 'dates.changed' }, () => refreshDatesAndDashboard())
  .on('broadcast', { event: 'photos.changed' }, () => refreshPhotos())
  .on('broadcast', { event: 'locations.changed' }, () => refreshLocation())
  .on('broadcast', { event: 'space.changed' }, () => refreshSpace())
  .subscribe()

// When the session ends or the subscription owner unmounts:
await supabase.removeChannel(channel)
```

Fetch current data on initial load and after reconnecting. Refresh or clear the local space views after the user joins or leaves. Refresh signals represent committed changes and may be missed while disconnected. Uploading a file to Storage emits a photo refresh only when its metadata is confirmed in Postgres.

For the rollout of `008`, run the hosted migration dry run after final review and verify it lists only `008_private_realtime.sql`. Apply it from the same reviewed revision before merging.

To run the live isolation test, apply all migrations to a disposable local Supabase stack on `127.0.0.1:54321`. Set `ONS_REALTIME_TEST_KEY` to its publishable or anon key from `supabase status`, then run `npm test -- --project backend tests/realtime.live.test.mjs`. The test creates three local Auth users. [Supabase Realtime Broadcast](https://supabase.com/docs/guides/realtime/broadcast)

### Error codes and statuses

| `data.code` | HTTP | Meaning |
| --- | --- | --- |
| `invite_invalid` | 400 | The invite is unknown or already consumed. |
| `already_paired` | 409 | The caller already belongs to a space when creating or joining, or the space already has two members when rotating an invite. |
| `no_space` | 403 | The operation requires the caller to belong to a space. |
| `space_deleting` | 409 | The caller's space has a pending deletion and cannot issue a new invite or photo upload link. |
| `not_found` | 404 | A date, photo, or upload is missing or outside the caller's visible rows. |
| `quota_exceeded` | 409 | Counted Storage bytes, active unconfirmed holds, and a new 5 MiB hold would exceed the space's 50 MiB quota. |
| `validation_failed` | 400, 405, 413, 415 | Input is invalid, the removed binary upload route was called, an upload is too large, or the media type is unsupported. |
| `unauthorized` | 401 | The access token is missing or rejected. |
| `rate_limited` | 429 | The geocoding permit is busy. `Retry-After` gives the minimum wait in seconds. |
| `upstream_unavailable` | 502 | The external data provider is unavailable, timed out, or returned an invalid response. |
| `internal` | 500, 503 | An unexpected server failure occurred or a dependency is unavailable. |

A `PATCH /api/dates/not-a-uuid` request with `{"title":"Movie night"}` returns HTTP 400. The contract fields in the JSON response are:

```json
{
  "statusCode": 400,
  "data": { "code": "validation_failed" }
}
```

Map `data.code` to a translated message and keep the `401` sign-in handling. Failures generated by infrastructure, such as a hosting upload limit, can arrive without this envelope. Use a generic translated fallback in that case.

### Logging

Ons writes a JSON log entry for unexpected API failures, including unexpected Supabase errors. It contains the API error `code`, HTTP `statusCode`, matched `route` template, UTC `timestamp`, and an app-generated `requestId`. If the router has no template, `route` is `null`. The app uses the same ID for its log entries within one request. A failed geocoding permit release logs the status mapped from that failure even if the request itself succeeds.

These JSON entries exclude request headers, request bodies, concrete path parameters, query values, and raw error details from Supabase or other providers. Handled validation and provider errors still return their normal API error codes and HTTP statuses.

Vercel separately records the request path, HTTP method and status, timestamp, and its own request ID. Its request details can show URL parameters. The geocoding search text and the Auth callback code can therefore appear in Vercel access logs. [Vercel log details](https://vercel.com/docs/logs/runtime#log-details)

## Verification

The **Live space storage** workflow runs the Space deletion integration test on a fresh Supabase stack. It uploads files through real signed URLs, retries deletion after the fixture hold times elapse, and checks that the `gallery` bucket is empty and the former objects cannot be downloaded.

`npm test` runs Vitest, including PGlite tests for all migrations, geo unit tests, and HTTP contract tests with a simulated Supabase transport. `npm run build` creates the production Nitro build. Real Auth and Storage smoke test results are in [docs/SMOKE_TEST.md](docs/SMOKE_TEST.md).
