# Agent Session Handoff

## Goal

FairShare Receipts — Phase 1 domain logic and contracts are complete. Phase 2
(database, API, identity) is complete at the API layer. This session implemented
**ADR-0008 Phase 3 client authentication** in `apps/mobile`, then completed a
security and quality hardening pass over that work. Local checks and Expo
bundles pass, and the core auth flows have been smoke-tested on web and on a
physical Pixel 10a using a local Android development build. Remaining provider
and edge-case checks (native magic-link return after the email rate limit,
GitHub, CAPTCHA) are not blocking the next development step. Trip/balance
endpoints are intentionally **not** started: the principal-key mapping and
cross-trip claim/settlement validation come first.

**Client auth is implemented, reviewed, and verified for the core web and
Android-device paths. The next development step is the principal-keyed query
layer.**

## Status

- Completed this session:
  - **Client auth core.** Supabase JS 2.120.0 with PKCE, lazy anonymous sign-in,
    magic links (`signInWithOtp` for sign-in; `updateUser({ email })` for a guest
    upgrade), Google/GitHub OAuth (`signInWithOAuth` for sign-in;
    `linkIdentity` for a guest upgrade), callback handling, local-session
    bootstrap, one-shot 401 re-exchange, and logout.
  - **Callback security review.** Only the PKCE authorization `code` is
    accepted. Supabase `token_hash` callbacks are rejected instead of calling
    `verifyOtp`: a token hash is not PKCE-bound, so an attacker-owned account
    could be used to sign a victim in and merge the victim's guest memberships.
    This is the supported security posture until a cross-browser confirmation
    UX is designed.
  - **Local session authority.** Removed the Supabase `SIGNED_OUT` listener that
    cleared the local token. A Supabase refresh-token loss no longer deletes a
    valid native guest session or leaves a contradictory web cookie state; only
    explicit sign-out revokes the local session.
  - **Redirect hardening.** Added a pure redirect builder: web and Expo Go use
    absolute Expo URLs; development builds and standalone apps use a hostless
    `<scheme>://auth/callback` (and `<scheme>://auth/captcha`), avoiding the
    dev-server host that `Linking.createURL` can inject. CAPTCHA returns carry a
    per-attempt nonce, and the web page accepts only the exact app CAPTCHA route
    (`mobile:`/`exp:`/`exps:`).
  - **Cookie confirmation.** After a web cookie exchange, the client calls
    `GET /auth/session` before showing a signed-in state, so blocked secure
    cookies produce a readable HTTPS/cookie error instead of a phantom session
    that 401s on every domain request.
  - **Stale-result guard.** Added an auth generation guard so a slow bootstrap,
    callback, refresh, or sign-out cannot overwrite newer state or a newer
    token. Merge/email state is preserved for the same principal across
    refreshes. Session helpers now take the transport explicitly rather than
    inferring cookie use from token presence.
  - **Error contract.** Added `origin_not_allowed` to the shared API error
    contract; the client now distinguishes a blocked app origin from a deleted
    account.
  - **Tests and CI.** Added a mobile `bun:test` suite (22 cases) covering
    redirect construction, callback planning, CAPTCHA redirects, UTF-8
    chunking, and the authorized-fetch wrapper. Root `test` now includes mobile;
    CI runs it plus a web `expo export`. Mobile test files have their own
    typecheck project.
  - **Local Android development build.** Installed `expo-dev-client`, switched
    the Android/iOS scripts to `expo run:*`, set the `fairshare` app/package
    identifiers, and documented the local toolchain. No EAS configuration is
    used or committed.
  - **Device smoke test.** On a physical Pixel 10a: guest sign-in/logout,
    magic-link account creation/sign-in, Google sign-in to an existing account,
    and Google identity linking with a new account all work. An existing Google
    identity linking attempt now shows `identity_already_exists` instead of
    silently restoring the guest session.
  - **UI fixes.** Home content is constrained to the viewport instead of growing
    to the 800 dp max content width; the layout fits a phone. The auth callback
    no longer restores the guest session over provider errors.
  - **Docs.** Updated `README.md`, `apps/mobile/README.md`,
    `docs/architecture.md`, `docs/auth-setup.md`, and ADR-0008.
