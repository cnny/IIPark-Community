/**
 * Lazy runtime bridge to Node.js built-in `node:crypto` via `process.getBuiltinModule`
 * (Node >= 20.16 / >= 22.3). Avoids static or dynamic `import('node:crypto')` so browser
 * bundlers (Vite / Rollup) never resolve or warn on Node builtins, while Node.js and
 * Electron main/worker runtimes transparently accelerate SHA-256, SHA-512, and Ed25519.
 */

export interface NodeCryptoHash {
  update(data: Uint8Array): NodeCryptoHash;
  update(data: string, inputEncoding: 'utf8'): NodeCryptoHash;
  digest(): Uint8Array;
  digest(encoding: 'hex'): string;
}

export interface NodeCryptoAdapter {
  createHash(algorithm: 'sha256' | 'sha512'): NodeCryptoHash;
  createPublicKey(input: { key: Uint8Array; format: 'der'; type: 'spki' }): unknown;
  verify(
    algorithm: null,
    data: Uint8Array,
    key: unknown,
    signature: Uint8Array,
  ): boolean;
}

interface GlobalWithNodeProcess {
  process?: {
    getBuiltinModule?: (id: string) => unknown;
  };
}

let cachedCrypto: NodeCryptoAdapter | null | undefined;

export function getNodeCrypto(): NodeCryptoAdapter | null {
  if (cachedCrypto !== undefined) return cachedCrypto;
  try {
    const proc = (globalThis as GlobalWithNodeProcess).process;
    const mod = proc?.getBuiltinModule?.('node:crypto') as Partial<NodeCryptoAdapter> | undefined;
    if (
      mod &&
      typeof mod.createHash === 'function' &&
      typeof mod.createPublicKey === 'function' &&
      typeof mod.verify === 'function'
    ) {
      cachedCrypto = mod as NodeCryptoAdapter;
      return cachedCrypto;
    }
  } catch {
    // Non-Node or sandboxed environment: transparently fall back to pure-TS implementations.
  }
  cachedCrypto = null;
  return null;
}
