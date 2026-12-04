# Agent Session Handoff

## Goal

FairShare Receipts — Phase 1 domain logic and contracts are complete. Phase 2
(database, API, identity) is complete at the API layer. This session implemented
**ADR-0008 Phase 3 client authentication** in `apps/mobile` and completed the
local Phase 0 checks that can run without dashboard credentials. The manual
Supabase/Cloudflare/Google configuration and a live device smoke test remain.
Trip/balance endpoints were intentionally **not** started: the principal-key
mapping and cross-trip claim/settlement validation come first.

**Client auth is implemented and locally verified. Next session starts with the
manual auth configuration/smoke test, then the principal-keyed query layer.**

## Status

- Completed this session:
  - **Client auth core.** Supabase JS 2.120.0 with PKCE, lazy anonymous sign-in,
    magic links (`signInWithOtp` for sign-in; `updateUser({ email })` for a guest
    upgrade), Google/GitHub OAuth (`signInWithOAuth` for sign-in;
    `linkIdentity` for a guest upgrade), callback handling, local-session
    bootstrap, one-shot 401 re-exchange, and logout. Email and OAuth callbacks
    support both PKCE `code` and `token_hash` email templates.
  - **Secret/token routing.** Only `exchangeSupabaseToken` accepts a Supabase
    access token. Domain requests use `authorizedFetch`, which deletes any
    caller-supplied `Authorization`/`Cookie` header and attaches only the local
    session. Web uses the API's HttpOnly cookie; native uses the local bearer.
  - **Exchange constraints preserved.** The client sends JSON with an explicit
    `transport`, refuses an exchange body over 16 KiB, uses credentialed cookie
    transport on web, and bearer transport on native. Native also sends the
    current local guest token on exchange for membership merge; that is never
    the Supabase JWT. The server Origin guard/CSRF rules are unchanged.
  - **Native storage.** Chunked SecureStore adapter for the Supabase session
    (UTF-8-safe chunks of at most 1800 bytes, generation metadata, per-key
    serialization). The local bearer token is a separate short SecureStore
    value.
  - **Native PKCE crypto.** `expo-crypto`-backed shim for
    `crypto.getRandomValues`, `crypto.subtle.digest("SHA-256")`, `TextEncoder`,
    and `btoa`. Without these, Supabase silently uses a `plain` challenge and a
    non-cryptographic verifier. Web uses the browser APIs directly.
  - **Web storage/cookies.** Supabase session in guarded `localStorage`; local
    session stays in the `__Host-fairshare_session` HttpOnly cookie. Domain
    requests use `credentials: "include"`.
  - **Route/UI structure.** Tabs moved under `(tabs)`; root Stack, sign-in,
    callback, and native CAPTCHA routes added. Home shows guest/account state,
    upgrade prompt, merge-conflict count, and guest sign-out warning.
  - **CAPTCHA.** Web renders Turnstile inline; native opens the web
    `/auth/captcha` page in the system browser, which redirects to
    `mobile://auth/captcha` with a one-time token. `expo-crypto` was added; no
    WebView dependency. Re-enabling CAPTCHA in Supabase is still a dashboard
    action.
  - **Google.** Client flow is implemented; the Google provider still needs
    Google Cloud + Supabase dashboard configuration.
  - **Tests.** Added a shared `magicLinkEmailSchema` test group and an API
    regression test proving a valid Supabase token is rejected as a local
    session on a domain route while the exchanged local token is accepted.
  - **Docs.** Added `docs/auth-setup.md`; updated README, mobile README,
    architecture, and ADR-0008.

- In progress:
  - None in code. Manual dashboard configuration and live smoke testing remain.
- Prior work still in place:
  - API auth: `/auth/exchange`, `/auth/session`, `/auth/logout`, JWKS
    verification, local hashed sessions, guest upgrade/merge, CORS, D1 rate
    limits, hourly cleanup. Security hardening from `ea50edc`/`ace3328`/`d6f0fbd`.
  - Twelve Drizzle tables; migrations `0000`–`0003` applied to local D1.
  - Currency EUR-only (ADR-0006); Phase 1 domain logic and contracts complete.

