import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { signEvent, sendEvent, verifyEvent } from '@apilium/aingle-sdk/connect';
import { blake3 } from '@noble/hashes/blake3.js';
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

const account = {
  predicate: 'urn:aingle:relation:v1:paidBy',
  object: 'urn:aingle:entity:v1:lab:Account:' + 'a'.repeat(64),
};

test('typed relationships match the Python signature and preserve order', () => {
  const key = Uint8Array.from({ length: 32 }, (_, i) => i);
  const signed = signEvent({ ...event, relations: [account] }, key);
  assert.equal(
    signed.signature,
    '47692b0b6bfcd49f456af54be9b9567f44bb565522de4415ee6829a19da9e9b7e01ca1aa766caab2b7b4a75dd96408d10e438da979a456f9c22feba695afdb0d',
  );
  assert.equal(signed.subject, vector.subject);
  const relations = Array.from({ length: 4 }, (_, i) => ({
    ...account,
    predicate: account.predicate + i,
  }));
  const full = signEvent({ ...event, relations }, seed);
  assert.deepEqual(JSON.parse(full.raw).relations, relations);
  assert.ok(verifyEvent(full, Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url')));
});

test('shared relationships match the cross-language vector and require a strict scope', () => {
  const key = Uint8Array.from({ length: 32 }, (_, i) => i);
  const target = 'urn:aingle:shared:v1:' + 'b'.repeat(64) + ':Account:' + 'a'.repeat(64);
  const linked = (object) => ({ ...event, relations: [{ ...account, object }] });
  assert.equal(
    signEvent(linked(target), key).signature,
    'd5ef0c44efa3f6aa9ef240f3374e46094eb97116855778d1a89cd61d005a48b1745b6f2c403cfa4325b8ce5aa0fd4d69ff8cb6f35fc4e5501bdc59c7e0b9ac0c',
  );
  const signed = signEvent(linked(target), seed);
  assert.ok(verifyEvent(signed, Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url')));
  for (const bad of [
    target.replace('bb', 'b'),
    target.replace('bb', 'Bb'),
    target.replace('Account', '_Account'),
    target.slice(0, -1) + 'A',
    target + '\n',
    target.replace('shared', 'entity'),
    target.replace('shared:v1', 'shared:v2'),
  ])
    assert.throws(() => signEvent(linked(bad), key), TypeError);
});

test('reject ambiguous, malformed, oversized and cross-source relationships', () => {
  const { predicate, object } = account;
  for (const relations of [
    null,
    [],
    {},
    [null],
    [predicate],
    [{ predicate }],
    [{ object }],
    [{ ...account, field: 'private' }],
    [account, { ...account, object: object.replace('Account', 'Customer') }],
    Array.from({ length: 5 }, (_, i) => ({ ...account, predicate: predicate + i })),
    ...[
      null,
      1,
      'urn:aingle:decision:v1:agent',
      predicate + '\n',
      predicate + 'x'.repeat(48),
      'urn:aingle:relation:v1:_x',
    ].map((predicate) => [{ predicate, object }]),
    ...[
      null,
      1,
      object.replace('lab', 'other'),
      object.replace('Account', '_x'),
      object.slice(0, -1),
      object + '0',
      object.slice(0, -1) + 'A',
      object + '\n',
    ].map((object) => [{ predicate, object }]),
  ])
    assert.throws(() => signEvent({ ...event, relations }, seed), TypeError);
  const source = 'lab.site';
  assert.doesNotThrow(() =>
    signEvent(
      { ...event, source, relations: [{ predicate, object: object.replace('lab', source) }] },
      seed,
    ),
  );
  assert.throws(() =>
    signEvent(
      { ...event, source, relations: [{ predicate, object: object.replace('lab', 'labXsite') }] },
      seed,
    ),
  );
});

test('verification rejects duplicate raw relation keys even with a valid signature', () => {
  const valid = signEvent({ ...event, relations: [account], summary: 'A "key": value' }, seed);
  const pin = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  assert.ok(verifyEvent(valid, pin));
  for (const raw of [
    valid.raw.replace('"object":', '"\\u006fbject":"ignored","object":'),
    valid.raw.replace('"relations":', '"relations":[],"relations":'),
  ]) {
    const signature = sign(null, Buffer.from('aingle-connect-v1\n' + raw), privateKey).toString(
      'hex',
    );
    const digest = Buffer.from(blake3(Buffer.from(raw))).toString('hex');
    assert.equal(verifyEvent({ ...valid, raw, signature, digest }, pin), false);
  }
});
