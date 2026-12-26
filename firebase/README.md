# Youmy Firebase Backend — باك إند «يومي» على Firebase

Realtime sync (WhatsApp-like), per-user accounts/data, AI access from
anywhere via personal AI keys, admin tools for Mohamed (sole admin).
Built to scale to thousands of users and to be sellable later
(standard Firebase, no lock-in hacks, no Supabase).

مزامنة فورية، حساب وبيانات منفصلة لكل مستخدم، وصول ذكاء اصطناعي من
أي مكان بمفاتيح شخصية، وأدوات أدمن لمحمد. جاهز لآلاف المستخدمين.

> **AI access no longer needs Blaze / Cloud Functions (v1.2.6).**
> وصول الذكاء الاصطناعي بقى من غير كارت ومن غير سيرفر (خطة Spark المجانية):
> التطبيق بيصنع المفتاح وبيحفظ `sha256(secret)` بس في
> `users/{uid}/aiKeys/{keyId}`، والـ AI بيكتب طلبات في
> `users/{uid}/aiInbox/{requestId}` عبر Firestore REST مع إثبات
> `proof = sha256hex(secretHash + ':' + requestId + ':' + kind + ':' + payloadJson)`
> وقواعد Firestore بتتحقق منه بنفسها (`hashing.sha256`)، والتطبيق بينفّذ
> الطلبات وبيرد على القراءة في `users/{uid}/aiOutbox/{id}`.
> التفعيل: انشر `firestore.rules` الجديدة من Firebase Console
> (Firestore ← Rules ← Publish) وبس — مفيش Blaze ومفيش كارت.
> مجلد `functions/` لسه موجود اختياري للمستقبل (لو المشروع كبر)،
> ومش مطلوب لتشغيل وصول الذكاء الاصطناعي دلوقتي. الأقسام اللي تحت
> اللي بتتكلم عن Cloud Functions/Blaze بقت اختيارية/تاريخية.
>
> Honest limits of the no-server path: `read` answers only while Youmy
> is open + signed in on some device; `add` requests queue in the inbox
> and apply on next app open. No server-side rate limiting (proof +
> scope + 60k payload cap + +-10min window are enforced in rules).

> Status: code + rules only. **No Firebase project has been created and
> no credentials exist yet** — placeholders only. Follow "Setup" once.
> الحالة: كود وقواعد فقط، لسه مفيش مشروع Firebase ولا أي مفاتيح.

## Layout / الملفات

```
firebase/
  firestore.rules        strict per-user rules + admin read + validation
  firestore.indexes.json auditLog (action, ts desc), aiKeys (revoked, createdAt desc)
  storage.rules          attachments: own folder only, 10MiB, type allowlist
  firebase.json          deploy config (+ emulator ports)
  .firebaserc            project id placeholder — replace after creating project
  functions/             Node 20, firebase-functions v2
    index.js             /ai/add, /ai/state, key callables, admin callables
    lib/keys.js          key gen/hash/verify (sha256 + salt, timing-safe)
    lib/merge.js         payload validation + merge into state doc
    lib/rateLimit.js     60/min + 1000/day per key (memory + Firestore)
    lib/audit.js         audit entries (never secrets/content)
    .env.example         copy to .env
  admin/set-admin.js     one-time local script: grant admin claim by email
```

## Data model / شكل البيانات

```
users/{uid}                        profile (display copies only)
users/{uid}/state/main             {data: "<whole DB JSON string>", updatedAt}
users/{uid}/aiKeys/{keyId}         {label, scopes, createdAt, lastUsedAt, revoked}  (no hash)
users/{uid}/auditLog/{id}          {action, keyId, count, ipHash, ts}
aiKeySecrets/{keyId}               {uid, hash, salt, scopes, revoked}  ← NO client access
aiRateLimits/{keyId}               counters                              ← NO client access
admin/**                           admin-writable config/announcements
adminAudit/{id}                    admin action log (functions write, admin reads)
Storage: users/{uid}/**            attachments (later)
```

The app keeps its vanilla-JS localStorage DB (`app/js/store.js`); sync
ships the whole DB as one JSON string in `state/main` and listens to it
in realtime. Last-write-wins by `updatedAt` (client compares).

## Security model / نموذج الأمان

- **Isolation:** a signed-in user reads/writes only `users/{their-uid}/**`.
  Writes are granted only where explicitly listed (`state/main`, profile);
  `aiKeys`/`auditLog` are client read-only; everything else denied.
- **Admin:** custom claim `admin:true`, set only by `admin/set-admin.js`
  with Mohamed's service account. Admin reads across users (support) and
  writes only `admin/**` from a client — never into user data.
- **State validation in rules:** keys exactly `{data, updatedAt}`,
  `data` string < 900,000 chars, `updatedAt` a number, at most +5 min in
  the future (clock skew). Profile keys allowlisted (no self-granted
  `admin`/`plan` fields).