## Decisions and Constraints

- **Exchange is the only Supabase-token boundary.** Never send a Supabase JWT
  to a domain endpoint. The `authorizedFetch` wrapper is the intended domain
  entry point; it discards caller Authorization headers.
- **Transport is explicit.** Web = `cookie` + credentialed requests; native =
  `bearer`. Do not infer transport from whether a cookie happens to exist.
- **Exchange stays JSON-only, 16 KiB max.** Any cookie-bearing mutation still
  needs an allowlisted Origin; these server rules were not changed.
- **Local session is authoritative.** Bootstrap checks `GET /auth/session`
  before Supabase, so a valid cookie/bearer restores the principal even without
  a Supabase session. A 401 triggers exactly one re-exchange.
- **Guest upgrade vs account sign-in.** Guest email uses `updateUser({ email })`
  and guest OAuth uses `linkIdentity()` so Supabase can preserve `sub` and the
  API upgrades in place. Signing in to an existing account uses the normal flow
  and the API merges memberships only where the account has none. Conflicts are
  surfaced; resolution UI is future work. Manual linking must be enabled in
  Supabase for the in-place path.
- **SecureStore is chunked** because Supabase session JSON can exceed the
  platforms' historical ~2 KiB payload limit. Do not replace it with a single
  unframed value without checking that limit.
- **Web Supabase storage is `localStorage`**, which XSS can read. The local
  authorization session is HttpOnly and not readable by page JS. Do not add the
  local token to localStorage.
- **PKCE flow.** `detectSessionInUrl` is false on every platform; the explicit
  callback exchanges the code once. Concurrent PKCE flows are not pinned with
  `flowId`; the client assumes one callback at a time.
- **CAPTCHA tokens are one-shot and in memory.** Web Turnstile is inline;
  native uses the hosted web page/browser handoff. `EXPO_PUBLIC_TURNSTILE_SITE_KEY`
  must be set when Supabase CAPTCHA is enabled, and native CAPTCHA requires a
  reachable `EXPO_PUBLIC_AUTH_WEB_URL`.
- **No new native WebView.** Native CAPTCHA uses `expo-web-browser`; do not swap
  to an in-app WebView without reviewing hostname allowlisting and Expo build
  impact.
- **`expo lint` is not usable here.** Expo auto-generates ESLint config using
  `eslint-config-expo`/typescript-eslint, which does not support the repo's
  TypeScript 7. The auto-added config/deps were removed. Root `bun run lint`
  (Biome) is the mobile lint gate.
- **Do not start trip/balance endpoints** until the balance layer maps
  `trip_members.id` to principal ids and cross-trip claim/settlement integrity is
  enforced and tested.
- `.agent/HANDOFF.md` is committed at the end of every session; keep it free of
  secrets and receipt data.

## Files

- `apps/mobile/src/auth/config.ts` — public env validation, readable failures.
- `apps/mobile/src/auth/supabase.ts` — lazy Supabase client, PKCE, URL detection
  disabled, native crypto shim initialization.
- `apps/mobile/src/auth/storage.ts` / `storage.web.ts` — chunked SecureStore /
  guarded localStorage for Supabase state.
- `apps/mobile/src/auth/local-session.ts` / `.web.ts` — native local bearer
  token; web no-op (HttpOnly cookie is authoritative).
- `apps/mobile/src/auth/webcrypto.ts` / `.web.ts` — native S256 PKCE shim.
- `apps/mobile/src/auth/api.ts` — exchange, session, logout, 16 KiB guard,
  `fetchWithLocalSession` (401 refresh + Authorization stripping).
- `apps/mobile/src/auth/auth-context.tsx` — provider, bootstrap, refresh,
  guest/sign-in/upgrade flows, callback dedupe, logout.
- `apps/mobile/src/auth/errors.ts` — user-safe auth/API error mapping.
- `apps/mobile/src/auth/transport.ts` — explicit cookie/bearer selection.
- `apps/mobile/src/auth/utf8.ts` — byte-length helpers for SecureStore/exchange.
- `apps/mobile/src/app/_layout.tsx` — ThemeProvider, AuthProvider, root Stack.
- `apps/mobile/src/app/(tabs)/` — tab layout, home, explore.
- `apps/mobile/src/app/auth/sign-in.tsx` — magic link, Google/GitHub, guest
  upgrade/existing-account modes, CAPTCHA.
