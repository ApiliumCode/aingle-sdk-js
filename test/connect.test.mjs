import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { signEvent, sendEvent, verifyEvent } from '@apilium/aingle-sdk/connect';
import { AIngleError } from '@apilium/aingle-sdk';

const vector = JSON.parse(await readFile(new URL('./connect-vector.json', import.meta.url)));
const event = JSON.parse(vector.raw);
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url');

test('Studio vector, detached signature and UTF-8 bytes agree', () => {
  const pin = Buffer.from(vector.publicKey, 'hex');
  assert.equal(verifyEvent(vector, pin), true);
  assert.equal(
    verifyEvent(vector, Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url')),
    false,
  );
  assert.equal(verifyEvent({ ...vector, raw: vector.raw + ' ' }, pin), false);
  assert.equal(verifyEvent({ ...vector, signature: '0'.repeat(128) }, pin), false);
  assert.equal(verifyEvent({ ...vector, digest: '0'.repeat(64) }, pin), false);
  const signed = signEvent(event, seed);
  assert.equal(signed.raw, vector.raw);
  assert.equal(signed.digest, vector.digest);
  assert.equal(signed.subject, vector.subject);
  assert.ok(
    verify(
      null,
      Buffer.from('aingle-connect-v1\n' + vector.raw),
      publicKey,
      Buffer.from(signed.signature, 'hex'),
    ),
  );
  assert.ok(Object.isFrozen(signed));
});

test('reject invalid, ambiguous and oversized events before signing', () => {
  for (const patch of [
    { id: 'a/b' },
    { source: 'untrusted:alias' },
    { secret: 'private' },
    { summary: '' },
    { summary: '\ud800' },
    { agent: 'not-an-iri' },
    { kind: 'new' },
    { occurredAt: '2026-02-31T12:00:00Z' },
    { occurredAt: '2026-01-01' },
    { dependsOn: [vector.subject] },
    { dependsOn: ['urn:d', 'urn:d'] },
    { kind: 'correction' },
    { supersedes: 'urn:other' },
    { dependsOn: Array.from({ length: 32 }, (_, i) => 'urn:' + i + 'a'.repeat(800)) },
  ])
    assert.throws(() => signEvent({ ...event, ...patch }, seed));
  assert.doesNotThrow(() =>
    signEvent({ ...event, kind: 'correction', supersedes: 'urn:other' }, seed),
  );
  assert.throws(() => signEvent(event, new Uint8Array(64)));
  assert.throws(() => signEvent(event, 'a'.repeat(64)));
});

test('loopback deliveries replay exactly, reject redirects and check receipt fields', async (t) => {
  const signed = signEvent(event, seed);
  const receipt = {
    subject: vector.subject,
    digest: vector.digest,
    action: 'f'.repeat(64),
    duplicate: false,
  };
  const deliveries = [];
  let status = 201,
    body = receipt;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    deliveries.push({ path: req.url, headers: req.headers, raw: Buffer.concat(chunks).toString() });
    res.writeHead(req.url === '/redirected' ? 500 : status, {
      'content-type': 'application/json',
      location: '/redirected',
    });
    res.end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1/events';
  for (const patch of [{ raw: signed.raw + ' ' }, { subject: 'urn:other' }, { signature: '' }]) {
    await assert.rejects(sendEvent(endpoint, { ...signed, ...patch }), /Invalid signed event/);
  }
  for (const unsafe of [
    'http://example.org/v1/events',
    'http://127.0.0.1.evil:8080/v1/events',
    'http://127.0.0.1@evil:8080/v1/events',
    endpoint + '?other=true',
    endpoint + '#ignored',
    endpoint + '/',
  ]) {
    await assert.rejects(sendEvent(unsafe, signed), /loopback/);
  }
  assert.deepEqual(await sendEvent(endpoint, signed), receipt);
  status = 200;
  body = { ...receipt, duplicate: true };
  assert.deepEqual(await sendEvent(endpoint, signed), body);
  assert.equal(deliveries.length, 2);
  for (const d of deliveries) {
    assert.equal(d.raw, vector.raw);
    assert.equal(d.path, '/v1/events');
    assert.equal(d.headers['x-aingle-signature'], signed.signature);
    assert.equal(+d.headers['content-length'], Buffer.byteLength(vector.raw));
    assert.equal(d.headers.authorization, undefined);
  }
  status = 307;
  await assert.rejects(sendEvent(endpoint, signed), AIngleError);
  assert.equal(deliveries.length, 3);
  status = 409;
  body = { error: 'collision' };
  await assert.rejects(
    sendEvent(endpoint, signed),
    (e) => e.status === 409 && e.message === 'collision',
  );
  status = 201;
  for (const patch of [
    { digest: 'b'.repeat(64) },
    { subject: 'urn:x' },
    { duplicate: true },
    { action: 'invalid' },
  ]) {
    body = { ...receipt, ...patch };
    await assert.rejects(sendEvent(endpoint, signed), /receipt/);
  }
});
