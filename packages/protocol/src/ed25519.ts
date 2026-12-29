// ============================================================
// Universal SHA-512 & RFC 8032 Ed25519 Verification
// (accelerates via Node.js `node:crypto` when available, with pure-TS
// fallback for browsers and Electron renderers — zero Node-only imports)
// ============================================================

import { getNodeCrypto } from './crypto-native.js';

const UTF8_ENCODER = new TextEncoder();

const M64 = 0xffffffffffffffffn;

const SHA512_K: readonly bigint[] = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | ((x << (64n - n)) & M64)) & M64;
}

export function sha512BytesPureTs(input: Uint8Array): Uint8Array {
  const byteLen = input.byteLength;
  // Pad to multiple of 128 bytes with room for 0x80 + 16-byte big-endian bit length
  const paddedLen = Math.ceil((byteLen + 17) / 128) * 128;
  const padded = new Uint8Array(paddedLen);
  padded.set(input);
  padded[byteLen] = 0x80;

  const bitLen = BigInt(byteLen) * 8n;
  for (let i = 0; i < 16; i += 1) {
    padded[paddedLen - 1 - i] = Number((bitLen >> BigInt(i * 8)) & 0xffn);
  }

  let h0 = 0x6a09e667f3bcc908n;
  let h1 = 0xbb67ae8584caa73bn;
  let h2 = 0x3c6ef372fe94f82bn;
  let h3 = 0xa54ff53a5f1d36f1n;
  let h4 = 0x510e527fade682d1n;
  let h5 = 0x9b05688c2b3e6c1fn;
  let h6 = 0x1f83d9abfb41bd6bn;
  let h7 = 0x5be0cd19137e2179n;

  const w = new Array<bigint>(80);

  for (let offset = 0; offset < paddedLen; offset += 128) {
    for (let i = 0; i < 16; i += 1) {
      const idx = offset + i * 8;
      w[i] =
        (BigInt(padded[idx]!) << 56n) |
        (BigInt(padded[idx + 1]!) << 48n) |
        (BigInt(padded[idx + 2]!) << 40n) |
        (BigInt(padded[idx + 3]!) << 32n) |
        (BigInt(padded[idx + 4]!) << 24n) |
        (BigInt(padded[idx + 5]!) << 16n) |
        (BigInt(padded[idx + 6]!) << 8n) |
        BigInt(padded[idx + 7]!);
    }
    for (let i = 16; i < 80; i += 1) {
      const w15 = w[i - 15]!;
      const s0 = rotr64(w15, 1n) ^ rotr64(w15, 8n) ^ (w15 >> 7n);
      const w2 = w[i - 2]!;
      const s1 = rotr64(w2, 19n) ^ rotr64(w2, 61n) ^ (w2 >> 6n);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) & M64;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 80; i += 1) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & M64) & g);
      const temp1 = (h + S1 + ch + SHA512_K[i]! + w[i]!) & M64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) & M64;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & M64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & M64;
    }

    h0 = (h0 + a) & M64;
    h1 = (h1 + b) & M64;
    h2 = (h2 + c) & M64;
    h3 = (h3 + d) & M64;
    h4 = (h4 + e) & M64;
    h5 = (h5 + f) & M64;
    h6 = (h6 + g) & M64;
    h7 = (h7 + h) & M64;
  }

  const out = new Uint8Array(64);
  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < 8; i += 1) {
    const word = words[i]!;
    for (let b = 0; b < 8; b += 1) {
      out[i * 8 + b] = Number((word >> BigInt((7 - b) * 8)) & 0xffn);
    }
  }
  return out;
}

/**
 * Computes SHA-512 over `input`, delegating to native `node:crypto` on Node.js
 * and falling back to the pure-TS FIPS 180-4 implementation in browsers.
 */
export function sha512Bytes(input: Uint8Array): Uint8Array {
  const nativeCrypto = getNodeCrypto();
  if (nativeCrypto) {
    const digest = nativeCrypto.createHash('sha512').update(input).digest();
    const out = new Uint8Array(64);
    out.set(digest);
    return out;
  }
  return sha512BytesPureTs(input);
}

