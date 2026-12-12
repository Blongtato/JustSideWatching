# Contributing to Nexus

Thanks for helping. This guide covers the local setup and our conventions.

## Setup

Follow [Running locally without Docker](README.md#running-locally-without-docker). Then:

```bash
pnpm lint          # ESLint (TypeScript + React hooks)
pnpm typecheck     # tsc across every workspace package
pnpm test:unit     # shared + web
pnpm test:api      # needs PostgreSQL (database nexus_test) and FFmpeg
pnpm test:e2e      # Playwright; starts the dev servers unless E2E_BASE_URL is set
```

## Conventions

- **TypeScript everywhere**, strict mode. Shared request schemas and DTOs live in `packages/shared`. Change the contract there first, and the compiler will point to every place in the API and web app that needs updating.
- **API changes:** add a route in `routes/`, a thin handler in `controllers/` (validate with a shared Zod schema) and the logic in `services/`. Add the operation to `src/openapi.ts` so Swagger stays complete. Always return `{ data, meta? }`, and throw `AppError` helpers for errors.
- **Privacy:** any endpoint that exposes another user's data must go through `services/privacy.ts`. Add a test in `test/social.test.ts`.
- **Database:** edit `packages/database/prisma/schema.prisma`, then run `pnpm db:migrate:dev --name <change>` to create a migration. Commit both. Never edit an applied migration.
- **Playback sources:** never add sources, trackers, indexes or scrapers for content you don't have the rights to distribute. Demo media must be generated or openly licensed, with the license recorded on the source.
- **UI:** use the design tokens in `apps/web/src/styles/index.css` and the primitives in `components/ui`. Every interactive element must be reachable by keyboard and have an accessible name.
- **Commits:** small and focused, written in the imperative mood (“Add episode autoplay countdown”). Reference issues where relevant.

## Pull requests

1. Branch from `main`.
2. Make sure `pnpm lint && pnpm typecheck && pnpm test:unit && pnpm test:api` pass.
3. Update the docs (README, ARCHITECTURE, PROGRESS) when behaviour changes.
4. Describe what changed, why, and how you tested it.
