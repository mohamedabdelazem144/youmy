'use strict';
/**
 * set-admin.js — grant (or remove) the Youmy admin claim. Run ONCE, locally.
 * تفعيل صلاحية الأدمن — بيشتغل مرة واحدة على جهازك أنت بس.
 *
 * Usage:
 *   cd firebase/admin && npm install
 *   node set-admin.js <path-to-service-account.json> <your-email>
 *   node set-admin.js <path-to-service-account.json> <email> --remove
 *
 * Get the service account file from Firebase console:
 *   Project settings -> Service accounts -> Generate new private key.
 *
 * ⚠️ SECURITY / تحذير أمان:
 *  - That JSON file is a MASTER KEY to the whole project (all users' data).
 *    Never commit it to Git, never send it to anyone, never put it in the
 *    app. It is gitignored (service-account*.json) as a safety net only.
 *    ملف مفتاح الخدمة ده مفتاح رئيسي للمشروع كله. ما ترفعوش على Git
 *    وما تبعتوش لحد وما تحطوش جوه التطبيق أبدًا.
 *  - Run this only on your own computer, then store the file somewhere
 *    safe (password manager / encrypted folder) or delete it — you can
 *    always generate a new one from the console.
 *  - After granting, the user must sign out/in (or refresh the ID token)
 *    before request.auth.token.admin appears in security rules.
 */
const fs = require('fs');
const path = require('path');

async function main() {
  const [saPath, email, flag] = process.argv.slice(2);
  if (!saPath || !email) {
    console.error('Usage: node set-admin.js <service-account.json> <email> [--remove]');
    process.exit(1);
  }
  const resolved = path.resolve(saPath);
  if (!fs.existsSync(resolved)) {
    console.error(`Service account file not found: ${resolved}`);
    process.exit(1);
  }
  let serviceAccount;
  try {
    serviceAccount = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch {
    console.error('Service account file is not valid JSON.');
    process.exit(1);
  }
  if (!serviceAccount.project_id || !serviceAccount.private_key) {
    console.error('That file does not look like a Firebase service account key.');
    process.exit(1);
  }

  // Required lazily so the usage message works before `npm install`.
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getAuth } = require('firebase-admin/auth');
  initializeApp({ credential: cert(serviceAccount) });
  const auth = getAuth();

  const user = await auth.getUserByEmail(email);
  const remove = flag === '--remove';
  const claims = { ...(user.customClaims || {}) };
  if (remove) delete claims.admin;
  else claims.admin = true;
  await auth.setCustomUserClaims(user.uid, claims);
  // Force token refresh on next request so the claim takes effect fast.
  await auth.revokeRefreshTokens(user.uid);

  console.log(
    `${remove ? 'Removed admin from' : 'Granted admin to'} ${email} ` +
    `(uid: ${user.uid}, project: ${serviceAccount.project_id}).`);
  console.log('Sign out and back in in the app so the new claim is picked up.');
}

main().catch((err) => {
  console.error('Failed:', err.message || err);
  process.exit(1);
});
