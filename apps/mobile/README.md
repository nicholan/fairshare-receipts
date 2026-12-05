# Mobile app

Expo / React Native client for FairShare Receipts. The app implements ADR-0008
client authentication (Supabase anonymous sign-in, email magic links,
Google/GitHub OAuth, guest-to-account upgrade, local-session bootstrap and
refresh, and sign-out) plus the trip screens: list, create, detail, and
join-by-code using tRPC and TanStack Query. Hosts can display and rotate the
join code from the trip detail. The API now supports receipt create/get/confirm,
payment shares, self-service claims, and claim moderation, but mobile receipt,
claim, and balance screens are not built yet.

## Commands

Run from `apps/mobile` with Bun (install dependencies once from the repository
root with `bun install`):

```bash
bun run start          # Expo dev server
bun run android        # local Android development build (expo run:android)
bun run ios            # local iOS development build (expo run:ios)
bun run web            # Expo dev server targeting web
bun run build:android  # prebuild + Gradle debug APK
bun run install:android # adb install the debug APK over USB
bun run start:web      # Expo web bound to the LAN
bun run start:mobile   # Expo dev-client server bound to the LAN
bun run typecheck
bun run test           # bun:test for auth helpers, tRPC fetch/error mapping, join-code input, retry policy, and cache defaults
```

`build:android` writes
`android/app/build/outputs/apk/debug/app-debug.apk`; `install:android` runs
`adb install -r` on that path, so the Android SDK/platform-tools must be on
`PATH` and USB debugging enabled. `start:web`/`start:mobile` bind to the LAN;
the API must be started separately with `bun run start:lan` in `apps/api`.

Local `run:android`/`run:ios` builds require the platform toolchain. For Android
that is a JDK 17 and an Android SDK; the development client is installed, and
the generated native directories are gitignored. The first local build can take
several minutes. In `apps/mobile/.env`, use the Mac's current LAN IP for
`EXPO_PUBLIC_API_URL` (and `EXPO_PUBLIC_AUTH_WEB_URL` if native CAPTCHA is on).

`expo start` generates `expo-env.d.ts` (gitignored) on first run; `bun run
typecheck` needs it for the CSS module declarations.

`bun run lint` (`expo lint`) is not configured in this workspace: Expo's
auto-generated ESLint config currently fails under the repository's TypeScript
7, so root `bun run lint` (Biome) is the lint gate for mobile files. See the
root README for the full checks.

## Environment

Copy `.env.example` to `.env` (git-ignored) and fill in the public values:

- `EXPO_PUBLIC_API_URL`
- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `EXPO_PUBLIC_TURNSTILE_SITE_KEY` when CAPTCHA is enabled
- `EXPO_PUBLIC_AUTH_WEB_URL` for native CAPTCHA (a reachable web origin)

The API must allow the web origin in `WEB_ORIGIN`. Redirect URLs, CAPTCHA,
Google, and the Phase 0 record live in
[`docs/auth-setup.md`](../../docs/auth-setup.md).

## Auth structure

- `src/auth/config.ts` — public env validation; fails with readable messages.
- `src/auth/supabase.ts` — lazy Supabase client, PKCE, URL detection disabled.
- `src/auth/storage.ts` / `.web.ts` — chunked SecureStore adapter (native) or
  guarded `localStorage` (web) for the Supabase session.
- `src/auth/webcrypto.ts` / `.web.ts` — native `expo-crypto` WebCrypto shim so
  Supabase uses an S256 PKCE challenge; no-op on web.
- `src/auth/local-session.ts` / `.web.ts` — native local bearer token; web
  relies on the API's HttpOnly `__Host-fairshare_session` cookie.
- `src/auth/api.ts` — exchange/session/logout and the authorized fetch wrapper.
  Only `exchangeSupabaseToken` accepts a Supabase token; domain requests carry
  the local session only.
- `src/auth/redirect.ts` / `redirect-core.ts` — deterministic callback and
  CAPTCHA redirects (web/Expo Go absolute URLs, hostless app-scheme URLs for
  development and standalone builds).
- `src/auth/callback-params.ts` — PKCE-only callback planning; `token_hash`
  links are rejected because they are not bound to this client.
- `src/auth/auth-context.tsx` — bootstrap, epoch-guarded refresh,
  guest/sign-in/upgrade flows, OAuth and callback handling, sign-out.
- `src/app/auth/` — sign-in, callback, and native CAPTCHA handoff routes.

The local D1 session is authoritative: a Supabase `SIGNED_OUT` does not clear
it, and the web client confirms the set cookie with `GET /auth/session` after an
exchange. CAPTCHA returns to the native app carry a per-attempt nonce.

Guest upgrades use `updateUser({ email })` or `linkIdentity()` so Supabase can
keep the same subject; signing in to an existing account uses the normal flow
and the API merges memberships where the account has none. Conflicts are shown
on the home screen; resolution UI is still future work.

## Structure

- `src/app/` — Expo Router routes; every file is a screen and `_layout.tsx`
  files define navigators. Tab routes live in the `(tabs)` group.
- `src/components/`, `src/hooks/`, `src/constants/` — non-route code.

See [AGENTS.md](AGENTS.md) for Expo-specific rules and links to the versioned
documentation.
