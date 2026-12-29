import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { inspect } from 'node:util';
import { AIngleError } from '@apilium/aingle-sdk';
import { HistoryClient } from '@apilium/aingle-sdk/history';

test('history accepts only an explicit IPv4 loopback endpoint', () => {
  for (const endpoint of [
    'http://example.org:8080',
    'http://127.1:8080',
    'http://127.0.0.1.evil:8080',
    'http://127.0.0.1@evil:8080',
    'http://127.0.0.1:0',
    'http://127.0.0.1:65536',
    'http://127.0.0.1:8080?key=private',
    'http://127.0.0.1:8080#ignored',
    'http://user:pass@127.0.0.1:8080',
    'https://127.0.0.1:8080',
  ])
    assert.throws(() => new HistoryClient({ endpoint }), /loopback/);
});

const base = '1'.repeat(64),
  target = '2'.repeat(64),
  signer = '3'.repeat(64);
const secret = randomBytes(32).toString('hex'),
  keyId = 'desk.17';
const subject = 'urn:lab:東京';
const child = 'urn:aingle:event:v1:lab:approval';
const predicate = 'urn:aingle:decision:v1:dependsOn';
const edge = {
  subject: child,
  predicate,
  object: { node: subject },
  depth: 1,
  id: '4'.repeat(64),
  origin: target,
  actor: { account: 'operator', key: '5'.repeat(64) },
  verifiedProducer: 'lab',
};
const header = {
  native: true,
  signer,
  base,
  target,
  subject,
  missing: [subject],
  truncated: false,
};
const impact = {
  ...header,
  rows: [edge],
  decisions: [{ subject: child, depth: 1, kind: 'decision', path: [edge.id] }],
};
const memory = { ...header, rows: [], records: [] };

function mac(parts, body) {
  return createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(parts.join('\n') + '\n')
    .update(body)
    .digest('hex');
}

async function fixture(t) {
  const calls = [];
  let reply = { value: { base, signer } };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const {
      'x-aingle-time': stamp,
      'x-aingle-key': alias,
      'x-aingle-nonce': nonce,
      'x-aingle-mac': auth,
    } = req.headers;
    const expected = mac(['aingle-history-request-v1', signer, keyId, stamp, nonce, req.url], raw);
    calls.push({
      path: req.url,
      auth,
      expected,
      raw: raw.toString(),
      nonce,
      stamp,
      alias,
      headers: req.headers,
      method: req.method,
    });
    const bytes = Buffer.from(reply.raw ?? JSON.stringify(reply.value, null, 2));
    const signature = mac(['aingle-history-response-v1', auth], bytes);
    res.writeHead(reply.status ?? 200, {
      'Content-Type': 'application/json; charset=utf-8',
      ...(reply.unsigned ? {} : { 'X-AIngle-Mac': reply.mac ?? signature }),
      ...(reply.headers ?? {}),
    });
    if (reply.hang) return res.write(' ');
    res.end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const config = { endpoint: 'http://127.0.0.1:' + server.address().port, keyId, secret, signer };
  return {
    config,
    client: new HistoryClient(config),
    calls,
    reply: (response) => {
      reply = response;
    },
  };
}

test('authenticates exact bytes in both directions and binds every read', async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await f.client.head(), { base, signer });
  f.reply({ value: memory });
  assert.deepEqual(await f.client.memory(subject, { base, target }), memory);
  f.reply({ value: impact });
  assert.deepEqual(await f.client.impact(subject, { base, target, limit: 8, depth: 2 }), impact);
  assert.deepEqual(
    f.calls.map((x) => x.path),
    ['/v1/history/head', '/v1/history/memory', '/v1/history/impact'],
  );
  assert.deepEqual(
    f.calls.map((x) => JSON.parse(x.raw)),
    [{}, { subject, base, target }, { subject, base, target, limit: 8, depth: 2 }],
  );
  assert.equal(new Set(f.calls.map((x) => x.nonce)).size, 3);
  assert.equal(JSON.stringify(f.client), '{}');
  assert.ok(!inspect(f.client, { showHidden: true }).includes(secret));
  for (const call of f.calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.alias, keyId);
    assert.equal(call.expected, call.auth);
    assert.match(call.nonce, /^[a-f0-9]{32}$/);
    assert.ok(Math.abs(Number(call.stamp) - Date.now() / 1000) < 5);
    assert.equal(call.headers.cookie, undefined);
    assert.equal(call.headers['content-type'], 'application/json');
    assert.ok(!JSON.stringify(call).includes(secret));
  }
});

