// Consume only npm's tarball. No access to this checkout's src, tsconfig or node_modules.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const cwd = await mkdtemp(join(tmpdir(), 'aingle-js-consumer-'));
const npm = process.env.npm_execpath;
const node = (args, folder = cwd) =>
  execFileSync(process.execPath, args, { cwd: folder, stdio: 'inherit', windowsHide: true });
const pkg = JSON.parse(await readFile('package.json'));
const vector = JSON.parse(await readFile('test/connect-vector.json'));
try {
  node([npm, 'pack', '--silent', '--pack-destination', cwd], process.cwd());
  const [tarball] = (await readdir(cwd)).filter((file) => file.endsWith('.tgz'));
  await writeFile(join(cwd, 'package.json'), '{"private":true,"type":"module"}');
  node([
    npm,
    'install',
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
    '--omit=dev',
    join(cwd, tarball),
  ]);
  const entry = join(cwd, 'consumer.ts');
  await writeFile(
    entry,
    `
    import { AIngleClient, version, type Triple } from '@apilium/aingle-sdk';
    import { signEvent, verifyEvent, type ConnectEvent, type SignedEvent } from '@apilium/aingle-sdk/connect';
    const client = new AIngleClient();
    const read = (id: string): Promise<Triple> => client.getTriple(id);
    const event: ConnectEvent = ${vector.raw};
    const seed = crypto.getRandomValues(new Uint8Array(32));
    const signed: SignedEvent = signEvent(event, seed);
    const linked = signEvent({ ...event, relations: [{
      predicate: 'urn:aingle:relation:v1:paidBy',
      object: 'urn:aingle:entity:v1:lab:Account:' + 'a'.repeat(64),
    }, {
      predicate: 'urn:aingle:relation:v1:billedTo',
      object: 'urn:aingle:shared:v1:' + 'b'.repeat(64) + ':Account:' + 'a'.repeat(64),
    }] }, seed);
    if (linked.digest === signed.digest || linked.subject !== signed.subject) throw Error('Relation mismatch');
    const publicKey = new Uint8Array([${[...Buffer.from(vector.publicKey, 'hex')]}]);
    if (version !== '${pkg.version}' || !verifyEvent(${JSON.stringify({ ...vector, publicKey: undefined })}, publicKey)
        || signed.digest !== '${vector.digest}' || typeof read !== 'function') throw Error('Package mismatch');
    export const ready = true;
  `,
  );
  const tsc = resolve('node_modules/typescript/bin/tsc');
  await writeFile(
    join(cwd, 'reader.ts'),
    `
    import { HistoryClient, type HistoryConfig, type MemoryResult, type ImpactResult } from '@apilium/aingle-sdk/history';
    export async function inspect(config: HistoryConfig, subject: string) {
      const history = new HistoryClient(config);
      const { base } = await history.head();
      const memory: MemoryResult = await history.memory(subject, { base, target: base });
      const impact: ImpactResult = await history.impact(subject, { base, target: base, depth: 2 });
      return [memory.records, impact.decisions];
    }
    if (typeof HistoryClient !== 'function') throw Error('Missing Node history entry point');
  `,
  );
  node([tsc, '--target', 'ES2022', '--strict', '--module', 'NodeNext', 'consumer.ts', 'reader.ts']);
  node(['reader.js']);
  node([
    tsc,
    '--target',
    'ES2022',
    '--strict',
    '--module',
    'ESNext',
    '--moduleResolution',
    'bundler',
    '--noEmit',
    'consumer.ts',
    'reader.ts',
  ]);
  // crypto.getRandomValues is global on the web and Node 20+. Supply it explicitly on 18.
  node([
    '--input-type=module',
    '-e',
    `globalThis.crypto ??= (await import('node:crypto')).webcrypto; await import('./consumer.js');`,
  ]);
  const bundle = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('http://127.0.0.1:8080/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
      if (path === '/bundle.js')
        return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
      if (path === '/api/v1/health') return route.fulfill({ json: { status: 'healthy' } });
      if (!/^\/(?:index|version|http|client\/index|types\/index)\.js$/.test(path))
        return route.abort();
      return route.fulfill({
        path: join(cwd, 'node_modules/@apilium/aingle-sdk/dist', path),
        contentType: 'text/javascript',
      });
    });
    await page.goto('http://127.0.0.1:8080/');
    assert.deepEqual(
      await page.evaluate(async () => {
        const { ready } = await import('/bundle.js');
        const { AIngleClient, version } = await import('/index.js');
        const client = new AIngleClient({ baseUrl: location.origin });
        return [ready, version, (await client.health()).status];
      }),
      [true, pkg.version, 'healthy'],
    );
  } finally {
    await browser.close();
  }
  console.log(
    'Clean install, Node ESM, NodeNext and bundler types, Chromium ESM and browser bundle passed.',
  );
} finally {
  await rm(cwd, { recursive: true, force: true });
}
