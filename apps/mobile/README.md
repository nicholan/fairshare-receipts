# Mobile app

Expo / React Native client for FairShare Receipts. It is currently the Expo Router starter app: there are no product screens, API client calls, or `@fairshare/shared` imports yet.

## Commands

Run from `apps/mobile` with Bun (install dependencies once from the repository root with `bun install`):

```bash
bun run start    # Expo dev server
bun run android  # Expo dev server targeting Android
bun run ios      # Expo dev server targeting iOS
bun run web      # Expo dev server targeting web
bun run lint     # expo lint
bun run typecheck
```

`expo start` generates `expo-env.d.ts` (gitignored) on first run; `bun run typecheck` needs it for the CSS module declarations.

## Structure

- `src/app/` — Expo Router routes; every file is a screen and `_layout.tsx` files define navigators.
- `src/components/`, `src/hooks/`, `src/constants/` — non-route code.

See [AGENTS.md](AGENTS.md) for Expo-specific rules and links to the versioned documentation.
