import assert from 'node:assert/strict';
import test from 'node:test';
import { AIngleClient, AIngleError, version } from '@apilium/aingle-sdk';
import { readFile } from 'node:fs/promises';

test('reports the package version', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  assert.equal(version, pkg.version);
});

test('URL filters preserve literal types and query accepts returned node names', async (t) => {
  const requests = [];
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = async (url, init) => {
    requests.push({ url: new URL(url), ...init });
    return new Response('{}');
  };
  const client = new AIngleClient({ baseUrl: 'http://localhost:9000///', token: 'test' });
  for (const object of [
    '42',
    42,
    true,
    'true',
    'null',
    '"hello"',
    '{"node":"urn:b"}',
    { node: 'urn:b' },
    'a+b & ñ',
  ]) {
    await client.listTriples({ object, offset: 0 });
    const req = requests.at(-1);
    assert.equal(req.url.pathname, '/api/v1/triples');
    assert.equal(req.headers.Authorization, 'Bearer test');
    assert.equal(req.url.searchParams.get('object'), JSON.stringify(object));
    assert.equal(req.url.searchParams.get('offset'), '0');
  }
  await client.query({ subject: '<urn:a>', predicate: '<urn:p>', object: { node: '<urn:b>' } });
  assert.deepEqual(JSON.parse(requests.at(-1).body), {
    subject: 'urn:a',
    predicate: 'urn:p',
    object: { node: 'urn:b' },
  });
  await client.remember('fact', {});
  assert.equal(JSON.parse(requests.at(-1).body).importance, undefined);
  await client.remember('fact', {}, { importance: 0 });
  assert.equal(JSON.parse(requests.at(-1).body).importance, 0);
});

test('HTTP, invalid JSON and body timeouts stay typed', async (t) => {
  const client = new AIngleClient({ timeoutMs: 200 });
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = async () => new Response('{"error":"missing"}', { status: 404 });
  await assert.rejects(
    client.health(),
    (e) => e instanceof AIngleError && e.status === 404 && e.message === 'missing',
  );
  globalThis.fetch = async () => new Response('malformed');
  await assert.rejects(client.health(), (e) => e instanceof AIngleError && e.status === 200);
  globalThis.fetch = async (_, { signal }) =>
    new Response(
      new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(signal.reason));
        },
      }),
    );
  await assert.rejects(
    client.health(),
    (e) => e instanceof AIngleError && e.status === 0 && /timed out/.test(e.message),
  );
});