- In progress:
  - None in code. Remaining checks are native magic-link return after the
    Supabase email rate limit resets, GitHub, and CAPTCHA.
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
- **Only PKCE codes are accepted at `/auth/callback`.** Do not re-add automatic
  `verifyOtp({ token_hash })` verification. If cross-browser magic links are
  required, design an explicit confirmation flow that shows the target account
  and does not auto-merge a guest session.
- **Transport is explicit.** Web = `cookie` + credentialed requests; native =
  `bearer`. Do not infer transport from whether a token or cookie happens to
  exist.
- **Exchange stays JSON-only, 16 KiB max.** Any cookie-bearing mutation still
  needs an allowlisted Origin; these server rules were not changed.
- **Local session is authoritative.** Bootstrap checks `GET /auth/session`
  before Supabase, so a valid cookie/bearer restores the principal even without
  a Supabase session. A 401 triggers exactly one re-exchange. Supabase
  `SIGNED_OUT` must not revoke the local session.
- **Redirect URLs are deterministic.** Development/standalone native builds use
  `<scheme>://auth/callback` and `<scheme>://auth/captcha`; Expo Go uses its
  absolute `exp(s)://.../--/...` URL; web uses its absolute origin. Keep the
  Supabase allowlist in sync. Do not go back to a relative
  `Linking.createURL("auth/callback")` path.
- **Web cookie confirmation is required.** Keep the `GET /auth/session` check
  after cookie exchange; otherwise secure-cookie failures are invisible.
- **CAPTCHA returns are nonce-bound.** Web renders Turnstile inline; native
  opens the hosted `/auth/captcha` page. The page accepts only the exact app
  CAPTCHA route, and the native control verifies the per-attempt nonce.
- **Guest upgrade vs account sign-in.** Guest email uses `updateUser({ email })`
  and guest OAuth uses `linkIdentity()` so Supabase can preserve `sub` and the
  API upgrades in place. Signing in to an existing account uses the normal flow
  and the API merges memberships only where the account has none. Conflicts are
  surfaced; resolution UI is future work. Manual linking must be enabled in
  Supabase for the OAuth link path. An in-place link cannot reuse a provider
  identity that already belongs to another Supabase user; that path returns
  `identity_already_exists`, and the existing-account flow is the correct merge
  path.
- **Local Android builds, not EAS.** `expo-dev-client` is installed and the
  Android/iOS scripts run `expo run:*` against the local toolchain. Do not add
  EAS build configuration or a project ID unless the user explicitly asks for
  it.
- **SecureStore is chunked** because Supabase session JSON can exceed the
  platforms' historical ~2 KiB payload limit. Do not replace it with a single
  unframed value without checking that limit.
- **Web Supabase storage is `localStorage`**, which XSS can read. The local
  authorization session is HttpOnly and not readable by page JS. Do not add the
  local token to localStorage.
- **PKCE flow.** `detectSessionInUrl` is false on every platform; the explicit
  callback exchanges the code once. Native concurrent PKCE flows still assume
  one flow at a time; the SDK's `sb_flow_id` is not forwarded by the callback.
- **CAPTCHA tokens are one-shot and in memory.** `EXPO_PUBLIC_TURNSTILE_SITE_KEY`
  must be set when Supabase CAPTCHA is enabled, and native CAPTCHA requires a
  reachable `EXPO_PUBLIC_AUTH_WEB_URL`.
- **`expo lint` is not usable here.** Use root `bun run lint` (Biome).
- **Do not start trip/balance endpoints** until the balance layer maps
  `trip_members.id` to principal ids and cross-trip claim/settlement integrity is
  enforced and tested.
- `.agent/HANDOFF.md` is committed at the end of every session; keep it free of
  secrets and receipt data.

## Files

- `apps/mobile/src/auth/config.ts` — public env validation, readable failures.
- `apps/mobile/src/auth/redirect.ts` / `redirect-core.ts` — deterministic
  redirect URLs and the pure builder used by tests.
- `apps/mobile/src/auth/callback-params.ts` — PKCE-only callback planning;
  rejects `token_hash`.
