/** Node-only, authenticated reads from the local AIngle history service. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { request } from 'node:http';
import { AIngleError } from './types/index.js';

export interface HistoryConfig {
  endpoint: string;
  /** Independently pinned public project key, 64 lowercase hex characters. */
  signer: string;
  keyId: string;
  /** The 32-byte history credential as lowercase hex. */
  secret: string;
  timeoutMs?: number;
}

export interface HistoryHead {
  base: string;
  signer: string;
}
export interface MemoryOptions {
  base: string;
  target: string;
  limit?: number;
}
export interface ImpactOptions extends MemoryOptions {
  depth?: number;
}
export interface HistoryRow {
  id: string;
  origin: string;
  subject: string;
  predicate: string;
  object: string | { node: string };
  actor: { account: string; key: string } | null;
  depth: number;
  verifiedProducer?: string;
}

export interface MemoryRecord {
  subject: string;
  kind: 'memory' | 'fact' | 'decision' | 'action' | 'outcome' | 'correction' | 'unknown';
  depth: number;
}
export interface ImpactDecision extends MemoryRecord {
  kind: 'decision' | 'action' | 'outcome';
  /** IDs of incoming dependsOn edges, starting at the queried evidence. */
  path: string[];
}

interface HistoryResult extends HistoryHead {
  native: true;
  target: string;
  subject: string;
  rows: HistoryRow[];
  missing: string[];
  truncated: boolean;
}

export interface MemoryResult extends HistoryResult {
  records: MemoryRecord[];
}
export interface ImpactResult extends HistoryResult {
  decisions: ImpactDecision[];
}

const maxBytes = 4 * 1024 * 1024;
const prefix = 'urn:aingle:decision:v1:';
const isHash = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

function isIri(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 2048 &&
    [...value].length <= 1024 &&
    !/[\uD800-\uDFFF]/u.test(value) &&
    /^(?:https?:\/\/|urn:)[^<>"{}|\\^\x00-\x20]+$/.test(value)
  );
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new AIngleError(200, 'Invalid history response');
}

function fields(
  data: unknown,
  names: string[],
  optional: string[] = [],
): asserts data is Record<string, unknown> {
  check(data && typeof data === 'object' && !Array.isArray(data));
  check(
    names.every((k) => Object.hasOwn(data, k)) &&
      Object.keys(data).every((k) => names.includes(k) || optional.includes(k)),
  );
}

function validateRow(row: unknown, depth: number): asserts row is HistoryRow {
  fields(
    row,
    ['id', 'origin', 'subject', 'predicate', 'object', 'actor', 'depth'],
    ['verifiedProducer'],
  );
  check(isHash(row.id) && isHash(row.origin) && isIri(row.subject) && integer(row.depth, 0, depth));
  if (row.actor !== null) {
    fields(row.actor, ['account', 'key']);
    check(
      isHash(row.actor.key) &&
        typeof row.actor.account === 'string' &&
        /^[A-Za-z0-9._@-]{1,80}$/.test(row.actor.account),
    );
  }
  if ('verifiedProducer' in row) {
    check(
      typeof row.verifiedProducer === 'string' &&
        /^[A-Za-z0-9._-]{1,96}$/.test(row.verifiedProducer) &&
        row.subject.startsWith('urn:aingle:event:v1:' + row.verifiedProducer + ':'),
    );
  }
  check(typeof row.predicate === 'string' && row.predicate.startsWith(prefix));
  const field = row.predicate.slice(prefix.length);
  if (['dependsOn', 'agent', 'supersedes'].includes(field)) {
    fields(row.object, ['node']);
    check(isIri(row.object.node));
  } else {
    check(
      ['kind', 'occurredAt', 'summary', 'digest'].includes(field) &&
        typeof row.object === 'string' &&
        row.object.length <= 4096 &&
        [...row.object].length <= 2048,
    );
  }
}

function validateResult(
  data: unknown,
  signer: string,
  subject: string,
  query: ImpactOptions,
  impact: boolean,
): asserts data is MemoryResult | ImpactResult {
  const name = impact ? 'decisions' : 'records';
  const limit = query.limit ?? 32,
    depth = impact ? (query.depth ?? 4) : 1;
  fields(data, [
    'native',
    'base',
    'target',
    'signer',
    'subject',
    'rows',
    'missing',
    'truncated',
    name,
  ]);
  check(
    data.native === true &&
      data.signer === signer &&
      data.base === query.base &&
      data.target === query.target &&
      data.subject === subject &&
      typeof data.truncated === 'boolean',
  );
  check(
    Array.isArray(data.missing) && data.missing.length <= limit + 1 && data.missing.every(isIri),
  );
  check(Array.isArray(data.rows) && data.rows.length <= 1024);
  const rows = new Map<string, HistoryRow>(),
    counts = new Map<string, number>();
  const linked = new Set([subject]);
  for (const row of data.rows) {
    validateRow(row, depth);
    if (!impact) {
      check(row.depth === (row.subject === subject ? 0 : 1));
      if (
        row.predicate === prefix + 'agent' &&
        typeof row.object !== 'string' &&
        row.object.node === subject
      ) {
        linked.add(row.subject);
      }
    }
    const count = (counts.get(row.subject) ?? 0) + 1;
    check(count <= 64 && !rows.has(row.id));
    counts.set(row.subject, count);
    rows.set(row.id, row);
  }
  check(counts.size <= limit + 1);
  const entries = data[name];
  check(Array.isArray(entries) && entries.length <= limit);
  const seen = new Set<string>();
  for (const entry of entries) {
    fields(entry, impact ? ['subject', 'kind', 'depth', 'path'] : ['subject', 'kind', 'depth']);
    check(isIri(entry.subject) && !seen.has(entry.subject) && typeof entry.kind === 'string');
    seen.add(entry.subject);
    if (!impact) {
      check(
        ['memory', 'fact', 'decision', 'action', 'outcome', 'correction', 'unknown'].includes(
          entry.kind,
        ),
      );
      check(linked.has(entry.subject) && entry.depth === (entry.subject === subject ? 0 : 1));
      continue;
    }
    check(['decision', 'action', 'outcome'].includes(entry.kind) && integer(entry.depth, 1, depth));
    check(Array.isArray(entry.path) && entry.path.length === entry.depth);
    let node = subject;
    const visited = new Set([node]);
    for (const [index, id] of entry.path.entries()) {
      const row = rows.get(id);
      check(
        row &&
          row.depth === index + 1 &&
          row.predicate === prefix + 'dependsOn' &&
          typeof row.object !== 'string' &&
          row.object.node === node &&
          !visited.has(row.subject),
      );
      node = row.subject;
      visited.add(node);
    }
    check(node === entry.subject);
  }
  if (!impact) for (const node of counts.keys()) check(seen.has(node));
}

