/**
 * AIngle Node - Embedded node for browser/Node.js
 *
 * This uses WebAssembly to run an AIngle node directly in the browser or Node.js
 */

export interface NodeConfig {
  /** Storage path (Node.js) or IndexedDB name (browser) */
  storagePath?: string;
  /** Enable CoAP transport */
  enableCoap?: boolean;
  /** Enable WebRTC transport */
  enableWebRtc?: boolean;
  /** Bootstrap peers */
  bootstrapPeers?: string[];
  /** Memory limit in bytes */
  memoryLimit?: number;
}

const DEFAULT_NODE_CONFIG: Required<NodeConfig> = {
  storagePath: 'aingle-data',
  enableCoap: false,
  enableWebRtc: true,
  bootstrapPeers: [],
  memoryLimit: 512 * 1024, // 512KB
};

/**
 * Embedded AIngle Node
 *
 * @example
 * ```typescript
 * import { AIngleNode } from '@anthropic/aingle-sdk';
 *
 * const node = new AIngleNode({
 *   enableWebRtc: true,
 *   bootstrapPeers: ['wss://bootstrap.aingle.network'],
 * });
 *
 * await node.start();
 *
 * // Create entries directly
 * const hash = await node.createEntry({ sensor: 'temp', value: 23.5 });
 *
 * // Stop the node
 * await node.stop();
 * ```
 */
export class AIngleNode {
  private config: Required<NodeConfig>;
  private wasmModule: unknown = null;
  private running = false;

  constructor(config: NodeConfig = {}) {
    this.config = { ...DEFAULT_NODE_CONFIG, ...config };
  }

  /**
   * Start the embedded node
   */
  async start(): Promise<void> {
    if (this.running) {
      throw new Error('Node is already running');
    }

    // TODO: Load WASM module
    // this.wasmModule = await import('./wasm/aingle_minimal');

    this.running = true;
  }

  /**
   * Stop the embedded node
   */
  async stop(): Promise<void> {
    if (!this.running) {
      return;
    }

    // TODO: Cleanup WASM module
    this.wasmModule = null;
    this.running = false;
  }

  /**
   * Check if node is running
   */
  isRunning(): boolean {
    return this.running;
  }

  /**
   * Create a new entry
   */
  async createEntry(data: unknown): Promise<string> {
    if (!this.running) {
      throw new Error('Node is not running');
    }

    // TODO: Call WASM function
    throw new Error('Not implemented');
  }

  /**
   * Get an entry by hash
   */
  async getEntry(hash: string): Promise<unknown> {
    if (!this.running) {
      throw new Error('Node is not running');
    }

    // TODO: Call WASM function
    throw new Error('Not implemented');
  }

  /**
   * Get connected peers
   */
  async getPeers(): Promise<string[]> {
    if (!this.running) {
      throw new Error('Node is not running');
    }

    // TODO: Call WASM function
    return [];
  }

  /**
   * Get node statistics
   */
  async getStats(): Promise<{
    entriesCount: number;
    peersCount: number;
    memoryUsage: number;
  }> {
    if (!this.running) {
      throw new Error('Node is not running');
    }

    // TODO: Call WASM function
    return {
      entriesCount: 0,
      peersCount: 0,
      memoryUsage: 0,
    };
  }
}
