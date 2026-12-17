# Sudoku Arena

Sudoku Arena is a Vietnamese-language web game for solo Sudoku practice and real-time multiplayer matches.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (workflow port 8080)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages; artifact builds need workflow-provided `PORT` and `BASE_PATH`
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/sudoku-arena` — React/Vite game UI, routes, and theme styles
- `artifacts/api-server/src/routes` — puzzle and multiplayer room API
- `artifacts/api-server/src/lib/sudoku.ts` — puzzle generation and validation
- `lib/api-spec/openapi.yaml` — API contract source of truth
- `lib/db/src/schema` — Drizzle/PostgreSQL schema source of truth
- `lib/api-spec/src` — generated API hooks and validation types

## Architecture decisions

- The server generates and validates puzzles; solution data stays server-side and is not included in player-facing match snapshots.
- PostgreSQL is the source of truth for rooms, player boards, progress, and server timing so matches can span browser sessions and server instances.
- Multiplayer clients poll shared room snapshots; the server validates completion and records finish times.
- Killer cages are built from orthogonally connected cells, with no repeated solution digit in a cage.

## Product

- Solo Classic and Killer Sudoku with six difficulty levels, timer, pause, hints, error tracking, and new puzzles.
- Private online rooms for 2–12 players with invite codes, host settings, shared countdown, live progress, rankings, and replay.
- Input supports keyboard and touch, notes, erase, undo, and Sudoku/Killer region highlighting.

## User preferences

- Keep the player-facing experience in Vietnamese with a modern dark gaming design that adapts to desktop and mobile.

## Gotchas

- `pnpm --filter @workspace/db run push` applies schema changes to the development database only.
- Keep multiplayer room state and authoritative times in PostgreSQL, not in process memory or client clocks.
- Apply production schema changes through Replit's Publish flow; do not add schema mutation to app startup or deploy commands.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