export class HistoryClient {
  readonly #port: number;
  readonly #keyId: string;
  readonly #signer: string;
  readonly #secret: Buffer;
  readonly #timeoutMs: number;

  constructor({ endpoint, signer, keyId, secret, timeoutMs = 30000 }: HistoryConfig) {
    const match =
      typeof endpoint === 'string' && /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(endpoint);
    if (!match || Number(match[1]) > 65535)
      throw new TypeError('Expected a loopback history origin');
    if (
      !isHash(signer) ||
      !isHash(secret) ||
      typeof keyId !== 'string' ||
      !/^[A-Za-z0-9._-]{1,64}$/.test(keyId) ||
      !integer(timeoutMs, 1, 30000)
    )
      throw new TypeError('Invalid history configuration');
    this.#port = Number(match[1]);
    this.#keyId = keyId;
    this.#secret = Buffer.from(secret, 'hex');
    this.#signer = signer;
    this.#timeoutMs = timeoutMs;
  }

  async head(): Promise<HistoryHead> {
    const data = await this.#call('head', {});
    fields(data, ['base', 'signer']);
    check(data.signer === this.#signer && isHash(data.base));
    return { base: data.base, signer: this.#signer };
  }

  async memory(subject: string, { base, target, limit }: MemoryOptions): Promise<MemoryResult> {
    return this.#read('memory', subject, { base, target, limit }) as Promise<MemoryResult>;
  }

  async impact(
    subject: string,
    { base, target, limit, depth }: ImpactOptions,
  ): Promise<ImpactResult> {
    return this.#read('impact', subject, { base, target, limit, depth }) as Promise<ImpactResult>;
  }

  async #read(op: 'memory' | 'impact', subject: string, query: ImpactOptions) {
    const { base, target, limit, depth } = query;
    if (
      !isIri(subject) ||
      !isHash(base) ||
      !isHash(target) ||
      (limit !== undefined && !integer(limit, 1, 128)) ||
      (depth !== undefined && !integer(depth, 1, 8))
    )
      throw new TypeError('Invalid history query');
    const data = await this.#call(op, { subject, ...query });
    validateResult(data, this.#signer, subject, query, op === 'impact');
    return data;
  }

  async #call(op: 'head' | 'memory' | 'impact', query: object): Promise<unknown> {
    const path = '/v1/history/' + op;
    const bytes = Buffer.from(JSON.stringify(query));
    if (bytes.length > 8192) throw new TypeError('History request exceeds 8 KiB');
    const time = String(Math.floor(Date.now() / 1000)),
      nonce = randomBytes(16).toString('hex');
    const mac = createHmac('sha256', this.#secret)
      .update(
        ['aingle-history-request-v1', this.#signer, this.#keyId, time, nonce, path, ''].join('\n'),
      )
      .update(bytes)
      .digest('hex');
    const signal = AbortSignal.timeout(this.#timeoutMs);
    try {
      // A one-off connection to the literal address bypasses global agents,
      // cookie jars, proxy discovery and automatic redirect handling.
      const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port: this.#port,
            path,
            method: 'POST',
            agent: false,
            signal,
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': bytes.length,
              'X-AIngle-Key': this.#keyId,
              'X-AIngle-Time': time,
              'X-AIngle-Nonce': nonce,
              'X-AIngle-Mac': mac,
            },
          },
          resolve,
        );
        req.on('error', reject);
        req.end(bytes);
      });
      const { statusCode, headers } = response;
      if (statusCode !== 200) {
        response.destroy();
        throw new AIngleError(statusCode ?? 0, 'History request failed');
      }
      const signature = headers['x-aingle-mac'];
      if (
        !isHash(signature) ||
        Number(headers['content-length']) > maxBytes ||
        headers['content-encoding']
      ) {
        response.destroy();
        throw new AIngleError(200, 'Invalid history response');
      }
      const expected = createHmac('sha256', this.#secret).update(
        'aingle-history-response-v1\n' + mac + '\n',
      );
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        check(size <= maxBytes);
        expected.update(chunk);
        chunks.push(chunk);
      }
      check(timingSafeEqual(expected.digest(), Buffer.from(signature, 'hex')));
      return JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)),
      );
    } catch (error) {
      if (signal.aborted) throw new AIngleError(0, 'History request timed out');
      if (error instanceof AIngleError) throw error;
      throw new AIngleError(0, 'History transport or decoding error');
    }
  }
}