- `apps/mobile/src/auth/captcha-redirect.ts` — exact native CAPTCHA return
  allowlist.
- `apps/mobile/src/auth/supabase.ts` — lazy Supabase client, PKCE, URL
  detection disabled, native crypto shim initialization.
- `apps/mobile/src/auth/storage.ts` / `storage.web.ts` — chunked SecureStore /
  guarded localStorage for Supabase state.
- `apps/mobile/src/auth/local-session.ts` / `.web.ts` — native local bearer
  token; web no-op (HttpOnly cookie is authoritative).
- `apps/mobile/src/auth/webcrypto.ts` / `.web.ts` — native S256 PKCE shim.
- `apps/mobile/src/auth/utf8.ts` — byte-length helpers and `splitUtf8`.
- `apps/mobile/src/auth/api.ts` — exchange, session, logout, 16 KiB guard,
  `fetchWithLocalSession` (401 refresh + Authorization stripping).
- `apps/mobile/src/auth/auth-context.tsx` — provider, bootstrap, epoch guard,
  guest/sign-in/upgrade flows, callback handling, cookie confirmation, logout.
- `apps/mobile/src/auth/errors.ts` — user-safe auth/API error mapping.
- `apps/mobile/src/auth/transport.ts` — explicit cookie/bearer selection.
- `apps/mobile/app.json` / `package.json` — `fairshare` name/Android package,
  `expo-dev-client`, and local `expo run:*` scripts.
- `apps/mobile/src/app/_layout.tsx` — ThemeProvider, AuthProvider, root Stack.
- `apps/mobile/src/app/(tabs)/` — tab layout, home, explore.
- `apps/mobile/src/app/auth/sign-in.tsx` — magic link, Google/GitHub, guest
  upgrade/existing-account modes, CAPTCHA.
- `apps/mobile/src/app/auth/callback.tsx` — PKCE callback route and local-session
  recovery after a consumed/reloaded link.
- `apps/mobile/src/app/auth/captcha.tsx` — web CAPTCHA handoff page.
- `apps/mobile/src/components/{auth-button,captcha-control,captcha-control.web,turnstile-widget,turnstile-widget.web}.tsx` — auth UI.
- `apps/mobile/src/auth/{api,utf8,redirect-core,callback-params,captcha-redirect}.test.ts`
  — mobile unit tests.
- `apps/mobile/tsconfig.test.json` — Bun-type test project used by typecheck.
- `apps/api/test/auth-api.test.ts` — exchange-only Supabase token regression;
  origin assertions use `origin_not_allowed`.
- `packages/shared/src/schemas/auth.ts` — `magicLinkEmailSchema`.
- `packages/shared/src/schemas/api.ts` — added `origin_not_allowed`.
- `docs/auth-setup.md` — redirect URLs, providers, CAPTCHA, Phase 0 record, and
  the token-hash warning.
- `README.md`, `apps/mobile/README.md`, `docs/architecture.md`,
  `docs/decisions/0008-supabase-auth-local-sessions.md` — updated.
- `.github/workflows/ci.yml` — mobile tests via root test and a web export.

## Git State

- Branch `main`; `origin/main` is at `7aa5270`, which includes the Phase 3
  implementation, review hardening, home/callback fixes, local Android build
  configuration, and the local build/start scripts. This handoff record is the
  only additional local commit until pushed.
- No EAS configuration is committed and no EAS build was used. The local
  Android build uses `expo-dev-client`, `bun run build:android`, and
  `bun run install:android`; generated native directories are gitignored.
- Local commands: `bun run start:api`, `bun run start:web`,
  `bun run start:mobile`, `bun run build:android`, `bun run install:android`.
  The new scripts wrap the manually verified prebuild/Gradle/adb flow; the
  scripts themselves were not separately run end-to-end after being added.
- No deployment, remote D1/R2 resource, or remote migration was performed.
  `.dsh/` remains ignored.

## Verification

- `bun run lint` — passed, 140 files checked (Biome).
- `bun run typecheck` — passed 4/4 workspaces. Mobile now typechecks app code and
  the test project separately.
