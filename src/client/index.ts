/**
 * AIngleClient - HTTP client for the AIngle Cortex REST API.
 *
 * The REST entry point uses native fetch. Only the separate Connect entry
 * point imports the signing and hashing libraries.
 */

import { requestJson } from '../http.js';
import {
  type BatchTriplesResponse,
  type CreateTriple,
  type HealthResponse,
  type ListTriplesOptions,
  type ListTriplesResponse,
  type MemoryStatsResponse,
  type PredicatesOptions,
  type PredicatesResponse,
  type QueryOptions,
  type QueryResponse,
  type RecallOptions,
  type RecallResult,
  type RememberOptions,
  type RememberResponse,
  type SearchOptions,
  type StatsResponse,
  type SubjectsOptions,
  type SubjectsResponse,
  type Triple,
  type Value,
} from '../types/index.js';

export interface AIngleClientConfig {
  /** Base URL of the AIngle Cortex server. Default: `http://127.0.0.1:19090`. */
  baseUrl?: string;
  /** Optional bearer token sent as `Authorization: Bearer <token>`. */
  token?: string;
  /** Per-request timeout in milliseconds (via AbortController). */
  timeoutMs?: number;
}

const DEFAULT_BASE_URL = 'http://127.0.0.1:19090';

/** Strip trailing slashes without a regex (avoids any ReDoS surface on user input). */
function stripTrailingSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 47 /* '/' */) end--;
  return s.slice(0, end);
}

export class AIngleClient {
  private readonly baseUrl: string;
  private readonly token?: string;
  private readonly timeoutMs?: number;

  constructor(config: AIngleClientConfig = {}) {
    this.baseUrl = stripTrailingSlashes(config.baseUrl ?? DEFAULT_BASE_URL);
    this.token = config.token;
    this.timeoutMs = config.timeoutMs;
  }

  // -------------------------------------------------------------------------
  // Health & stats
  // -------------------------------------------------------------------------

  health(): Promise<HealthResponse> {
    return this.request<HealthResponse>('GET', '/api/v1/health');
  }

  stats(): Promise<StatsResponse> {
    return this.request<StatsResponse>('GET', '/api/v1/stats');
  }

  // -------------------------------------------------------------------------
  // Memory
  // -------------------------------------------------------------------------

  remember(
    entryType: string,
    data: unknown,
    options: RememberOptions = {},
  ): Promise<RememberResponse> {
    return this.request<RememberResponse>('POST', '/api/v1/memory/remember', {
      entry_type: entryType,
      data,
      tags: options.tags ?? [],
      importance: options.importance,
      embedding: options.embedding,
    });
  }

  recall(options: RecallOptions = {}): Promise<RecallResult[]> {
    return this.request<RecallResult[]>('POST', '/api/v1/memory/recall', {
      text: options.text,
      tags: options.tags ?? [],
      entry_type: options.entryType,
      min_importance: options.minImportance,
      limit: options.limit,
    });
  }

  search(options: SearchOptions): Promise<RecallResult[]> {
    return this.request<RecallResult[]>('POST', '/api/v1/memory/search', {
      embedding: options.embedding,
      k: options.k,
      min_similarity: options.minSimilarity ?? 0,
      entry_type: options.entryType,
      tags: options.tags,
    });
  }

  memoryStats(): Promise<MemoryStatsResponse> {
    return this.request<MemoryStatsResponse>('GET', '/api/v1/memory/stats');
  }

  forget(id: string): Promise<void> {
    return this.request<void>('DELETE', `/api/v1/memory/${encodeURIComponent(id)}`);
  }

  // -------------------------------------------------------------------------
  // Triples
  // -------------------------------------------------------------------------

  createTriple(subject: string, predicate: string, object: Value): Promise<Triple> {
    return this.request<Triple>('POST', '/api/v1/triples', {
      subject,
      predicate,
      object,
    });
  }

  listTriples(options: ListTriplesOptions = {}): Promise<ListTriplesResponse> {
    const query = this.buildQuery({
      subject: filterName(options.subject),
      predicate: filterName(options.predicate),
      object: JSON.stringify(filterValue(options.object)),
      limit: options.limit,
      offset: options.offset,
    });
    return this.request<ListTriplesResponse>('GET', `/api/v1/triples${query}`);
  }

  createTriples(triples: CreateTriple[]): Promise<BatchTriplesResponse> {
    return this.request<BatchTriplesResponse>('POST', '/api/v1/triples/batch', {
      triples,
    });
  }

  getTriple(id: string): Promise<Triple> {
    return this.request<Triple>('GET', `/api/v1/triples/${encodeURIComponent(id)}`);
  }

  deleteTriple(id: string): Promise<void> {
    return this.request<void>('DELETE', `/api/v1/triples/${encodeURIComponent(id)}`);
  }

  // -------------------------------------------------------------------------
  // Query
  // -------------------------------------------------------------------------

  query(options: QueryOptions = {}): Promise<QueryResponse> {
    return this.request<QueryResponse>('POST', '/api/v1/query', {
      subject: filterName(options.subject),
      predicate: filterName(options.predicate),
      object: filterValue(options.object),
      limit: options.limit,
    });
  }

  subjects(options: SubjectsOptions = {}): Promise<SubjectsResponse> {
    const query = this.buildQuery({
      predicate: filterName(options.predicate),
      limit: options.limit,
    });
    return this.request<SubjectsResponse>('GET', `/api/v1/query/subjects${query}`);
  }

  predicates(options: PredicatesOptions = {}): Promise<PredicatesResponse> {
    const query = this.buildQuery({
      subject: filterName(options.subject),
      limit: options.limit,
    });
    return this.request<PredicatesResponse>('GET', `/api/v1/query/predicates${query}`);
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private buildQuery(params: Record<string, string | number | undefined>): string {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) {
        search.append(key, String(value));
      }
    }
    const qs = search.toString();
    return qs ? `?${qs}` : '';
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    const response = await requestJson(
      this.baseUrl + path,
      {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      this.timeoutMs,
    );
    return response.body as T;
  }
}

// Córtex displays named terms with angle brackets. Only unwrap references,
// never string literals that happen to look like IRIs or JSON values.
function filterName(name?: string): string | undefined {
  return name?.startsWith('<') && name.endsWith('>') ? name.slice(1, -1) : name;
}

function filterValue(value?: Value): Value | undefined {
  return typeof value === 'object' ? { node: filterName(value.node)! } : value;
}