// RFC 8410 Ed25519 SPKI DER header (12 bytes) + 32-byte raw public key = 44 bytes total
const ED25519_SPKI_DER_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

export function extractEd25519RawPublicKeyFromSpkiDer(spkiDer: Uint8Array): Uint8Array | null {
  if (spkiDer.byteLength !== 44) return null;
  for (let i = 0; i < ED25519_SPKI_DER_PREFIX.length; i += 1) {
    if (spkiDer[i] !== ED25519_SPKI_DER_PREFIX[i]) return null;
  }
  return Uint8Array.from(spkiDer.subarray(12));
}

// Twisted Edwards25519 constants (RFC 8032 §5.1)
const P = (1n << 255n) - 19n;
const MASK_255 = (1n << 255n) - 1n;
const L = (1n << 252n) + 27742317777372353535851937790883648493n;
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
const TWO_D = (2n * D) % P;
const SQRT_M1 = 19681161376707505956807079304988542015446066515923890162744021073123829784752n;
const EXP_P_MINUS_5_OVER_8 = (P - 5n) >> 3n;

interface ExtendedPoint {
  readonly x: bigint;
  readonly y: bigint;
  readonly z: bigint;
  readonly t: bigint;
}

const BX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const BY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;
const BASE_POINT: ExtendedPoint = {
  x: BX,
  y: BY,
  z: 1n,
  t: (BX * BY) % P,
};

const NEUTRAL_POINT: ExtendedPoint = {
  x: 0n,
  y: 1n,
  z: 1n,
  t: 0n,
};

function modP(a: bigint): bigint {
  const r = a % P;
  return r >= 0n ? r : r + P;
}

function modPow(base: bigint, exp: bigint, modulus: bigint): bigint {
  let result = 1n;
  let b = ((base % modulus) + modulus) % modulus;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % modulus;
    }
    b = (b * b) % modulus;
    e >>= 1n;
  }
  return result;
}

function leBytesToBigInt(bytes: Uint8Array): bigint {
  let out = 0n;
  for (let i = bytes.length - 1; i >= 0; i -= 1) {
    out = (out << 8n) | BigInt(bytes[i]!);
  }
  return out;
}

function pointAdd(p1: ExtendedPoint, p2: ExtendedPoint): ExtendedPoint {
  const A = modP((p1.y - p1.x) * (p2.y - p2.x));
  const B = modP((p1.y + p1.x) * (p2.y + p2.x));
  const C = modP(modP(p1.t * p2.t) * TWO_D);
  const Dstep = modP(2n * modP(p1.z * p2.z));
  const E = modP(B - A);
  const F = modP(Dstep - C);
  const G = modP(Dstep + C);
  const H = modP(B + A);
  return {
    x: modP(E * F),
    y: modP(G * H),
    z: modP(F * G),
    t: modP(E * H),
  };
}

function scalarMult(point: ExtendedPoint, scalar: bigint): ExtendedPoint {
  let acc = NEUTRAL_POINT;
  let addend = point;
  let s = scalar;
  while (s > 0n) {
    if ((s & 1n) === 1n) {
      acc = pointAdd(acc, addend);
    }
    addend = pointAdd(addend, addend);
    s >>= 1n;
  }
  return acc;
}

function pointsEqual(p1: ExtendedPoint, p2: ExtendedPoint): boolean {
  return (
    modP(p1.x * p2.z) === modP(p2.x * p1.z) &&
    modP(p1.y * p2.z) === modP(p2.y * p1.z)
  );
}