- `bun run test` — passed: 90 `bun:test` cases in `packages/shared` (6 files),
  68 Vitest cases in `apps/api` (7 files), and 22 `bun:test` cases in
  `apps/mobile` (5 files); 180 total.
- `cd apps/mobile && bunx expo export --platform web --output-dir /tmp/...` —
  passed after the changes, including with `expo-dev-client` installed.
- Web smoke test: anonymous guest sign-in/logout and magic-link account
  creation/sign-in passed.
- Physical Pixel 10a, local development build: guest sign-in, magic-link
  account creation/sign-in, Google sign-in to an existing account, and Google
  identity linking with a new account passed. The home layout fits the phone.
  An already-linked Google identity now surfaces `identity_already_exists`
  instead of silently returning to the guest home.
- `BUN_INSTALL_CACHE_DIR=/tmp/bun-cache bun install --frozen-lockfile
  --ignore-scripts` — passed, no lock changes.
- `git diff --check` — passed.
- `bun audit` — 4 pre-existing vulnerabilities (1 high `ws`, 3 moderate
  `esbuild`/`minimatch`) in the existing tree; none introduced by the Supabase
  dependency in this diff. Not fixed in this pass.
- `bunx expo install --check` — reports pre-existing SDK patch drift
  (`expo` 58.0.26 vs ~58.1.1, several patch-level Expo packages, TypeScript 7
  vs Expo's expected ~6). No broad upgrade was made; the app works with the
  pinned versions.
- Not yet verified: native magic-link return after the Supabase email rate limit
  resets, GitHub sign-in, CAPTCHA, native session restore after a cold app
  restart (manual check), remote D1/R2, deployment.

## Open Issues / Assumptions

- **Remaining provider checks.** GitHub and CAPTCHA are not configured/tested.
  Native magic-link return still needs a retry after Supabase's 2-per-hour email
  limit resets. Google, redirect URLs, and manual linking are configured and
  working on web + Android.
- **Cross-browser magic links are intentionally unsupported.** PKCE codes are
  bound to the requesting client, and `token_hash` auto-verification is rejected
  to prevent login CSRF. A future explicit-confirmation flow is needed if
  cross-browser links become a requirement.
- **Guest upgrade requires manual linking for OAuth.** An existing provider
  identity cannot be linked to a guest; it returns `identity_already_exists` and
  the existing-account merge path should be used instead. The email
  `updateUser` path does not need manual linking.
- **Local development build only.** `expo-dev-client` is installed and the
  scripts use `expo run:*`; do not commit EAS configuration unless explicitly
  requested.
- **Concurrent native PKCE flows** are not flow-id pinned; one sign-in flow at a
  time is assumed. Web auth-js can use `sb_flow_id` from the URL; the native
  callback does not pass it.
- **Server-side exchange rotation is not serialized by the client epoch.** The
  generation guard prevents stale state/token application, but two concurrent
  exchanges for the same Supabase session can still race server-side rotation.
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
- **No mobile device/end-to-end runner.** Client auth has unit, typecheck, lint,
  and bundle coverage; native runtime and live provider behavior remain manual.
- **Remote deployment is not set up.** `database_id` is still a placeholder;
  Wrangler is not authenticated; no remote D1/R2 or migrations.

## Next Steps

1. Finish the small remaining auth checks: retry the native magic-link return
   after Supabase's email rate limit resets; configure/test GitHub and CAPTCHA
   only when needed. Confirm native session restore after a cold app restart.
   Do not add EAS configuration.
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
sessions are authoritative, only `/auth/exchange` accepts a Supabase JWT, only
PKCE `/auth/callback` codes are accepted, and domain requests must use the local
session only. Google login, the core web flows, and the local Android
development build have been verified; native magic-link retry, GitHub, and
CAPTCHA remain. Do not re-add `token_hash` auto-verification. The local Android
build uses `expo-dev-client` and `expo run:android`; EAS configuration is not
used. Do not start trip, balance, or join endpoints until the principal-key
mapping and cross-trip claim/settlement validation are implemented and tested.
`expo lint` is broken under TypeScript 7; use root Biome. Do not deploy or run
remote migrations without authorization.