- `apps/mobile/src/app/auth/callback.tsx` — code/token_hash callback route.
- `apps/mobile/src/app/auth/captcha.tsx` — web CAPTCHA handoff page.
- `apps/mobile/src/components/{auth-button,captcha-control,captcha-control.web,turnstile-widget,turnstile-widget.web}.tsx` — auth UI.
- `apps/mobile/.env.example` — public API/Supabase/Turnstile/auth-web values.
- `apps/api/test/auth-api.test.ts` — exchange-only Supabase token regression.
- `packages/shared/src/schemas/auth.ts` — added `magicLinkEmailSchema`.
- `docs/auth-setup.md` — redirect URLs, providers, CAPTCHA, Google, Phase 0
  record and manual steps.
- `README.md`, `apps/mobile/README.md`, `docs/architecture.md`,
  `docs/decisions/0008-supabase-auth-local-sessions.md` — updated.

## Git State

- Branch `main`; `origin/main` is at `d6f0fbd`. Local commits ahead are
  `816bb65` (prior docs-only handoff), `af2814f` (`feat(mobile): add Supabase
  client authentication`), and the handoff record commit. Nothing was pushed.
- No deployment, remote D1/R2 resource, remote migration, or push was performed.
- `.dsh/` remains ignored.

## Verification

- `bun run lint` — passed, 130 files checked (Biome).
- `bun run typecheck` — passed 4/4 workspaces.
- `bun run test` — passed: 90 `bun:test` cases in `packages/shared` (6 files) and
  68 Vitest cases in `apps/api` (7 files), 158 total.
- `cd apps/mobile && bun run typecheck` — passed (included in the 4/4 above).
- `bunx expo install --check` — installs are allowed, but reports pre-existing
  SDK drift: `expo` 58.0.26 vs expected 58.1.1, `@expo/ui` 58.0.29 vs 58.1.0,
  several patch-level Expo packages, and TypeScript 7.0.2 vs Expo's expected
  ~6.0.3. No SDK/TypeScript upgrade was made.
- `bunx expo-doctor` — 2 checks failed: the version drift above and Bun
  duplicate-install warnings for Expo packages. Observed with the existing
  pinned Expo 58.0.26 and Bun isolated layout; not caused by the auth changes.
- `cd apps/mobile && bunx expo export --platform web --output-dir /tmp/fairshare-web-export2` — passed after the `expo-crypto` addition; Metro bundled
  `@fairshare/shared`, Supabase, and the web storage/CAPTCHA routes.
- `cd apps/mobile && bunx expo export --platform ios --output-dir /tmp/fairshare-ios-export2` — passed; native SecureStore/Supabase/crypto modules
  bundled.
- `cd apps/mobile && bunx expo export --platform android --output-dir /tmp/fairshare-android-export2` — passed after the `expo-crypto` addition.
- `cd apps/mobile && bunx expo lint` / `bun run lint` — **failed**: no ESLint
  config existed; Expo auto-installed ESLint + `eslint-config-expo`, then failed
  because typescript-eslint does not support TypeScript 7. The generated config
  and devDependencies were removed. Use root Biome instead.
- `bun audit` / Drizzle check / Worker dry-run were not re-run this session; the
  Drizzle schema/migrations were not touched.
- Not verified: real Supabase publishable-key flows against the dev project
  (anonymous, magic link, Google/GitHub, CAPTCHA), native browser return on a
  device, real SecureStore behavior, remote D1/R2, deployment.

## Open Issues / Assumptions

- **Manual Phase 0 configuration is pending.** Add the redirect URLs, re-enable
  CAPTCHA with a Turnstile secret, and configure Google in the Supabase
  dashboard; set the mobile site key/auth web URL. The exact steps and URL list
  are in `docs/auth-setup.md`. These need dashboard credentials and cannot be
  completed from the repository.