function decodePoint(bytes32: Uint8Array): ExtendedPoint | null {
  if (bytes32.byteLength !== 32) return null;
  const sign = (bytes32[31]! >>> 7) & 1;
  // Never mutate bytes32 (Node Buffers override .slice() as a shared view!)
  const y = leBytesToBigInt(bytes32) & MASK_255;
  // Strict canonical encoding check: reject y >= p
  if (y >= P) return null;

  const y2 = modP(y * y);
  const u = modP(y2 - 1n);
  const v = modP(D * y2 + 1n);

  const v3 = modP(modP(v * v) * v);
  const v7 = modP(modP(v3 * v3) * v);
  let x = modP(modP(u * v3) * modPow(modP(u * v7), EXP_P_MINUS_5_OVER_8, P));

  const vx2 = modP(v * modP(x * x));
  if (vx2 !== u) {
    if (vx2 === modP(-u)) {
      x = modP(x * SQRT_M1);
    } else {
      return null;
    }
  }

  if (x === 0n && sign === 1) {
    return null;
  }
  if ((x & 1n) !== BigInt(sign)) {
    x = P - x;
  }

  return {
    x,
    y,
    z: 1n,
    t: modP(x * y),
  };
}

// Exact 5 y-coordinates (sign bit cleared) of the 8-torsion subgroup E[8] on Twisted Edwards25519.
// Checking these y-coordinates rejects all 8 small-order points (orders 1, 2, 4, 8) as well as the
// two non-canonical (x = 0, sign = 1) encodings of (0, +1) and (0, -1).
const ED25519_SMALL_ORDER_Y_COORDS: ReadonlyArray<Uint8Array> = [
  // y = 0 (order 4, both signs)
  new Uint8Array(32),
  // y = 1 (order 1 identity; sign=1 is non-canonical x=0)
  Uint8Array.from([1, ...new Array<number>(31).fill(0)]),
  // y = P - 1 = 2^255 - 20 (order 2; sign=1 is non-canonical x=0)
  Uint8Array.from([0xec, ...new Array<number>(30).fill(0xff), 0x7f]),
  // order-8 generator y-coordinate (both signs)
  new Uint8Array([
    0x26, 0xe8, 0x95, 0x8f, 0xc2, 0xb2, 0x27, 0xb0,
    0x45, 0xc3, 0xf4, 0x89, 0xf2, 0xef, 0x98, 0xf0,
    0xd5, 0xdf, 0xac, 0x05, 0xd3, 0xc6, 0x33, 0x39,
    0xb1, 0x38, 0x02, 0x88, 0x6d, 0x53, 0xfc, 0x05,
  ]),
  // order-8 conjugate y-coordinate (both signs)
  new Uint8Array([
    0xc7, 0x17, 0x6a, 0x70, 0x3d, 0x4d, 0xd8, 0x4f,
    0xba, 0x3c, 0x0b, 0x76, 0x0d, 0x10, 0x67, 0x0f,
    0x2a, 0x20, 0x53, 0xfa, 0x2c, 0x39, 0xcc, 0xc6,
    0x4e, 0xc7, 0xfd, 0x77, 0x92, 0xac, 0x03, 0x7a,
  ]),
];

function isCanonicalPointY(bytes32: Uint8Array): boolean {
  // Reject non-canonical y >= P = 2^255 - 19 (little-endian: b[0] >= 0xed, b[1..30] === 0xff, (b[31] & 0x7f) === 0x7f).
  if ((bytes32[31]! & 0x7f) === 0x7f && bytes32[0]! >= 0xed) {
    for (let i = 1; i < 31; i += 1) {
      if (bytes32[i] !== 0xff) return true;
    }
    return false;
  }
  return true;
}

function isNonCanonicalZeroXSign(bytes32: Uint8Array): boolean {
  if ((bytes32[31]! & 0x80) === 0) return false;
  // (0, 1) with sign=1
  if (bytes32[0] === 0x01 && bytes32[31] === 0x80) {
    for (let i = 1; i < 31; i += 1) {
      if (bytes32[i] !== 0x00) return false;
    }
    return true;
  }
  // (0, P-1) with sign=1
  if (bytes32[0] === 0xec && bytes32[31] === 0xff) {
    for (let i = 1; i < 31; i += 1) {
      if (bytes32[i] !== 0xff) return false;
    }
    return true;
  }
  return false;
}

