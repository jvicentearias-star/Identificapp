import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const project = 'demo-identificapp';
const endpoint = new URL(process.env.FIRESTORE_EMULATOR_HOST
  ? `http://${process.env.FIRESTORE_EMULATOR_HOST}` : 'http://127.0.0.1:8080');
if (!['127.0.0.1', 'localhost'].includes(endpoint.hostname)) {
  throw new Error('Run these synthetic fixtures against a local Firestore emulator.');
}
const root = `projects/${project}/databases/(default)/documents`;
const suffix = randomBytes(5).toString('hex');
const bank = `bank-${suffix}`;
const other = `other-${suffix}`;
const holder = `holder-${suffix}`;
const selected = `/vaults/${holder}/documents/selected`;
const privateFile = `/vaults/${holder}/documents/other`;
const payload = Buffer.from('SYNTHETIC DOCUMENT FOR LOCAL TEST');
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const time = Math.floor(Date.now() / 1000);
const token = (uid) => `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
  iss: `https://securetoken.google.com/${project}`, aud: project, iat: time, exp: time + 3600,
  sub: uid, user_id: uid, email: `${uid}@example.test`, email_verified: true,
  firebase: { sign_in_provider: 'password', identities: {} },
})}.`;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newFolio = () => Array.from(randomBytes(12), (byte) => alphabet[byte & 31]).join('');
let checks = 0;

async function call(path, credential, body) {
  const response = await fetch(new URL(`/v1/${root}${path}`, endpoint), {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

function expect(result, status, description) {
  assert.equal(result.status, status, `${description}: ${JSON.stringify(result.body)}`);
  checks += 1;
  return result.body;
}

function write(path, pairs, serverField) {
  const fields = Object.fromEntries(Object.entries(pairs).map(([key, value]) => {
    if (value === null) return [key, { nullValue: null }];
    if (value instanceof Date) return [key, { timestampValue: value.toISOString() }];
    if (Buffer.isBuffer(value)) return [key, { bytesValue: value.toString('base64') }];
    if (typeof value === 'boolean') return [key, { booleanValue: value }];
    if (typeof value === 'number') return [key, { integerValue: String(value) }];
    return [key, { stringValue: value }];
  }));
  return {
    update: { name: `${root}${path}`, fields },
    ...(serverField ? { updateTransforms: [{ fieldPath: serverField, setToServerValue: 'REQUEST_TIME' }] } : {}),
  };
}

function setTime(path, name) {
  return { ...write(path, {}, name), updateMask: { fieldPaths: [name] }, currentDocument: { exists: true } };
}

const commit = (credential, ...writes) => call(':commit', credential, { writes });
const bankToken = token(bank);
const holderToken = token(holder);
const otherToken = token(other);
const parts = ['/parts/00', '/parts/01'];
const document = { name: 'ficticio.png', type: 'image/png', chunks: 2, size: payload.length };

expect(await commit('owner',
  write(`/verifiedInstitutions/${bank}`, { active: true, name: 'Banco de prueba' }),
  write(`/verifiedInstitutions/${other}`, { active: true, name: 'Otra institución' })
), 200, 'seed local banks');
expect(await commit(holderToken, ...[selected, privateFile].flatMap((path) => [
  write(path, document, 'createdAt'),
  write(path + parts[0], { bytes: payload.subarray(0, 9) }),
  write(path + parts[1], { bytes: payload.subarray(9) }),
])), 200, 'holder can upload two documents');

async function generate(scope) {
  const folio = newFolio();
  const path = `/verificationRequests/${folio}`;
  const fields = { institutionUid: bank, organization: 'Banco de prueba', scope, purpose: 'bankIdentity',
    approvedAt: null, revokedAt: null, openedAt: null };
  expect(await commit(bankToken, write(path, fields, 'requestedAt')), 200, `request ${scope}`);
  const approve = (documentId, grantPath = selected) => commit(holderToken,
    setTime(path, 'approvedAt'),
    write(`/verificationConsents/${folio}`, { holderUid: holder }),
    write(`/verificationDisclosures/${folio}`, { scope, holderUid: holder, documentId }, 'approvedAt'),
    write(`${grantPath}/grants/${bank}`, { folio })
  );
  return { folio, path, fields, approve };
}

const first = await generate('passport');
const firstDisclosure = `/verificationDisclosures/${first.folio}`;
expect(await call(selected, bankToken), 403, 'bank cannot read the file before consent');
expect(await call(firstDisclosure, bankToken), 403, 'bank cannot read disclosure before consent');
expect(await first.approve('other'), 403, 'approval and grant must identify the same file');
expect(await first.approve('selected'), 200, 'holder consents to the selected file');
expect(await call(selected, bankToken), 403, 'bank must record opening first');
expect(await commit(otherToken, setTime(first.path, 'openedAt')), 403, 'other bank cannot open');
expect(await commit(bankToken, setTime(first.path, 'openedAt')), 200, 'requesting bank opens the presentation');
expect(await call(firstDisclosure, bankToken), 200, 'requesting bank can read the linked disclosure');
expect(await call(selected, bankToken), 200, 'requesting bank can read the selected file');
const retrieved = [];
for (const part of parts) {
  const result = expect(await call(selected + part, bankToken), 200, 'bank can read the requested file part');
  retrieved.push(Buffer.from(result.fields.bytes.bytesValue, 'base64'));
}
assert.deepEqual(Buffer.concat(retrieved), payload);
expect(await call(privateFile, bankToken), 403, 'other file stays private');
expect(await call(selected, otherToken), 403, 'other bank cannot use the grant');
expect(await call(selected + parts[0], null), 403, 'anonymous visitor cannot see parts');
expect(await call(`/vaults/${holder}/documents`, bankToken), 403, 'bank cannot list the vault');
expect(await call(selected + '/parts', bankToken), 403, 'bank cannot enumerate the parts collection');

const next = await generate('nationalId');
expect(await next.approve('selected'), 403, 'active presentation cannot be replaced silently');
expect(await commit(holderToken, setTime(first.path, 'revokedAt')), 200, 'holder revokes passport access');
expect(await call(selected + parts[0], bankToken), 403, 'revocation immediately blocks file reads');
expect(await call(firstDisclosure, bankToken), 403, 'revocation also blocks the disclosure');
expect(await next.approve('selected'), 200, 'a new explicit approval works after revocation');
expect(await commit(bankToken, setTime(next.path, 'openedAt')), 200, 'national ID presentation can open');
expect(await call(selected, bankToken), 200, 'new scope is readable after explicit consent');

const old = new Date(Date.now() - 11 * 60 * 1000);
expect(await commit('owner', write(next.path, {
  ...next.fields, requestedAt: old, approvedAt: old, openedAt: old,
})), 200, 'simulate deadline in local emulator');
expect(await call(selected, bankToken), 403, 'expiry blocks previously approved file');
expect(await call(selected + parts[1], bankToken), 403, 'expiry blocks file parts too');
expect(await call(selected, holderToken), 200, 'the owner retains access');
console.log(`${checks} checks passed for scoped bank access with synthetic documents.`);
