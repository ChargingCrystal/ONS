# Playwright smoke tests

The tests cover registration, pairing by invite, a shared date, and a signed photo upload. Playwright launches the built app and connects it to a disposable Supabase stack at `127.0.0.1:54321`.

From the repository root, install the app and E2E dependencies, start local Supabase, and build the app.

```sh
npm ci
npm ci --prefix tests/e2e
npm --prefix tests/e2e exec -- playwright install chromium
npx --yes supabase@3.5.0 start
npm run build
```

Set `ONS_E2E_SUPABASE_KEY` to the local publishable key from Supabase status, then run `npm --prefix tests/e2e test`. The suite creates users and data on the local stack. GitHub Actions starts a fresh stack for each run. [Playwright web server configuration](https://playwright.dev/docs/test-webserver)
