/** Optional producer for the AIngle Connect v1 loopback webhook. */
import { ed25519 } from '@noble/curves/ed25519.js';
import { blake3 } from '@noble/hashes/blake3.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { requestJson } from './http.js';
import { AIngleError } from './types/index.js';

export interface ConnectRelation {
  readonly predicate: string;
  readonly object: string;
}

export type ConnectEvent = {
  source: string;
  id: string;
  agent: string;
  occurredAt: string;
  summary: string;
  dependsOn?: readonly string[];
  relations?: readonly ConnectRelation[];
} & (
  | { kind: 'memory' | 'fact' | 'decision' | 'action' | 'outcome'; supersedes?: never }
  | { kind: 'correction'; supersedes: string }
);

export interface SignedEvent {
  readonly raw: string;
  readonly signature: string;
  readonly digest: string;
  readonly subject: string;
}

export interface ConnectReceipt {
  subject: string;
  digest: string;
  action: string;
  duplicate: boolean;
}

const encoder = new TextEncoder();
const name = /^[A-Za-z0-9._-]{1,96}$/;
const time =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const fields = new Set([
  'source',
  'id',
  'kind',
  'agent',
  'occurredAt',
  'summary',
  'dependsOn',
  'supersedes',
  'relations',
]);
const kinds = new Set(['memory', 'fact', 'decision', 'action', 'outcome', 'correction']);

function validTime(value: string) {
  if (!time.test(value) || value.startsWith('0000')) return false;
  const day = value.slice(0, 10);
  const date = new Date(day);
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(day);
}

function text(value: unknown, limit: number): value is string {
  return typeof value === 'string' && !/[\uD800-\uDFFF]/u.test(value) && [...value].length <= limit;
}

function iri(value: unknown) {
  return text(value, 1024) && /^(?:https?:\/\/|urn:)[^<>"{}|\\^\x00-\x20]+$/.test(value);
}

function validTarget(object: unknown, prefix: string) {
  if (typeof object !== 'string') return false;
  if (object.startsWith(prefix))
    return /^[A-Za-z][A-Za-z0-9_]{0,47}:[0-9a-f]{64}$/.test(object.slice(prefix.length));
  return /^urn:aingle:shared:v1:[0-9a-f]{64}:[A-Za-z][A-Za-z0-9_]{0,47}:[0-9a-f]{64}$/.test(object);
}

function validRelations(value: unknown, source: string) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4) return false;
  const seen = new Set<string>();
  const prefix = 'urn:aingle:entity:v1:' + source + ':';
  for (const link of value) {
    if (
      !link ||
      typeof link !== 'object' ||
      Object.keys(link).length !== 2 ||
      !Object.hasOwn(link, 'predicate') ||
      !Object.hasOwn(link, 'object')
    )
      return false;
    const { predicate, object } = link;
    if (
      typeof predicate !== 'string' ||
      !/^urn:aingle:relation:v1:[A-Za-z][A-Za-z0-9_]{0,47}$/.test(predicate) ||
      seen.has(predicate) ||
      !validTarget(object, prefix)
    )
      return false;
    seen.add(predicate);
  }
  return true;
}

