# Copilot Instructions for `AwsConnect`

## Current repository state
- Stack: TypeScript monorepo using npm workspaces.
- Apps:
  - `backend/`: Express API (`src/app.ts`, `src/server.ts`)
  - `frontend/`: React + Vite UI (`src/App.tsx`, `vite.config.ts`)
- Root scripts orchestrate both apps from `package.json`.

## How to work in this repo (current direction)
- Use Node.js as the primary runtime for tooling and backend tasks.
- Keep frontend and backend separated under `frontend/` and `backend/`.
- Prefer minimal, incremental scaffolding over large boilerplate drops.
- Create only files needed for the requested feature.
- Keep directory names explicit and stable once introduced (avoid later renames without request).

## Architecture guidance
- Frontend calls backend via relative `/api/*` paths; Vite proxy forwards to `http://localhost:3001` (see `frontend/vite.config.ts`).
- API routes live in `backend/src/app.ts`; `backend/src/server.ts` handles process startup only.
- Keep route logic testable by exporting app factories/utilities and testing them directly (see `backend/src/app.test.ts`).
- AWS Connect CCP logic lives in `frontend/src/pages/CcpPage.tsx`; conference actions live in `frontend/src/pages/OutboundCallsPage.tsx`.
- Case selection and roster loading is backend-driven (`GET /api/cases`, `GET /api/cases/:caseId`) and initiated from `frontend/src/pages/CasesPage.tsx`.

## Build, test, and debug workflows
- Install once at repo root: `npm install`.
- Start both apps: `npm run dev`.
- Validate before handoff:
  - `npm run test`
  - `npm run build`
  - `npm run typecheck`
- Run targeted checks first (`npm --workspace backend run test`, `npm --workspace frontend run test`) before full-suite runs.

## Project-specific conventions to establish early
- Keep dependency declarations local to each workspace (`backend/package.json`, `frontend/package.json`) and only orchestration scripts at root.
- Keep backend JSON responses stable for frontend consumption (example shape in `GET /api/health`).
- Keep AWS Connect credentials out of frontend code; use CCP login flow and backend-provided non-secret config values.
- Keep case authorization checks in backend routes (requester assignment and admin override) before returning case rosters.
- Place frontend test setup in `frontend/src/setupTests.ts` and avoid global test side effects.
- Keep environment configuration split by workspace: `backend/.env(.example)` and `frontend/.env(.example)`.

## Integration points
- AWS Connect Streams is loaded via `frontend/src/lib/connectStreams.ts` and used through global `window.connect` typed in `frontend/src/connect-streams.d.ts`.
- Runtime Connect settings are configured via `backend/.env` values (`CONNECT_CCP_URL`, `CONNECT_REGION`, `CONNECT_LOGIN_POPUP`, `CONNECT_SOFTPHONE`) surfaced by backend.
- Case admin override uses optional `ADMIN_OVERRIDE_TOKEN` (`/api/cases*` query validation).
- When adding AWS SDK, database, or third-party APIs, document in `README.md` and the relevant workspace env examples (`backend/.env.example`, `frontend/.env.example`):
  - required environment variables,
  - local development assumptions,
  - where credentials are sourced.

## Expectations for AI coding agents
- Before major scaffolding, summarize the proposed structure and get confirmation.
- When introducing new conventions, update this file in the same change.
- Prefer edits that preserve the current split: UI in `frontend/src/*`, API in `backend/src/*`.