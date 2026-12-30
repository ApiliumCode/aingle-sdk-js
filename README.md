<img src="https://raw.githubusercontent.com/ApiliumCode/aingle/main/assets/aingle.svg" width="56" height="56" alt="AIngle">

# AIngle Córtex SDK for JavaScript and TypeScript

Version 0.15.0 supports Córtex and Studio 0.15.0. The REST client uses native `fetch` in Node.js 18+ and modern browsers. The optional `/connect` export signs events for a local Studio producer. The Node-only `/history` export reads an authorized projection of Studio history. Each service has its own endpoint and credentials.

## Installation

Download the tarball and verify the checksum from [GitHub Releases](https://github.com/ApiliumCode/aingle-sdk-js/releases/tag/v0.15.0). To build the same package from source, run these commands in the SDK repository.

```sh
npm ci --ignore-scripts
npm pack
```

Install the resulting archive in your application.

```sh
npm install /path/to/apilium-aingle-sdk-0.15.0.tgz
```

Use ESM imports in an `.mjs` file or an application with `"type": "module"`. All exports include TypeScript declarations for NodeNext and bundlers. The REST entry point also loads as native browser ESM from the installed `dist/index.js` with its relative modules. The Connect entry point uses `@noble/curves` and `@noble/hashes`. Use a bundler for browser-side verification. Keep producer keys and delivery in a trusted process. Browser requests to Córtex require an allowed origin.


## Quick Start

Construct a client, remember a note, then recall it.

```typescript
import { AIngleClient } from '@apilium/aingle-sdk';

const client = new AIngleClient({
  baseUrl: 'http://127.0.0.1:19090',
});

// Remember a note.
const { id } = await client.remember('note', {
  text: 'The launch is scheduled for Friday.',
}, {
  tags: ['launch', 'planning'],
  importance: 0.8,
});

console.log(`Remembered entry: ${id}`);

// Recall it by text.
const results = await client.recall({
  text: 'When is the launch?',
  limit: 5,
});

for (const result of results) {
  console.log(result.relevance, result.data);
}
```

## Configuration

Pass a config object to the constructor. Every field is optional.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `baseUrl` | `string` | `http://127.0.0.1:19090` | Base URL of the AIngle Cortex server. |
| `token` | `string` | none | Bearer token sent as `Authorization: Bearer <token>`. |
| `timeoutMs` | `number` | none | Per-request timeout in milliseconds, enforced with `AbortController`. |

```typescript
const client = new AIngleClient({
  baseUrl: 'https://cortex.example.com',
  token: process.env.AINGLE_TOKEN,
  timeoutMs: 10_000,
});
```

## API Reference

### Health and stats

| Method | Description |
| --- | --- |
| `health()` | Server health and component status. |
| `stats()` | Graph and server statistics. |

### Memory

| Method | Description |
| --- | --- |
| `remember(entryType, data, options?)` | Store a memory entry, returns `{ id }`. |
| `recall(options?)` | Recall entries by text, tags, type, or importance. |
| `search(options)` | Vector search over an embedding, returns ranked results. |
| `memoryStats()` | Short-term and long-term memory counters. |
| `forget(id)` | Delete a memory entry by id. |

### Triples (semantic graph)

| Method | Description |
| --- | --- |
| `createTriple(subject, predicate, object)` | Insert a single triple. |
| `createTriples(triples)` | Batch insert triples. |
| `listTriples(options?)` | List triples filtered by subject, predicate, or object. |
| `getTriple(id)` | Fetch one triple by id. |
| `deleteTriple(id)` | Delete a triple by id. |

### Query

| Method | Description |
| --- | --- |
| `query(options?)` | Match triples against a subject, predicate, object pattern. |
| `subjects(options?)` | List distinct subjects, optionally filtered by predicate. |
| `predicates(options?)` | List distinct predicates, optionally filtered by subject. |

### The triple object value

A triple's `object` is an untagged union. Serialize it as the raw JSON value.

```typescript
await client.createTriple('agent:1', 'name', 'Ada');        // string
await client.createTriple('agent:1', 'trust_score', 0.92);  // number
await client.createTriple('agent:1', 'is_verified', true);  // boolean
await client.createTriple('agent:1', 'knows', {             // node reference (IRI)
  node: 'http://example.org/agent/2',
});
```

### Error handling

Any non-2xx response, timeout, or transport failure throws a typed `AIngleError` with a `status` (the HTTP status, or `0` for timeouts and network errors) and a `message`.

```typescript
import { AIngleClient, AIngleError } from '@apilium/aingle-sdk';

try {
  await client.getTriple('does-not-exist');
} catch (err) {
  if (err instanceof AIngleError) {
    console.error(err.status, err.message);
  }
}
```

## Exact RDF filters

`listTriples` JSON-encodes the object parameter. The literal `'42'`, the number `42`, the literal `'{"node":"urn:b"}'` and the reference `{ node: 'urn:b' }` are four distinct values. You can pass the bracketed terms returned by Córtex to the read methods. Use bare names on writes. Omit `importance` to use the server default or pass `0` explicitly.

## Deliver signed events to Studio

Enable the optional webhook in Studio 0.15 using its `docs/connect.md` guide and register the producer's public Ed25519 key under its source name. Supply the matching 32-byte private seed from your own secure key store. This Node example accepts an event and a port supplied by the caller.

```js
import { signEvent, sendEvent, verifyEvent } from '@apilium/aingle-sdk/connect';

export async function deliver(event, seed, trustedPublicKey, port) {
  const signed = signEvent(event, seed);
  if (!verifyEvent(signed, trustedPublicKey)) throw Error('Unexpected producer key');
  const endpoint = `http://127.0.0.1:${port}/v1/events`;
  const receipt = await sendEvent(endpoint, signed);
  return { signed, receipt };
}
```

The event requires `source`, `id`, `kind`, `agent`, `occurredAt` (RFC 3339) and `summary`. The kind is `fact`, `memory`, `decision`, `action`, `outcome` or `correction`. List up to 32 distinct evidence URIs in `dependsOn`. Only a correction requires and permits `supersedes`. Give the correction a new ID. Keep secrets and personal data out of events. Studio retains the exact signed bytes.

Optionally include one to four signed links in `relations`. Each object has
exactly two fields. Use a distinct `predicate` for each link. A local
`object` must match the event source, as in this example for `lab`.

```json
[{"predicate":"urn:aingle:relation:v1:paidBy","object":"urn:aingle:entity:v1:lab:Account:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]
```

The role and entity type must match `[A-Za-z][A-Za-z0-9_]{0,47}`. Supply an
opaque 64-character lowercase hexadecimal identifier. The SDK signs the
provided value verbatim. Keep raw business identifiers outside the event.

A Studio observer with an approved cross-source mapping can also emit
`urn:aingle:shared:v1:<scope>:<Entity>:<digest>`. The scope and digest each
contain 64 lowercase hexadecimal characters. The SDK checks the format and
signs the link as supplied. Studio controls approval. Keep the correlation
secret out of the event.

`signEvent` serializes once, signs `aingle-connect-v1` followed by a newline and the UTF-8 body, and returns a frozen envelope with `raw`, `signature`, `digest` and `subject`. The body limit is 16 KiB. Persist that envelope before delivery if you need recovery. On a timeout or temporary transport failure, retry `sendEvent(endpoint, signed)` with the same envelope and backoff. The optional third argument sets the deadline in milliseconds (default 30,000). Redirects are rejected. Only an explicit `http://127.0.0.1:PORT/v1/events` endpoint is accepted.

The SDK checks the subject and BLAKE3-256 digest, action hash format and duplicate flag against the HTTP status. A first delivery returns 201 and a replay returns 200 with the original action. HTTP 409 with `collision` means the ID already belongs to different bytes. `verifyEvent` checks the producer signature against an independently trusted 32-byte public key. Verify inclusion in a signed workspace revision separately in Studio.

## Read historical memory and decision impact in Node.js

Enable the local history service in Studio and obtain a private `.aingle-reader` file from the project operator. The following example needs both the `memory` and `impact` grants. Keep the file outside the repository and browser bundle. Pass its path as the first argument to your Node program. The optional second argument is a historical revision hash, such as a prior Connect receipt's `action`.

```js
import { readFile } from 'node:fs/promises';
import { HistoryClient } from '@apilium/aingle-sdk/history';

const config = JSON.parse(await readFile(process.argv[2], 'utf8'));
const history = new HistoryClient(config);
const { base } = await history.head();
const target = process.argv[3] ?? base;
const memory = await history.memory('urn:agent:lab', { base, target, limit: 32 });
const impact = await history.impact('urn:evidence:abc', { base, target, depth: 4 });
console.log(memory.records.length, impact.decisions.length);
if (impact.truncated || impact.missing.length) console.warn('Partial dependency graph');
```

The reader file contains `endpoint` (exactly `http://127.0.0.1:PORT`), the pinned project public key `signer`, a `keyId` and a private 32-byte `secret` in lowercase hex. The client authenticates the exact request and response bytes with HMAC-SHA256. It connects directly without cookies, proxies or redirects. The secret stays local. Keep clocks synchronized within 30 seconds. Set `timeoutMs` to shorten the 30-second deadline. Requests are limited to 8 KiB and responses to 4 MiB.

Both reads require `base` (the current head) and `target` (the revision to inspect). Both accept a `limit` of 1–128 records, default 32. Impact accepts `depth` of 1–8 hops, default 4. Every decision path lists row IDs from the starting evidence toward dependent events. Each corresponding row points back to the preceding node through `dependsOn`. Check `missing` and `truncated` before drawing conclusions. A dependency identifies what to review. It does not establish causality.

The response MAC authenticates the local service. A row's `actor` identifies the workspace signer when available. The optional `verifiedProducer` reports Studio's check against a pinned producer key. Independent verification still requires the original producer bytes and trusted public key.

Handle `AIngleError.status` for rejected credentials (401), insufficient scope (403), conflicts (409) and rate limits (429). On a stale head, obtain a fresh `base` and explicitly choose whether to retain the historical target. The reader never retries or switches revisions automatically.

## Development

```sh
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm test
npx playwright install chromium --only-shell
npm run test:pack
npm run test:cortex -- /path/to/aingle-cortex
```

The packaging test installs a fresh tarball into an isolated consumer, checks both TypeScript resolutions and exercises native ESM and the browser bundle in Chromium. The Córtex test starts a disposable process on loopback with volatile storage. You can also supply a Córtex commit or tag as `cortex_ref` when manually dispatching CI.

## License

This SDK remains under [Apache 2.0](LICENSE). You can use it in commercial applications. AIngle Community 0.17 uses [MPL 2.0](https://www.mozilla.org/MPL/2.0/) for the engine. Separate Enterprise modules and services are offered by contract. Earlier engine releases keep their original terms.