function isSmallOrderEd25519Point(bytes32: Uint8Array): boolean {
  const b0 = bytes32[0]!;
  const b31Masked = bytes32[31]! & 0x7f;
  for (const target of ED25519_SMALL_ORDER_Y_COORDS) {
    if (b0 !== target[0] || b31Masked !== target[31]) continue;
    let equal = true;
    for (let i = 1; i < 31; i += 1) {
      if (bytes32[i] !== target[i]) {
        equal = false;
        break;
      }
    }
    if (equal) return true;
  }
  return false;
}

/**
 * Pure-TS RFC 8032 Ed25519 signature verifier. Enforces strict canonical S < L,
 * canonical point encodings (y < p), and rejects small-order (8-torsion) public keys.
 */
export function verifyEd25519RawSignaturePureTs(
  publicKey32: Uint8Array,
  message: string | Uint8Array,
  signature64: Uint8Array,
): boolean {
  if (publicKey32.byteLength !== 32 || signature64.byteLength !== 64) {
    return false;
  }

  const A = decodePoint(publicKey32);
  if (!A) return false;
  // Reject identity / low-order 8-torsion public keys
  if (pointsEqual(scalarMult(A, 8n), NEUTRAL_POINT)) {
    return false;
  }

  const RBytes = signature64.subarray(0, 32);
  const R = decodePoint(RBytes);
  if (!R) return false;

  const S = leBytesToBigInt(signature64.subarray(32, 64));
  if (S < 0n || S >= L) {
    return false;
  }

  const msgBytes = typeof message === 'string' ? UTF8_ENCODER.encode(message) : message;
  const hashInput = new Uint8Array(64 + msgBytes.byteLength);
  hashInput.set(RBytes, 0);
  hashInput.set(publicKey32, 32);
  hashInput.set(msgBytes, 64);

  const k = leBytesToBigInt(sha512BytesPureTs(hashInput)) % L;
  const lhs = scalarMult(BASE_POINT, S);
  const rhs = pointAdd(R, scalarMult(A, k));
  return pointsEqual(lhs, rhs);
}

/**
 * Verifies a raw 64-byte RFC 8032 Ed25519 signature against a 32-byte raw Ed25519
 * public key. Enforces strict canonical S < L, canonical point encodings (y < p),
 * and rejects small-order (8-torsion) public keys. Accelerates via native `node:crypto`
 * on Node.js while preserving identical security invariants and pure-TS browser fallback.
 */
export function verifyEd25519RawSignature(
  publicKey32: Uint8Array,
  message: string | Uint8Array,
  signature64: Uint8Array,
): boolean {
  if (publicKey32.byteLength !== 32 || signature64.byteLength !== 64) {
    return false;
  }

  const nativeCrypto = getNodeCrypto();
  if (nativeCrypto) {
    // OpenSSL accepts some 8-torsion public keys; enforce strict canonical encoding and reject E[8] up front.
    if (!isCanonicalPointY(publicKey32) || isSmallOrderEd25519Point(publicKey32)) {
      return false;
    }
    const rBytes = signature64.subarray(0, 32);
    if (!isCanonicalPointY(rBytes) || isNonCanonicalZeroXSign(rBytes)) {
      return false;
    }
    if (signature64[63]! >= 0x10) {
      const s = leBytesToBigInt(signature64.subarray(32, 64));
      if (s >= L) return false;
    }

    try {
      const spkiDer = new Uint8Array(44);
      spkiDer.set(ED25519_SPKI_DER_PREFIX, 0);
      spkiDer.set(publicKey32, 12);
      const keyObj = nativeCrypto.createPublicKey({
        key: spkiDer,
        format: 'der',
        type: 'spki',
      });
      const msgBytes = typeof message === 'string' ? UTF8_ENCODER.encode(message) : message;
      return nativeCrypto.verify(null, msgBytes, keyObj, signature64);
    } catch {
      return false;
    }
  }

  return verifyEd25519RawSignaturePureTs(publicKey32, message, signature64);
}
