# ADR-0009 — tRPC domain transport through a pure contract package

- **Date:** 2026-12-05
- **Status:** Accepted

## Context

The project has committed to tRPC v11 as the transport for domain procedures. The
first domain surface is the trip shell: create a trip, list the caller's trips,
and open one. The mobile client needs the router's inferred input and output
types.

Importing `AppRouter` directly from `apps/api` would cross the application
boundary in `AGENTS.md` and would type-check the mobile app against Worker
source. `apps/api/src/types.ts` depends on the generated global
`CloudflareBindings`, and the Drizzle D1 database type reaches
`drizzle-orm/d1`. A basic Expo-style mobile typecheck fails on that graph unless
the Worker declaration closure is added to the mobile program, which would make
`D1Database`, `R2Bucket`, and the Worker entry point available to client code.

The existing authentication surface (`/auth/exchange`, `/auth/session`,
`/auth/logout`) is Hono REST and sets an HttpOnly `__Host-` cookie. It should
remain REST: it has transport-specific cookie, origin, body-limit, and
rate-limit behaviour that tRPC does not improve.

`httpBatchLink` batches operations into one HTTP response. The client's
local-session wrapper retries exactly one HTTP `401`. A mixed batch is not an
HTTP `401`, so the refresh path would be skipped, and replaying a batch could
re-execute successful mutations.

## Decision

- Add `packages/trpc` (`@fairshare/trpc`) as the pure tRPC contract package. It
  owns the tRPC initialisation, context ports, procedures, router, and error
  formatter. It depends on `@trpc/server` and `@fairshare/shared` only. It must
  not import `@fairshare/db`, `drizzle-orm`, Hono, Cloudflare globals, React,
  React Native, or application code.
- The package root export is type-only (`AppRouter` and service/context types).
  The runtime router is exported from the `./router` subpath and is consumed
  only by `apps/api`. The mobile app imports only the type from the package
  root.
- `apps/api` keeps Hono, auth, D1/Drizzle, resource authorization, and all
  service implementations. It mounts the router with tRPC's
  `fetchRequestHandler` at `/trpc`, after the existing database, auth, and
  cookie-origin middleware. It must not duplicate session resolution.
- The tRPC context is transport-neutral:
  `{ caller: AuthPrincipal | null; services: AppServices }`. `caller` is the
  shared `{ id, kind }` principal shape. The context must not expose `db`,
  `env`, `Session`, Hono types, or Worker bindings.
- `/auth` remains Hono REST. Domain procedures live at `/trpc`. The existing
  `{ error: { code, message, retryAfterSeconds? } }` envelope remains the REST
  contract. tRPC errors emit the same stable `ApiErrorCode` vocabulary in
  `error.data.apiError`; internal and validation messages are generic and
  stacks are removed. This is a deliberate two-envelope split, not two error
  vocabularies.
- Use `httpLink`, not `httpBatchLink`, for the first client integration. Keep
  the existing local-session wrapper as the only credential path. Add batching
  only with a tRPC-aware auth link that handles per-item `UNAUTHORIZED` and
  never replays mutations.
- Procedure inputs and outputs use shared Valibot schemas. Responses are
  JSON-native DTOs: integer cents, ISO timestamp strings, no `Date` objects and
  no database row shapes.
- `packages/shared` remains the home of request/response schemas and domain
  types. `packages/trpc` consumes them; it does not redefine them.

Dependency direction:

```text
apps/mobile  -> packages/shared, packages/trpc (type-only)
apps/api     -> packages/shared, packages/db, packages/trpc (runtime router)
packages/trpc -> packages/shared
packages/db  -> no application packages
```

## Consequences

- The mobile client gets end-to-end tRPC type inference without importing
  Worker or database source.
- A new workspace and a documented amendment to the package-boundary rules in
  `AGENTS.md` are required. Procedure definitions now live in a package; HTTP
  mounting, auth, persistence, and authorization data access stay in
  `apps/api`.
- The service ports are a real abstraction layer. They are justified by the
  type boundary and make procedures testable with fakes; they must not become a
  second business-logic layer.
- Domain clients must handle tRPC's error shape and map it to the existing
  `ApiClientError`/shared code path. `/auth` keeps the REST envelope.
- No database migration is required for the transport.
- Batching is deferred. If added, it needs its own auth-link design and tests.
- The package must have a lint or test guard against forbidden imports; a
  mobile typecheck alone can hide a database type import because of
  `skipLibCheck`.

## Alternatives Considered

- **Router in `apps/api` with a type-only client import.** Rejected: it is a
  direct cross-application import, violates `AGENTS.md`, and either fails on
  Worker globals or pollutes the mobile program with Cloudflare and Drizzle
  types. A pure router would make it technically workable but would still
  weaken the boundary.
- **Generated router `.d.ts`.** Rejected for this project size: it adds a build
  artifact, ordering requirements, and a real risk of silently degrading client
  inference to `any` when dependencies are unresolved.
- **Plain Hono endpoints with shared schemas and a hand-written client.**
  Preserves the boundary exactly and is the fallback if the contract package is
  not accepted, but gives up tRPC's client inference and would be replaced
  later.
- **Hand-written client over tRPC's wire format.** Rejected: it combines the
  maintenance cost with none of the inference benefit.

## Related

- ADR-0005 — provider-neutral extraction contract and shared Valibot schemas
- ADR-0007 — anonymous-first identity and membership authorization
- ADR-0008 — Supabase verification and local D1 sessions
- ADR-0010 — trip creation host derivation and deferred placeholders
