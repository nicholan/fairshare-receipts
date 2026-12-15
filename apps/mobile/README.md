# Mobile app

Expo / React Native client for FairShare Receipts. The app implements ADR-0008
client authentication (Supabase anonymous sign-in, email magic links,
Google/GitHub OAuth, guest-to-account upgrade, local-session bootstrap and
refresh, and sign-out) plus the trip screens: list, create, detail, and
join-by-code using tRPC and TanStack Query. Hosts can display and rotate the
join code from the trip detail; the host or a member can rename a membership. Receipts are implemented end to end for manual
entry and scanned-photo prefill: the trip detail lists receipts and offers
Scan receipt or Add receipt. The scan route uses `expo-image-picker` and
`expo-image-manipulator` to prepare a JPEG (2,400-pixel max edge, compression
`0.85`), uploads it through the local-session-aware fetch wrapper, runs OCR, and
hands the scan id to the existing editor. The editor loads `scan.parse`, shows
review notes, prefill values, and still requires the reviewed form to pass the
shared draft contract before creation. OCR failures can be retried or entered
manually with the uploaded scan retained. The create/edit form validates
against the shared contract, and the review screen shows reconciliation,
records one or more payer shares (with a single-payer shortcut), confirms, and
toggles or moderates claims. Global bottom tabs are Quick receipt, Trips, and Account.
Each trip has Receipts / Balances / Members bottom tabs;
switching tabs replaces the current trip route, so the back gesture returns to
the trips list instead of walking tab history. The Balances tab
(`/trip/[tripId]/balances`) shows net positions, suggested transfers, the
unclaimed bucket from confirmed receipts, and the recorded-payment history.
The host or the payer can record a suggested transfer (amount prefilled and
editable up to the outstanding amount), and the host can soft-void a mistaken
payment; both update the outstanding plan immediately (ADR-0016). Offline members do not need the app: the host can add them, assign their
receipt items and payment, and leave them unclaimed; an optional personal
invite lets them claim the member later. Hosts manage members on a dedicated
Members page reached from the Receipts / Balances / Members tab bar; they can
add placeholder members, generate and share single-use six-character personal
invites (10-minute expiry), approve generic-code link requests, and rename
members. Join has two expanding cards: the six-character trip code (with a display name
and an optional offline-member selection for host approval) and the personal
invite code (no display name needed). Hosts also get a recovery-link card for
merging an old guest membership into a new member, a recovery invite for claimed
guest members, and a merge-placeholder action for someone who joined as a new
member without selecting it. A guest can create a one-time device-link code on
the Account tab and redeem it from `/auth/link-device` to use the same guest
account on another device concurrently. The Account tab lists active sessions
and can sign out one device or all other devices.

A signed-out visitor, with no guest or account session, stays on the
Account/front page: the native tab bar is hidden and the route guard redirects
any other app route there. The sign-in and auth callback/CAPTCHA routes remain
reachable so the visitor can start a session.

Confirmed receipts have a host/enabled-creator assignment panel for adding or
removing another member's item claim, including placeholders. The Quick receipt
tab splits a single receipt between local names, with per-item assignments,
tax/tip, per-person totals, and an unclaimed bucket. Saving is optional; a saved
split is stored as an account-scoped snapshot (ADR-0014) and appears in the
Account tab's Quick split history. The optional receipt name, merchant, and
purchase date are saved too. Opening a saved split shows the receipt header,
every item, who claimed each item, per-person totals, and unclaimed money. The
calculator itself still works entirely without saving. Generic-code
placeholder selection, host-approved linking, guest recovery, and placeholder
merging are implemented. Payments are recorded on the Balances screen through
`settlement.record`; only the host sees the void action, and the server enforces
both authorization and the outstanding-amount cap.

## Commands

Run from `apps/mobile` with Bun (install dependencies once from the repository
root with `bun install`):

```bash
bun run start          # Expo dev server
bun run android        # local Android development build (expo run:android)
bun run ios            # local iOS development build (expo run:ios)
bun run web            # Expo dev server targeting web
bun run build:android  # prebuild + arm64-v8a debug APK
bun run install:android # adb install the debug APK over USB
bun run start:web      # Expo web bound to the LAN
bun run start:mobile   # Expo dev-client server bound to the LAN
bun run typecheck
bun run test           # bun:test for auth helpers, tRPC fetch/error mapping, join-code input, receipt draft parsing, scan review prefill/upload helpers, settlement amount/eligibility helpers, retry policy, and cache defaults
```

`build:android` writes
`android/app/build/outputs/apk/debug/app-debug.apk`; `install:android` runs
`adb install -r` on that path, so `ANDROID_HOME` (or `ANDROID_SDK_ROOT`) must
point at the Android SDK, `platform-tools` must be on `PATH`, and USB debugging
enabled. `start:web`/`start:mobile` bind to the LAN;
the API must be started separately with `bun run start:lan` in `apps/api`.

`build:android` builds `arm64-v8a` only: the APK runs on arm64 phones and
Apple Silicon emulators, not on x86/x86_64 emulators or 32-bit devices. This
keeps the native build and the APK small, which matters on an 8 GB machine. The
generated `gradle.properties` still lists all four ABIs; to target a different
one, run this from `android/`:

```bash
./gradlew assembleDebug -PreactNativeArchitectures=x86_64
```

Expo CLI 58's `expo prebuild` deletes and regenerates `android/` unless
`--no-clean` is passed, so each `build:android` is a full native rebuild; use
`bun run android` for the incremental development loop. A failed Gradle
packaging step can leave an incomplete `app-debug.apk`, so rerun the build
rather than installing it.

Local `run:android`/`run:ios` builds require the platform toolchain. For Android
that is a JDK 17 and an Android SDK; the development client is installed, and
the generated native directories are gitignored. The first local build can take
several minutes. In `apps/mobile/.env`, use the Mac's current LAN IP for
`EXPO_PUBLIC_API_URL` (and `EXPO_PUBLIC_AUTH_WEB_URL` if native CAPTCHA is on).

`expo start` generates `expo-env.d.ts` (gitignored) on first run; `bun run
typecheck` needs it for the CSS module declarations.

The receipt scan flow adds the native `expo-image-picker` and
`expo-image-manipulator` modules and their photo/camera permission copy in
`app.json` (the unnecessary Android microphone permission is disabled). Rebuild
the native development client or Android APK after pulling this change; the
generated `android/` and `ios/` directories are not edited by hand.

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
