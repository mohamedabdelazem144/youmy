# Youmy Functions

Node 20 · firebase-functions v2 · firebase-admin.
Full docs, security model, AI API and setup: see [`../README.md`](../README.md).

- `index.js` — `aiAdd` (POST, scope add/edit), `aiState` (GET, scope read),
  callables `createAiKey` / `revokeAiKey` / `listAiKeys`,
  admin callables `adminListUsers` / `adminSetUserDisabled`.
- `lib/keys.js` — `yk_<keyId>_<secret>` generation, sha256+salt hashing,
  timing-safe verification against `aiKeySecrets` (no client access).
- `lib/merge.js` — payload validation + transactional merge into
  `users/{uid}/state/main`; add = new ids only, edit = may update ids,
  nothing can delete or touch settings/PIN.
- `lib/rateLimit.js` — 60/min + 1000/day per key (env-tunable),
  in-memory + Firestore counter; failed-auth IP throttling.
- `lib/audit.js` — audit entries without secrets or content.

Config: copy `.env.example` to `.env` (gitignored). Deploy from
`firebase/` with `firebase deploy --only functions`.
Local check: `npm run check`.
