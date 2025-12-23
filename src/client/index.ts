/**
 * AIngle Client - Main entry point for interacting with AIngle network
 */

import type { Entry, EntryHash, NodeInfo } from '../types';

export interface AIngleClientConfig {
  /** Node URL to connect to */
  nodeUrl?: string;
  /** WebSocket URL for real-time updates */
  wsUrl?: string;
  /** Request timeout in milliseconds */
  timeout?: number;
  /** Enable debug logging */
  debug?: boolean;
}

const DEFAULT_CONFIG: Required<AIngleClientConfig> = {
  nodeUrl: 'http://localhost:8080',
  wsUrl: 'ws://localhost:8081',
  timeout: 30000,
  debug: false,
};

/**
 * AIngle Client for interacting with AIngle nodes
 *
 * @example
 * ```typescript
 * import { AIngleClient } from '@anthropic/aingle-sdk';
 *
 * const client = new AIngleClient({
 *   nodeUrl: 'http://localhost:8080',
 * });
 *
 * // Create an entry
 * const hash = await client.createEntry({ data: 'Hello, AIngle!' });
 *
 * // Retrieve an entry
 * const entry = await client.getEntry(hash);
 * ```
 */
export class AIngleClient {
  private config: Required<AIngleClientConfig>;
  private ws: WebSocket | null = null;

  constructor(config: AIngleClientConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Connect to the AIngle node
   */
  async connect(): Promise<void> {
    if (this.config.debug) {
      console.log(`Connecting to ${this.config.nodeUrl}`);
    }
    // TODO: Implement connection logic
  }

  /**
   * Disconnect from the AIngle node
   */
  async disconnect(): Promise<void> {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  /**
   * Create a new entry in the DAG
   */
  async createEntry(data: unknown): Promise<EntryHash> {
    const response = await fetch(`${this.config.nodeUrl}/api/v1/entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data }),
    });

    if (!response.ok) {
      throw new Error(`Failed to create entry: ${response.statusText}`);
    }

    const result = await response.json();
    return result.hash;
  }

  /**
   * Retrieve an entry by hash
   */
  async getEntry(hash: EntryHash): Promise<Entry | null> {
    const response = await fetch(
      `${this.config.nodeUrl}/api/v1/entries/${hash}`,
    );

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new Error(`Failed to get entry: ${response.statusText}`);
    }

    return response.json();
  }

  /**
   * Get node information
   */
  async getNodeInfo(): Promise<NodeInfo> {
    const response = await fetch(`${this.config.nodeUrl}/api/v1/info`);

    if (!response.ok) {
      throw new Error(`Failed to get node info: ${response.statusText}`);
    }

    return response.json();
  }

  /**
   * Subscribe to real-time updates
   */
  subscribe(
    callback: (entry: Entry) => void,
  ): () => void {
    this.ws = new WebSocket(this.config.wsUrl);

    this.ws.onmessage = (event) => {
      const entry = JSON.parse(event.data);
      callback(entry);
    };

    return () => {
      if (this.ws) {
        this.ws.close();
        this.ws = null;
      }
    };
  }
}
