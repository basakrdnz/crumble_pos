// Gives a TestFlight build to every tester group of the app (kullanıcı
// 2026-12-18: "tüm test ekiplerine paylaş"). Runs in mobile-ios.yml after the
// upload, with the App Store Connect API key.
//
//   node scripts/testflight-share.mjs <build number>
//
// Waits until Apple has processed the build, adds it to every beta group and,
// when there is an external group, sends it to Beta App Review (Apple reviews
// a build before external testers get it; internal testers get it at once).
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 (the .p8 text), ASC_APP_ID.
import { createPrivateKey, sign } from 'node:crypto';

const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8, ASC_APP_ID } = process.env;
const buildNumber = process.argv[2];
if (!ASC_KEY_ID || !ASC_ISSUER_ID || !ASC_KEY_P8 || !ASC_APP_ID || !buildNumber) {
  console.error('usage: ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_P8 ASC_APP_ID node testflight-share.mjs <build number>');
  process.exit(2);
}

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'ES256', kid: ASC_KEY_ID, typ: 'JWT' });
  const body = b64({ iss: ASC_ISSUER_ID, iat: now, exp: now + 15 * 60, aud: 'appstoreconnect-v1' });
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: createPrivateKey(ASC_KEY_P8), dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${sig.toString('base64url')}`;
}

async function api(method, path, body) {
  const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problem = (r) => r.json?.errors?.map((e) => e.detail ?? e.title).join('; ') ?? `HTTP ${r.status}`;

// 1. The build, once processed (usually 5–15 minutes after the upload).
let build;
for (let i = 0; i < 60; i++) {
  const r = await api('GET', `/v1/builds?filter[app]=${ASC_APP_ID}&filter[version]=${encodeURIComponent(buildNumber)}&limit=1`);
  if (r.status !== 200) throw new Error(`builds: ${problem(r)}`);
  build = r.json.data[0];
  const state = build?.attributes?.processingState;
  console.log(`build ${buildNumber}: ${state ?? 'not there yet'}`);
  if (state === 'VALID') break;
  if (state === 'FAILED' || state === 'INVALID') throw new Error(`Apple could not process build ${buildNumber}: ${state}`);
  build = undefined;
  await sleep(30_000);
}
if (!build) throw new Error(`build ${buildNumber} was not processed in 30 minutes`);

// 2. Every tester group.
const groups = await api('GET', `/v1/apps/${ASC_APP_ID}/betaGroups?limit=200`);
if (groups.status !== 200) throw new Error(`betaGroups: ${problem(groups)}`);
let external = false;
for (const g of groups.json.data) {
  const { name, isInternalGroup, hasAccessToAllBuilds } = g.attributes;
  if (!isInternalGroup) external = true;
  if (isInternalGroup && hasAccessToAllBuilds) {
    console.log(`${name}: internal, gets every build`);
    continue;
  }
  const r = await api('POST', `/v1/betaGroups/${g.id}/relationships/builds`, { data: [{ type: 'builds', id: build.id }] });
  console.log(`${name}: ${r.status < 300 ? 'added' : problem(r)}`);
}

// 3. External testers only get it after Beta App Review.
if (external) {
  const r = await api('POST', '/v1/betaAppReviewSubmissions', {
    data: { type: 'betaAppReviewSubmissions', relationships: { build: { data: { type: 'builds', id: build.id } } } },
  });
  console.log(`Beta App Review: ${r.status < 300 ? 'sent' : problem(r)}`);
}