- **AI keys:** format `yk_<keyId>_<secret>`, 256-bit secret shown once,
  only `sha256(salt:secret)` stored, in a collection no client (not even
  the owner or admin via SDK) can read. Verification is timing-safe and
  does a dummy compare for unknown ids. Scopes: `read` (GET state),
  `add` (new items only, existing ids skipped), `edit` (also update
  existing ids). No scope can delete, touch `settings`/PIN, or read
  another user. Max 10 active keys/user; revoke is instant.
- **Abuse controls:** per-key 60/min + 1000/day (in-memory + authoritative
  Firestore counter), failed-auth throttling per hashed IP, 256KB payload
  cap, 100 items/call, 32KB/item, collection allowlist, prototype-
  pollution keys stripped, CORS allowlist (default: no browser origin),
  `Cache-Control: no-store`, audit entry per call (action/keyId/count/
  hashed IP/ts — never secret or content).
- **App Check:** toggle via `functions/.env`. Enforce on callables after
  registering the apps; leave `/ai/*` unenforced or external AI clients
  (which cannot mint App Check tokens) are locked out.
- **Storage:** own folder only, ≤10MiB/file, image/PDF/text/audio
  allowlist (no HTML/SVG/executables), admin read-only.

## AI API / واجهة الذكاء الاصطناعي

Base URL after deploy:
`https://europe-west1-YOUR_FIREBASE_PROJECT_ID.cloudfunctions.net`
(function names: `aiAdd`, `aiState` — or map `/ai/add`, `/ai/state`
behind Firebase Hosting rewrites later.)

```bash
# Add items (scope add or edit). Collections: tasks, expenses, debts,
# subs, habits, sleep, exercise, occasions, shopping, notes, links,
# places, books, studySessions, pages. Item id optional (generated).
curl -X POST "$BASE/aiAdd" \
  -H "Authorization: Bearer yk_<keyId>_<secret>" \
  -H "Content-Type: application/json" \
  -d '{"tasks":[{"text":"مذاكرة","date":"2026-12-20"}],
       "expenses":[{"amount":50,"category":"أكل"}]}'
# -> {"ok":true,"added":2,"updated":0,"skipped":0,"updatedAt":...}
# Single-collection form also works: {"collection":"tasks","items":[...]}

# Read state (scope read). PIN hash/salt and cache are stripped.
curl "$BASE/aiState" -H "Authorization: Bearer yk_<keyId>_<secret>"
# -> {"ok":true,"updatedAt":...,"data":{ ...whole DB... }}
```

Errors: `401` bad/revoked key · `403` scope · `413` too large ·
`429` rate limit (see `Retry-After`) · `400` invalid payload.

Key management is callable-only from the signed-in app:
`createAiKey {label, scopes}` (plaintext returned once),
`revokeAiKey {keyId}`, `listAiKeys {}`.
Admin callables: `adminListUsers {pageToken?, maxResults?}`,
`adminSetUserDisabled {uid, disabled}` (disabling also revokes sessions;
you cannot disable yourself).

## Setup (once) / الإعداد مرة واحدة

1. Create a Firebase project (console.firebase.google.com). The free
   **Spark** plan is enough for sync + AI access (no card). Blaze is
   only needed if you later deploy the optional Cloud Functions.
2. Enable **Authentication** (Google + Email/Password), **Firestore**
   (production mode, region `europe-west` to match functions), **Storage**.
3. Put the project id in `.firebaserc` (replace `YOUR_FIREBASE_PROJECT_ID`).
4. `cd functions && npm install && cp .env.example .env` (set a random
   `AUDIT_IP_SALT`; leave App Check off until apps are registered).
5. From `firebase/`: `firebase deploy` (rules + indexes + functions + storage).
6. Sign up in the app with your own account, then grant yourself admin:
   download a service-account key (Project settings → Service accounts),
   keep it OUT of Git, and run
   `cd admin && npm install && node set-admin.js /path/to/service-account.json you@example.com`
   then sign out/in in the app. Store or delete the key file afterwards.
7. Register apps in **App Check** (Play Integrity / reCAPTCHA), then set
   `ENFORCE_APP_CHECK=true` in `functions/.env` and redeploy functions.

## Limits & honest caveats / الحدود

- **1 MiB Firestore document limit** is the hard ceiling for `state/main`;
  rules cap `data` at 900k chars, but Arabic is 2 bytes/char, so an
  Arabic-heavy DB can hit 1 MiB first. The client must warn/stop syncing
  before that; long-term fix is splitting collections into subdocuments.
- **Whole-DB last-write-wins:** two devices editing offline simultaneously
  can overwrite each other (newer `updatedAt` wins). AI merges run in a
  transaction, so AI-vs-device races don't lose AI items silently, but
  device-vs-device conflicts are the client's responsibility.
- **Rate-limit counter** costs one Firestore transaction per AI call —
  deliberate (authoritative across instances), bounded by the daily cap.
- **Admin read across users** is powerful: it exists for support. For a
  future sale/privacy policy, disclose it; consider narrowing later.
- Single-field indexes (`auditLog.ts`, `aiKeys.createdAt`) are automatic;
  `firestore.indexes.json` adds the composites for filtered queries.
- Not yet built here: app-side Firebase SDK integration, account deletion
  callable, attachment upload flow, Hosting rewrites for `/ai/*` paths.