// Validate the serialized snapshot, so getters or later mutations cannot
// change either the bytes being signed or the expected receipt.
function describe(raw: string) {
  if (typeof raw !== 'string' || raw.length > 16384)
    throw new TypeError('Invalid Connect event size');
  const bytes = encoder.encode(raw);
  if (bytes.length > 16384) throw new TypeError('Connect event exceeds 16 KiB');
  const event = JSON.parse(raw);
  if (!event || typeof event !== 'object' || Object.keys(event).some((k) => !fields.has(k))) {
    throw new TypeError('Invalid Connect event fields');
  }
  const { source, id, kind, agent, occurredAt, summary, dependsOn = [], supersedes } = event;
  const subject = `urn:aingle:event:v1:${source}:${id}`;
  if (
    typeof source !== 'string' ||
    !name.test(source) ||
    typeof id !== 'string' ||
    !name.test(id) ||
    !kinds.has(kind) ||
    (event.relations !== undefined && !validRelations(event.relations, source)) ||
    !iri(agent) ||
    typeof occurredAt !== 'string' ||
    !validTime(occurredAt) ||
    !text(summary, 2048) ||
    !summary.trim() ||
    summary.includes('\0') ||
    !Array.isArray(dependsOn) ||
    dependsOn.length > 32 ||
    !dependsOn.every(iri) ||
    new Set(dependsOn).size !== dependsOn.length ||
    dependsOn.includes(subject) ||
    (kind === 'correction' ? !iri(supersedes) || supersedes === subject : supersedes !== undefined)
  ) {
    throw new TypeError('Invalid Connect event');
  }
  // JSON.parse collapses duplicate keys, including escaped aliases. In a validated
  // event the only nested objects are two-member links. Count separators outside
  // JSON strings against that schema without reserializing the signed bytes.
  const members = raw.replace(/"(?:\\.|[^"\\])*"/g, '').match(/:/g)?.length;
  if (members !== Object.keys(event).length + 2 * (event.relations?.length ?? 0)) {
    throw new TypeError('Duplicate Connect event fields');
  }
  return { subject, digest: bytesToHex(blake3(bytes)) };
}

function message(raw: string) {
  return encoder.encode('aingle-connect-v1\n' + raw);
}

/** Supply a 32-byte Ed25519 seed. The returned envelope contains no private key. */
export function signEvent(event: ConnectEvent, seed: Uint8Array): SignedEvent {
  if (!(seed instanceof Uint8Array) || seed.length !== 32) {
    throw new TypeError('Expected a 32-byte Ed25519 seed');
  }
  const raw = JSON.stringify(event);
  const metadata = describe(raw);
  const signature = bytesToHex(ed25519.sign(message(raw), seed));
  return Object.freeze({ raw, signature, ...metadata });
}

function checked({ raw, signature, digest, subject }: SignedEvent): SignedEvent {
  const expected = describe(raw);
  if (
    typeof signature !== 'string' ||
    !/^[0-9a-f]{128}$/.test(signature) ||
    digest !== expected.digest ||
    subject !== expected.subject
  ) {
    throw new TypeError('Invalid signed event');
  }
  return { raw, signature, digest, subject };
}

/** Verify exact producer bytes against a separately trusted Ed25519 public key. */
export function verifyEvent(event: SignedEvent, publicKey: Uint8Array): boolean {
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== 32) return false;
  try {
    const { raw, signature } = checked(event);
    return ed25519.verify(hexToBytes(signature), message(raw), publicKey, { zip215: false });
  } catch {
    return false;
  }
}

/** Deliver once. Retry with the identical signed envelope after an ambiguous failure. */
export async function sendEvent(
  endpoint: string,
  event: SignedEvent,
  timeoutMs = 30_000,
): Promise<ConnectReceipt> {
  const match =
    typeof endpoint === 'string' &&
    /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/v1\/events$/.exec(endpoint);
  if (!match || Number(match[1]) > 65535)
    throw new TypeError('Expected a Connect loopback endpoint');
  const { raw, signature, digest, subject } = checked(event);
  const { status, body } = await requestJson(
    endpoint,
    {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', 'X-AIngle-Signature': signature },
      body: raw,
    },
    timeoutMs,
  );
  const receipt = body as Partial<ConnectReceipt> | null;
  if (
    (status !== 201 && status !== 200) ||
    receipt?.digest !== digest ||
    receipt.subject !== subject ||
    receipt.duplicate !== (status === 200) ||
    typeof receipt.action !== 'string' ||
    !/^[0-9a-f]{64}$/.test(receipt.action)
  ) {
    throw new AIngleError(status, 'Invalid Connect receipt');
  }
  return { subject, digest, action: receipt.action, duplicate: receipt.duplicate };
}
