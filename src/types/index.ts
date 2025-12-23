/**
 * AIngle SDK Type Definitions
 */

/** Entry hash (Blake3 hash as hex string) */
export type EntryHash = string;

/** Agent public key (Ed25519 as hex string) */
export type AgentPubKey = string;

/** Timestamp in milliseconds since Unix epoch */
export type Timestamp = number;

/**
 * Entry in the AIngle DAG
 */
export interface Entry {
  /** Unique hash of this entry */
  hash: EntryHash;
  /** Author's public key */
  author: AgentPubKey;
  /** Parent entry hashes */
  parents: EntryHash[];
  /** Entry payload */
  data: unknown;
  /** Creation timestamp */
  timestamp: Timestamp;
  /** Sequence number for this author */
  sequence: number;
  /** Entry signature */
  signature: string;
}

/**
 * Node information
 */
export interface NodeInfo {
  /** Node ID */
  nodeId: string;
  /** Node version */
  version: string;
  /** Uptime in seconds */
  uptime: number;
  /** Number of entries */
  entriesCount: number;
  /** Number of connected peers */
  peersCount: number;
  /** Storage backend */
  storageBackend: 'sqlite' | 'rocksdb' | 'memory';
  /** Enabled features */
  features: string[];
}

/**
 * Peer information
 */
export interface PeerInfo {
  /** Peer ID */
  peerId: string;
  /** Peer address */
  address: string;
  /** Connection quality (0-100) */
  quality: number;
  /** Last seen timestamp */
  lastSeen: Timestamp;
  /** Peer's latest sequence number */
  latestSeq: number;
}

/**
 * Gossip message
 */
export interface GossipMessage {
  /** Message type */
  type: 'have' | 'want' | 'entry' | 'sync';
  /** Sender ID */
  from: string;
  /** Message payload */
  payload: unknown;
}

/**
 * Sync status
 */
export interface SyncStatus {
  /** Whether sync is in progress */
  syncing: boolean;
  /** Number of entries to sync */
  pending: number;
  /** Last sync timestamp */
  lastSync: Timestamp;
}

/**
 * Query options
 */
export interface QueryOptions {
  /** Maximum number of results */
  limit?: number;
  /** Offset for pagination */
  offset?: number;
  /** Filter by author */
  author?: AgentPubKey;
  /** Filter by timestamp range */
  after?: Timestamp;
  before?: Timestamp;
}

/**
 * Error codes
 */
export enum ErrorCode {
  ConnectionFailed = 'CONNECTION_FAILED',
  Timeout = 'TIMEOUT',
  NotFound = 'NOT_FOUND',
  InvalidEntry = 'INVALID_ENTRY',
  StorageError = 'STORAGE_ERROR',
  NetworkError = 'NETWORK_ERROR',
  AuthError = 'AUTH_ERROR',
}

/**
 * SDK Error
 */
export class AIngleError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public cause?: unknown,
  ) {
    super(message);
    this.name = 'AIngleError';
  }
}
