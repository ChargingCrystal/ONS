# Backlog

## Frontend

- **F2 Auth** (register, login, Google sign-in, logout, route protection): done (PR #7).
- **F1 Pairing** (create a space, join with an invite, display names, leave a space): done (PR #17).
- **F4 Dates** (list, add, mark done, delete, category filter; cards on all screen sizes): done (PR #18).
- **F4/F5 Dates table:** Lastenheft F4 asks for an interactive table. A desktop table view with sorting (`sort` and `order` exist in the API) comes later.
- **F7/F8 Dashboard** (countdown, dates created per month, category totals): done (PR #19).
- **F6 Location** (save and delete the own location, distance and midpoint, link to OpenStreetMap; no map): done (PR #20).
- **Landing page** (start page `/`, `/en`, `/nl` with register and sign-in; "frontend prompt F10", not requirement F10): done (PR #21).
- **F3 Photos** (add from file or camera, shared gallery, delete): done (PR #22). The upload UI also cancels abandoned
  uploads (PR #38). Captions, albums, and zoom remain open.
- **F1 Space deletion:** the API is live (PR #26, migration `009`). The UI covers confirmed deletion, the pending
  state, and HTTP `202` on the last member's departure (PRs #34 and #36).
- **Landing page, still open:** logo and illustrations from the designer (the page uses a text wordmark so far).
  SEO beyond title and description: `hreflang` and canonical links, sitemap, `robots.txt`, Open Graph with a preview
  image and structured data. Most of these need a fixed base URL.
- **F6 Map view, open requirement (Must):** Lastenheft F6 asks for a map view of both partners' locations, and the
  course brief asks for geo information. F6 is not fulfilled until the map exists. The map library (Leaflet or
  MapLibre) is still to be chosen.
- **F8 Statistics, still open:** use `datesByMonth` as the line chart series and calculate cumulative totals in the
  client. `categoriesByMonth` supplies the category history. B7 adds completed meeting days and the average gap
  between meetings.

## Backend

Review findings and follow-up work. Update each entry when its PR merges and record any hosted migration separately.

## P1: blocks real use

### B1: Signed photo uploads (F3)

- **Done** (PR #13). The API issues signed upload URLs and confirms objects after the browser uploads to the private
  `gallery` bucket. The client compresses and resizes images (PR #22).

### B2: Fixed date category keys (F4, F8, F9)

- **Done** (PR #5, migration `003`). The API validates category keys and the dashboard groups by them. The migration
  normalized legacy values.

### B3: Photo metadata and per-space quota (F3)

- **Done** (PR #13, migrations `005`–`006`). The gallery lists confirmed photo rows by upload time and enforces a
  50 MiB quota per space. Captions and capture dates remain open.
- **Done** (PR #35, migration `011`). The API cancels unconfirmed uploads and removes their files through Storage.
  The demo project has migration `011` and the frontend uses the endpoint (PR #38).
- **After the pitch:** add a cleanup job for never-confirmed files, including uploads that arrive after cancellation.
  There is currently no scheduled sweep. After the signed upload hold expires, remaining files count against quota
  at their stored size. Until a sweep exists, retry cancellation with the upload ID or remove the files through
  space deletion. Future cleanup must use the Storage API after the hold expires and preserve confirmed photos.
- **Contract merged:** [photo reactions](https://github.com/ChargingCrystal/ONS/pull/39). The API and database
  implementation remain open.

## P2: lifecycle and robustness

### B4: Space, membership, and account lifecycle

- **Done** (PR #10, migration `004`). Members can leave, rotate invites, remove their saved location, and update a
  display name through the API.
- **Done** (PR #26, migration `009`). Either member can delete the space, and the last member's departure also cleans
  up the gallery via the Storage API. The demo project has migration `009`.
- **Operator-managed deletion for the pitch:** see the [account deletion design](ACCOUNT_DELETION.md). Verify Storage
  ownership transfer on a real stack before implementing self-service.
- **Done** (PR #37, migration `012`). The API and database round coordinates to two decimal places. Migration `012`
  is on Demo and rounds any existing locations with finer precision.

### B5: Error handling

- **Done** (PR #2). The API returns stable error codes and validates UUIDs. The frontend maps the codes to translated
  messages, including `space_deleting` (PR #34).

### B6: Health check and keep-alive

- **Done** (PR #14, migration `007`). `/api/health` makes a database round trip. The daily keep-alive targets
  the public deployment. Check the workflow after long periods of repository inactivity.

## P3: completeness and quality

### B7: Dashboard data for F8

- **Done** (PRs #27 and #29, migration `010`). The demo API returns distinct completed meeting days grouped by UTC
  `meeting_at` and one average gap for the twelve-month window. Continue to use `datesByMonth` for the line chart.

### B8: Realtime (F10, specialization)

- **Done** (PR #15, migration `008`). Private broadcasts refresh dates, photos, locations, and space lifecycle.
  The hosted Realtime isolation check covered a partner, an outsider, and a former partner. Space deletion sends
  `space.changed` with reason `deleted`.
- **Open:** decide whether to isolate `realtime.send` failures from writes. Broadcast errors currently roll back the
  write that fired the trigger.

### B9: Test tooling and CI

- **Done** (PR #1). Vitest runs unit, component, and PGlite isolation tests. Geo calculations have unit tests.
  The live Storage workflow also exercises space deletion on a disposable Supabase stack (PR #26).
- **CI:** `Test and build` runs the full suite and the build for pull requests. [PR #41](https://github.com/ChargingCrystal/ONS/pull/41)
  adds push checks on `main`. Enable required CI and automatic deletion of merged branches after a green push run.
- **Playwright:** the smoke suite covers registration, pairing, a shared date, and photo upload. The
  `fix/playwright-supabase-port` branch addresses the database port collision in the manual `main` run.
- **Open:** update `Lastenheft_Ons.md` section 12 after team agreement.

### B10: Readability
- Add Prettier and an `.editorconfig`; reformat the dense one-liners (`package.json`, SQL, ternary chains) and add short comments.
- Fix the broken tables in `Lastenheft_Ons.md`.

### B11: External data for the map (F6)

- **In progress** on `feat/external-data`. Backend prompt P10 covers Nominatim place search and Open-Meteo current weather at each member's saved location.