test('rejects invalid credentials and read arguments without opening a connection', async (t) => {
  const f = await fixture(t);
  for (const patch of [
    { signer: 'x' },
    { keyId: 'bad\nkey' },
    { secret: 'ab' },
    { timeoutMs: 0 },
    { timeoutMs: 30001 },
  ]) {
    assert.throws(() => new HistoryClient({ ...f.config, ...patch }), TypeError);
  }
  for (const patch of [
    { base: 'x' },
    { target: undefined },
    { limit: 129 },
    { limit: 0 },
    { limit: 1.2 },
    { depth: 9 },
    { depth: 0 },
    { depth: null },
  ]) {
    await assert.rejects(f.client.impact(subject, { base, target, ...patch }), TypeError);
  }
  await assert.rejects(f.client.memory('file:///etc', { base, target }), TypeError);
  await assert.rejects(f.client.memory('urn:' + 'a'.repeat(1021), { base, target }), TypeError);
  assert.equal(f.calls.length, 0);
});

test('rejects invalid MACs, mismatched revisions, private fields and broken paths', async (t) => {
  const f = await fixture(t);
  for (const response of [
    { mac: base, value: impact },
    { unsigned: true, value: impact },
    { raw: '{bad' },
    ...[
      { base: target },
      { signer: target },
      { target: base },
      { native: false },
      { subject: child },
      { truncated: 0 },
      { raw: secret },
      { rows: [{ ...edge, source: 'private' }] },
      { rows: [{ ...edge, verifiedProducer: 'different-source' }] },
      { rows: [{ ...edge, object: { node: child } }] },
      { rows: [{ ...edge, predicate: 'urn:unrelated' }] },
      { rows: [{ ...edge, id: base }] },
      { rows: [edge, edge] },
      { decisions: [{ ...impact.decisions[0], depth: 2 }] },
      { decisions: [{ ...impact.decisions[0], subject: 'urn:other' }] },
    ].map((patch) => ({ value: { ...impact, ...patch } })),
  ]) {
    f.reply(response);
    await assert.rejects(
      f.client.impact(subject, { base, target }),
      (e) => e instanceof AIngleError && !e.message.includes(secret),
    );
  }
  f.reply({ value: { base, signer: target } });
  await assert.rejects(f.client.head(), AIngleError);
});

test('agent records must have matching public metadata in the selected window', async (t) => {
  const f = await fixture(t);
  const agent = { ...edge, predicate: 'urn:aingle:decision:v1:agent' };
  const records = [{ subject: child, depth: 1, kind: 'memory' }];
  const value = { ...memory, rows: [agent], missing: [], records };
  f.reply({ value });
  assert.deepEqual(await f.client.memory(subject, { base, target }), value);
  for (const patch of [
    { rows: [{ ...agent, object: { node: 'urn:other' } }] },
    { rows: [{ ...agent, depth: 0 }] },
    { rows: [{ ...agent, predicate: 'urn:aingle:decision:v1:body00', object: 'opaque' }] },
    { rows: [{ ...agent, actor: { ...agent.actor, private: secret } }] },
    {
      rows: Array.from({ length: 65 }, (_, i) => ({
        ...agent,
        id: i.toString(16).padStart(64, '0'),
      })),
    },
    { records: [...records, { subject: 'urn:other', depth: 1, kind: 'memory' }] },
  ]) {
    f.reply({ value: { ...value, ...patch } });
    await assert.rejects(f.client.memory(subject, { base, target, limit: 1 }), AIngleError);
  }
});

test('no redirects or response text disclosure, bounded streams and body deadline', async (t) => {
  const f = await fixture(t);
  for (const status of [307, 401, 403, 409, 429]) {
    f.reply({ status, headers: { location: '/redirect' }, raw: secret, unsigned: true });
    await assert.rejects(
      f.client.head(),
      (e) => e.status === status && !e.message.includes(secret),
    );
  }
  assert.equal(f.calls.length, 5);
  f.reply({ raw: JSON.stringify({ base, signer }) + ' '.repeat(4 * 1024 * 1024) });
  await assert.rejects(f.client.head(), AIngleError);
  f.reply({ hang: true, raw: ' ' });
  await assert.rejects(
    new HistoryClient({ ...f.config, timeoutMs: 100 }).head(),
    (e) => e.status === 0 && /timed out/.test(e.message),
  );
});
