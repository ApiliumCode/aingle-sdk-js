// Launch an isolated, volatile Córtex. Never write into a supplied running endpoint.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AIngleClient, AIngleError } from '@apilium/aingle-sdk';

if (!process.argv[2]) throw Error('Run npm run test:cortex -- PATH_TO_AINGLE_CORTEX');
const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const { port } = probe.address();
await new Promise((resolve) => probe.close(resolve));
const cwd = await mkdtemp(join(tmpdir(), 'aingle-js-'));
const child = spawn(
  resolve(process.argv[2]),
  ['--memory', '--host', '127.0.0.1', '--port', String(port), '--db', join(cwd, 'graph.sled')],
  { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] },
);
const client = new AIngleClient({ baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 5000 });
try {
  await once(child, 'spawn');
  for (let i = 0; ; ++i) {
    assert.equal(child.exitCode, null, 'Córtex exited before startup');
    try {
      assert.equal((await client.health()).components.graph.status, 'healthy');
      break;
    } catch (error) {
      if (i >= 100 || error.status !== 0) throw error;
      await sleep(100);
    }
  }
  const stats = await client.stats();
  assert.equal(stats.graph.triple_count, 0);
  const subject = 'urn:agent:lab',
    predicate = 'urn:example:value';
  const values = [
    '42',
    42,
    'true',
    true,
    '{"node":"urn:b"}',
    { node: 'urn:b' },
    'null',
    'A&B + Москва',
    '<urn:b>',
    0.25,
  ];
  const result = await client.createTriples(
    values.map((object) => ({ subject, predicate, object })),
  );
  assert.equal(result.total, values.length);
  assert.equal(result.duplicates, 0);
  for (const [i, object] of values.entries()) {
    const page = await client.listTriples({ subject, predicate, object });
    assert.equal(page.total, 1, JSON.stringify(object));
    const [triple] = page.triples;
    assert.equal(triple.id, result.inserted[i].id);
    assert.deepEqual((await client.getTriple(triple.id)).object, triple.object);
    assert.equal((await client.query(triple)).matches[0]?.id, triple.id);
    assert.equal((await client.listTriples(triple)).triples[0]?.id, triple.id);
  }
  assert.equal((await client.subjects({ predicate: result.inserted[0].predicate })).total, 1);
  assert.equal((await client.predicates({ subject: result.inserted[0].subject })).total, 1);
  const triple = await client.createTriple('urn:a', 'urn:b', 'remove');
  await client.deleteTriple(triple.id);
  await assert.rejects(
    client.getTriple(triple.id),
    (e) => e instanceof AIngleError && e.status === 404,
  );
  const { id } = await client.remember(
    'note',
    { text: 'demo' },
    { tags: ['demo'], embedding: [0.5, 0.2] },
  );
  const memories = await client.recall({ tags: ['demo'], entryType: 'note', minImportance: 0.1 });
  assert.ok(memories.some((m) => m.id === id));
  assert.ok(Array.isArray(await client.search({ embedding: [0.5, 0.2], k: 2 })));
  assert.ok((await client.memoryStats()).stm_count >= 1);
  await client.forget(id);
  assert.equal((await client.memoryStats()).stm_count, 0);
  console.log('Córtex', stats.server.version, 'REST round trips passed');
} finally {
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  }
  await rm(cwd, { recursive: true, force: true });
}