- **Live client flows are unverified.** No mobile device, publishable key, or
  dashboard access was available in this session.
- **Guest upgrade requires manual linking** and appropriate Secure Email Change
  settings. If disabled, the client reports it and the existing-account
  sign-in/merge path remains available.
- **Concurrent PKCE flows** are not flow-id pinned; one sign-in flow at a time is
  assumed. The callback route exchanges the most recent verifier.
- **Web Supabase session is in `localStorage`.** XSS can read the Supabase
  refresh token; the local HttpOnly session is separate. A stricter web storage
  model is future hardening.
- **A local guest session without a Supabase session cannot upgrade.** The user
  must sign out/start a new session; guest memberships then become unreachable,
  as ADR-0007 documents for lost storage.
- **Guest-merge conflict resolution is incomplete.** Conflicts are counted and
  surfaced, not resolved; claims/host status are not transferred.
- **`expo lint` tooling remains broken** under TypeScript 7; root Biome passes.
- **Expo SDK patch drift and Bun duplicate-package warnings** are pre-existing
  and visible in `expo-doctor`. Do not add broad upgrades without a dedicated
  SDK/Expo verification pass.
- **Trip/balance/query endpoints remain intentionally unstarted.** The principal
  mapping and cross-trip claim/settlement validation must land first.
- **No mobile/db dedicated test runners.** Client auth has typecheck/lint/bundle
  coverage only; API/shared tests remain the executable suites.
- **Remote deployment is not set up.** `database_id` is still a placeholder;
  Wrangler is not authenticated; no remote D1/R2 or migrations.

## Next Steps

1. Manual Phase 0: add Supabase redirect URLs, re-enable CAPTCHA (Turnstile
   site/secret + `EXPO_PUBLIC_TURNSTILE_SITE_KEY`), configure Google, set
   `EXPO_PUBLIC_AUTH_WEB_URL`; then smoke-test anonymous, magic-link,
   Google/GitHub, upgrade, refresh, logout, and native secure storage on a
   development build.
2. Build the Drizzle trip/receipt query layer with a principal-keyed balance
   mapping; test one principal with different member ids across two trips.
3. Enforce query-layer cross-trip integrity for claims and settlements (item and
   member share a trip; settlement members belong to `trip_id`) with tests.
4. Only after 2–3: add authorized trip/join endpoints, per-code/per-IP limits,
   soft-removed member reactivation, and the mobile join flow.
5. Add guest/account lifecycle cleanup, account deletion, and guest-merge
   conflict resolution UX.
6. Continue the receipt extraction pipeline and evaluation harness.
7. After explicit authorization: configure remote D1/R2, replace the placeholder
   `database_id`, apply migrations remotely, and set `RATE_LIMIT_PEPPER` as a
   Worker secret.

## New Session Startup Prompt

Read `AGENTS.md` (and `apps/mobile/AGENTS.md` when touching the app), then this
handoff. Inspect `git status`, `git log --oneline -8`, and verify the described
state against the repository. Load only the relevant `docs/architecture.md`
sections and ADRs; do not preload the whole `docs/` tree. Preserve all existing
changes. Use Bun 1.4.5 or newer and Node >= 22.13 (nvm default 26.14.0); a fresh
checkout needs `bun install` and one `expo start` to generate the gitignored
`apps/mobile/expo-env.d.ts`. Currency is EUR-only and explicit (ADR-0006).
Identity is ADR-0007/0008: Supabase verifies credentials, local D1 hashed
sessions are authoritative, only `/auth/exchange` accepts a Supabase JWT, and
domain requests must use the local session only. The API hardening pass is
complete and CI was green at `d6f0fbd`. ADR-0008 Phase 3 client auth is
implemented locally; manual redirect/CAPTCHA/Google configuration and a live
device smoke test remain (see `docs/auth-setup.md`). Do not start trip, balance,
or join endpoints until the principal-key mapping and cross-trip
claim/settlement validation are implemented and tested. `expo lint` is broken
under TypeScript 7; use root Biome. Do not deploy or run remote migrations
without authorization.
