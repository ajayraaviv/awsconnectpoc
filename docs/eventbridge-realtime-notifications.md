# EventBridge Notifications for Near Realtime Call State

This guide describes how to make the custom `Calls` UI feel as realtime as possible using Amazon Connect events via EventBridge.

## Goal

Push contact/participant state changes to the browser quickly (instead of polling every few seconds), so participant status in `Calls` updates almost immediately.

## Recommended Architecture

1. **Amazon Connect EventBridge integration** emits contact-related events.
2. **EventBridge rule** filters only the event types needed for this app.
3. **Lambda processor** maps raw events to UI-friendly payloads keyed by `contactId`, `participant`, and `phone`.
4. **Realtime delivery channel** sends payloads to frontend:
   - Preferred: **API Gateway WebSocket**
   - Alternative: **Server-Sent Events (SSE)** via backend
5. Frontend subscribes once and merges event updates into participant status state.

## Step-by-Step Implementation

## 1) Enable Connect event flow to EventBridge

- In Amazon Connect, enable event publishing/integration to EventBridge for your instance.
- Confirm events are visible in EventBridge with test traffic.

## 2) Create EventBridge rule

- Create a rule scoped to your Connect instance.
- Filter to relevant events only (contact lifecycle + participant connect/disconnect style events used by your flow).
- Set Lambda as target.

## 3) Build Lambda event transformer

Lambda responsibilities:

- Validate event source and instance.
- Extract the minimal payload your UI needs:
  - `instanceId`
  - `contactId` / `initialContactId`
  - participant identity (phone and/or mapped participant id)
  - event type (`participant-connected`, `participant-disconnected`, `dial-failed`, `bridge-ended`, etc.)
  - timestamp
- Normalize numbers the same way frontend matching does.
- Publish transformed events to your websocket/SSE broadcaster.

## 4) Add realtime channel to backend

Two practical options:

### Option A: API Gateway WebSocket (recommended at scale)

- Create WebSocket API (`$connect`, `$disconnect`, custom routes).
- Persist connection IDs (DynamoDB).
- Lambda posts transformed events to connection IDs.
- Frontend opens websocket and listens for events.

### Option B: Backend SSE endpoint (fastest to implement)

- Add endpoint such as `GET /api/events/stream`.
- Keep response open and push transformed event JSON lines.
- Frontend uses `EventSource` to subscribe.
- Suitable for lower concurrency internal tools.

## 5) Correlate events to UI participants

- Keep a participant index in frontend by:
  - participant ID
  - normalized phone number (including overrides)
- On each pushed event:
  - Resolve participant
  - Update `participantStatuses`
  - Preserve last error for failures
  - Transition state deterministically (`inviting` -> `in-call` -> `removed`, etc.)

## 6) Fallback strategy

- Keep existing lightweight reconciliation interval as a fallback.
- If realtime stream disconnects, auto-reconnect and temporarily use interval updates.

## 7) Security and reliability

- Authorize websocket/SSE subscriptions (JWT/session/cookie).
- Scope events by tenant/case/contact to avoid leaking data.
- Add DLQ for Lambda failures.
- Add CloudWatch alarms for rule target failures and websocket publish errors.

## 8) Observability

Log and trace these fields end-to-end:

- `contactId`
- event type
- participant key used for matching
- delivery channel result (pushed/skipped/failed)
- frontend ack/receive timestamp (if instrumented)

## Minimal Event Payload Contract (example)

```json
{
  "type": "participant-connected",
  "instanceId": "b651de70-4394-4916-940f-f261b6e8f4a2",
  "contactId": "abc-contact-id",
  "participant": {
    "id": "p2",
    "phone": "+15551230002"
  },
  "timestamp": "2026-11-21T18:30:00.000Z"
}
```

## Frontend Integration Notes (`OutboundCallsPage`)

- Add `useEffect` subscriber for websocket/SSE connection.
- On message:
  - Map to participant
  - Update `participantStatuses`
  - Set `statusMessage` only for significant transitions/errors
- Do **not** block dial controls on transport issues; keep manual retry actions available.

## Rollout Plan

1. Implement SSE first for speed.
2. Validate participant state transitions in dev with test dials.
3. Add metrics/logging.
4. Migrate to WebSocket API if concurrency/scale grows.

## When this is enough vs not enough

- **Enough:** Small internal workflow app, moderate concurrency, mostly call-state awareness.
- **Not enough:** Full contact-center-grade omnichannel analytics/agent workspace needs.
