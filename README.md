# AwsConnect

Minimal monorepo starter with:
- `backend/`: Express API in TypeScript
- `frontend/`: React + TypeScript app powered by Vite

This app now includes an AWS Connect CCP integration flow for:
- user login through CCP,
- starting outbound voice calls,
- adding extra participants to create a conference bridge.

Design intent:
- CCP/Streams in frontend is the primary CTI control plane (start call, add participant, bridge actions).
- Backend acts as validation and business-rule gatekeeper before allowing selected CTI actions.
- Recording controls remain backend-controlled via AWS SDK APIs.

UI pages:
- `/cases` (default): list assigned cases, lookup by case ID, and open conference flow
- `/ccp`: embedded CCP authentication/session page
- `/calls/:caseId`: case-specific conference bridge page
- `/config`: runtime diagnostics for backend config and health

## Prerequisites
- Node.js 20+
- npm 10+

## Install
```powershell
npm install
```

## Configure environment
Create environment files per workspace:

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

Backend required:
- `CONNECT_CCP_URL`: your AWS Connect CCP URL (for example `https://<instance>.my.connect.aws/ccp-v2/`)
- `CONNECT_REGION`: AWS region for your Connect instance (for example `us-east-1`)
- `CONNECT_INSTANCE_ID`: Amazon Connect instance ID (used by recording control APIs)

Backend optional:
- `CONNECT_AVAILABLE_STATUS_NAME`: preferred routable status name for backend auto-ready endpoint (default `Available`)
- `CONNECT_OUTBOUND_CONTACT_FLOW_ID`: contact flow ID used by backend `StartOutboundVoiceContact` API
- `CONNECT_OUTBOUND_SOURCE_PHONE_NUMBER`: optional source number for outbound voice contact
- `CONNECT_OUTBOUND_QUEUE_ID`: optional queue ID for outbound voice contact
- `REALTIME_EVENTS_ENABLED`: enables backend SSE stream for opt-in realtime UI updates (default `false`)
- `REALTIME_EVENTS_PATH`: API-relative stream path appended under `/api` (default `/realtime/stream`)

Optional for admin case lookup override:
- `ADMIN_OVERRIDE_TOKEN`: token required when using admin override in Cases page

Frontend optional:
- `VITE_API_BASE_PATH`: base path used by frontend API requests (default `/api`)
- `VITE_DEV_PORT`: local Vite dev server port (default `5173`)
- `VITE_API_PROXY_TARGET`: backend target for Vite `/api` proxy (default `http://localhost:3001`)

## Run locally (frontend + backend)
```powershell
npm run dev
```

- Frontend: `http://localhost:5173`
- Backend health endpoint: `http://localhost:3001/api/health`
- Backend connect config endpoint: `http://localhost:3001/api/connect/config`
- Backend case list endpoint: `http://localhost:3001/api/cases?requesterId=<agentId>`
- Backend case detail endpoint: `http://localhost:3001/api/cases/<caseId>?requesterId=<agentId>`

If realtime SSE is enabled:
- Stream endpoint: `http://localhost:3001/api/realtime/stream` (or your configured `REALTIME_EVENTS_PATH`)

## AWS Connect prerequisites
- The app host (for local dev: `http://localhost:5173`) must be allowed in your Connect instance application integration settings.
- Agents must have permissions and routing profile setup for outbound voice calls.
- CCP authentication is performed by AWS Connect in the embedded CCP iframe/pop-up.

## How the case conference flow works
1. User opens `/cases`, enters requester ID, and selects a visible case.
2. Backend verifies assignment (or admin override) before returning case roster.
3. User signs in through `/ccp`.
4. User opens `/calls/:caseId`, starts bridge from roster anchor, then adds/removes participants.
5. Use on-demand recording controls (start/pause/resume/stop) during the active bridge.
6. Ending the bridge ends the active conference contact for everyone.

## Backend validation layer for CTI actions
- Calls page validates selected CTI actions using backend endpoint `POST /api/cases/:caseId/validate` before executing Streams interactions.
- Supported action validations:
   - `start-call`
   - `add-participant` (requires `participantId`)
- Backend enforces case assignment/admin override and case business-state constraints.

## Recording controls
- Recording buttons on `/calls/:caseId` call backend endpoint `POST /api/connect/recording`.
- Backend uses AWS SDK for JavaScript v3 (`@aws-sdk/client-connect`) to call `StartContactRecording`, `SuspendContactRecording`, `ResumeContactRecording`, and `StopContactRecording`.
- Backend requires `CONNECT_INSTANCE_ID` and `CONNECT_REGION`, and credentials from the default AWS provider chain (for example IAM role, environment variables, or shared profile).

## Agent readiness automation
- `CcpPage` now calls backend endpoint `POST /api/connect/agent/ready` after session detection.
- Backend resolves a routable status (by `CONNECT_AVAILABLE_STATUS_NAME`, fallback to first routable) and calls `PutUserStatus`.
- Optional endpoint `GET /api/connect/agent-statuses` lists instance statuses for diagnostics.

## Optional realtime SSE (POC-safe)
- Realtime push is **feature flagged** and does not affect current behavior unless enabled.
- Backend emits SSE events for:
   - `agent-status`
   - `agent-ready`
   - `recording-action`
- Calls page subscribes only when `/api/connect/config` returns `realtimeEventsEnabled=true`.
- This is intended as a low-risk bridge toward EventBridge/WebSocket architecture documented in `docs/eventbridge-realtime-notifications.md`.

### IAM permissions for backend role/user
Grant backend runtime identity access to these Amazon Connect actions on your instance resources:
- `connect:ListAgentStatuses`
- `connect:GetCurrentUserData`
- `connect:PutUserStatus`
- `connect:StartOutboundVoiceContact`
- `connect:StartContactRecording`
- `connect:SuspendContactRecording`
- `connect:ResumeContactRecording`
- `connect:StopContactRecording`

## If the embedded CCP is blank
- Open `/config` and confirm `CCP URL` and `Region` are populated.
- In `/ccp`, use **Retry Streams load** if Streams failed to load initially.
- Streams now load from local asset (`/connect-streams-min.js`) first, then fallback to CDN.
- Verify network access to `https://connect-cdn.amazonaws.com` only if local asset is unavailable.
- Verify `http://localhost:5173` is allow-listed in Amazon Connect application integration settings.

## Useful scripts
```powershell
npm run test
npm run build
npm run typecheck
```

## Project layout
```text
.
├─ backend/
│  └─ src/
│     ├─ app.ts
│     ├─ app.test.ts
│     └─ server.ts
├─ frontend/
│  └─ src/
│     ├─ App.tsx
│     ├─ App.test.tsx
│     ├─ connect-streams.d.ts
│     ├─ main.tsx
│     └─ setupTests.ts
├─ backend/.env.example
├─ frontend/.env.example
└─ .github/
   └─ copilot-instructions.md
```