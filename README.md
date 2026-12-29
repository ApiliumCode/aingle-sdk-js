# AIngle Córtex SDK for JavaScript and TypeScript

This development build targets Córtex 0.15. The REST client uses native `fetch` in Node.js 18+ and modern browsers. An optional `/connect` export signs events for a local Studio producer. The two entry points use separate endpoints and credentials.

## Install from a checkout

Run these commands in the SDK repository.

```sh
npm ci --ignore-scripts
npm pack
```

Install the resulting archive in your application.

```sh
npm install /path/to/apilium-aingle-sdk-0.15.0-dev.tgz
```

Use ESM imports in an `.mjs` file or an application with `"type": "module"`. Both exports include TypeScript declarations for NodeNext and bundlers. The REST entry point also loads as native browser ESM from the installed `dist/index.js` with its relative modules. The Connect entry point uses `@noble/curves` and `@noble/hashes`. Use a bundler for browser-side verification. Keep producer keys and delivery in a trusted process. Browser requests to Córtex require an allowed origin.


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

`signEvent` serializes once, signs `aingle-connect-v1` followed by a newline and the UTF-8 body, and returns a frozen envelope with `raw`, `signature`, `digest` and `subject`. The body limit is 16 KiB. Persist that envelope before delivery if you need recovery. On a timeout or temporary transport failure, retry `sendEvent(endpoint, signed)` with the same envelope and backoff. The optional third argument sets the deadline in milliseconds (default 30,000). Redirects are rejected. Only an explicit `http://127.0.0.1:PORT/v1/events` endpoint is accepted.

The SDK checks the subject and BLAKE3-256 digest, action hash format and duplicate flag against the HTTP status. A first delivery returns 201 and a replay returns 200 with the original action. HTTP 409 with `collision` means the ID already belongs to different bytes. `verifyEvent` checks the producer signature against an independently trusted 32-byte public key. Verify inclusion in a signed workspace revision separately in Studio. The SDK provides no access to private Studio history.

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

[Apache-2.0](LICENSE).
