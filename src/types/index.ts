/**
 * AIngle Cortex SDK type definitions.
 *
 * These models mirror the AIngle Cortex REST API (v0.15). AIngle is the
 * verifiable memory cortex for AI agents: a semantic graph plus vector memory
 * served over REST.
 */

/**
 * A triple's `object` is an untagged union serialized as the raw JSON value:
 *   string  -> "hello"
 *   integer -> 42
 *   float   -> 4.2
 *   boolean -> true
 *   node ref (IRI) -> { node: "http://example.org/thing" }
 */
export type Value = string | number | boolean | NodeRef;

/** A reference to another node (an IRI) in the semantic graph. */
export interface NodeRef {
  node: string;
}

// ---------------------------------------------------------------------------
// Health & stats
// ---------------------------------------------------------------------------

export interface ComponentHealth {
  status: string;
  message?: string;
}

export interface HealthResponse {
  status: string;
  components: {
    graph: ComponentHealth;
    logic: ComponentHealth;
  };
}

export interface StatsResponse {
  graph: {
    triple_count: number;
    subject_count: number;
    predicate_count: number;
    object_count: number;
  };
  server: {
    connected_clients: number;
    uptime_seconds: number;
    version: string;
  };
}

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

export interface RememberRequest {
  entry_type: string;
  data: unknown;
  tags?: string[];
  importance?: number;
  embedding?: number[];
}

export interface RememberResponse {
  id: string;
}

export interface RecallRequest {
  text?: string;
  tags?: string[];
  entry_type?: string;
  min_importance?: number;
  limit?: number;
}

export interface RecallResult {
  id: string;
  entry_type: string;
  data: unknown;
  tags: string[];
  importance: number;
  relevance: number;
  source: string;
  created_at: string;
  last_accessed: string;
  access_count: number;
}

export interface VectorSearchRequest {
  embedding: number[];
  k: number;
  min_similarity?: number;
  entry_type?: string;
  tags?: string[];
}

export interface MemoryStatsResponse {
  stm_count: number;
  stm_capacity: number;
  ltm_entity_count: number;
  ltm_link_count: number;
  total_memory_bytes: number;
}

// ---------------------------------------------------------------------------
// Triples
// ---------------------------------------------------------------------------

export interface Triple {
  id?: string;
  subject: string;
  predicate: string;
  object: Value;
  created_at?: string;
}

export interface CreateTriple {
  subject: string;
  predicate: string;
  object: Value;
}

export interface ListTriplesResponse {
  triples: Triple[];
  total: number;
  limit: number;
  offset: number;
}

export interface BatchTriplesResponse {
  inserted: Triple[];
  total: number;
  duplicates: number;
}

// ---------------------------------------------------------------------------
// Query
// ---------------------------------------------------------------------------

export interface QueryResponse {
  matches: Triple[];
  total: number;
  pattern: {
    subject: string | null;
    predicate: string | null;
    object: Value | null;
  };
}

export interface SubjectsResponse {
  subjects: string[];
  total: number;
}

export interface PredicatesResponse {
  predicates: string[];
  total: number;
}

// ---------------------------------------------------------------------------
// Options bags (SDK-facing)
// ---------------------------------------------------------------------------

export interface RememberOptions {
  tags?: string[];
  importance?: number;
  embedding?: number[];
}

export interface RecallOptions {
  text?: string;
  tags?: string[];
  entryType?: string;
  minImportance?: number;
  limit?: number;
}

export interface SearchOptions {
  embedding: number[];
  k: number;
  minSimilarity?: number;
  entryType?: string;
  tags?: string[];
}

export interface ListTriplesOptions {
  subject?: string;
  predicate?: string;
  object?: Value;
  limit?: number;
  offset?: number;
}

export interface QueryOptions {
  subject?: string;
  predicate?: string;
  object?: Value;
  limit?: number;
}

export interface SubjectsOptions {
  predicate?: string;
  limit?: number;
}

export interface PredicatesOptions {
  subject?: string;
  limit?: number;
}

/**
 * Typed error raised for any non-2xx response from the AIngle Cortex API,
 * or for transport/timeout failures (`status` is 0 in those cases).
 */
export class AIngleError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AIngleError';
    this.status = status;
  }
}
