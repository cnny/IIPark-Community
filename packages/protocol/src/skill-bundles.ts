import { z } from 'zod';
import {
  AgentKindSchema,
  IdSchema,
  IsoDateTimeSchema,
  SKILL_SLUG_REGEX,
} from './common.js';
import { getNodeCrypto } from './crypto-native.js';
import {
  extractEd25519RawPublicKeyFromSpkiDer,
  verifyEd25519RawSignature,
} from './ed25519.js';

// ============================================================
// Skill Bundle Constants & Limits
// ============================================================

export const SKILL_BUNDLE_ENTRY_PATH = 'SKILL.md';
export const SKILL_BUNDLE_HASH_PREFIX = 'iipark-skill-bundle-v1';
export const SKILL_MANIFEST_SIGNING_PREFIX = 'iipark-skill-manifest-sig-v2';
export const SKILL_BUNDLE_SIGNING_PREFIX = 'iipark-skill-bundle-sig-v2';
export const SKILL_SIGNING_KEYSET_PREFIX = 'iipark-skill-keyset-sig-v1';

export const SKILL_BUNDLE_MAX_FILES = 100;
export const SKILL_BUNDLE_MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const SKILL_BUNDLE_MAX_TOTAL_BYTES = 10 * 1024 * 1024; // 10 MiB
export const SKILL_BUNDLE_MAX_ZIP_BYTES = 8 * 1024 * 1024; // 8 MiB
export const SKILL_BUNDLE_MAX_ZIP_EXPANSION_RATIO = 20;
export const SKILL_BUNDLE_MAX_PATH_LENGTH = 240;
export const SKILL_BUNDLE_MAX_DEPTH = 6;
export const SKILL_BUNDLE_MAX_REQUIRES = 20;
export const SKILL_BUNDLE_MAX_DEPENDENCY_DEPTH = 8;
export const SKILL_BUNDLE_MAX_EXPANDED_DEPENDENCIES = 50;

export const SKILL_BUNDLE_MODE_REGULAR = 0o644 as const; // 420
export const SKILL_BUNDLE_MODE_EXECUTABLE = 0o755 as const; // 493

export const SKILL_BUNDLE_ALLOWED_TEXT_EXTENSIONS = new Set<string>([
  '.md',
  '.mdx',
  '.txt',
  '.json',
  '.jsonc',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.xml',
  '.csv',
  '.tsv',
  '.sql',
  '.graphql',
  '.gql',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.svg',
  '.jinja',
  '.jinja2',
  '.j2',
  '.hbs',
  '.mustache',
  '.ejs',
  '.tmpl',
  '.tpl',
  '.gitignore',
  '.skillignore',
]);

export const SKILL_BUNDLE_SCRIPT_EXTENSIONS = new Set<string>([
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.ps1',
  '.psm1',
  '.bat',
  '.cmd',
  '.py',
  '.pyw',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.jsx',
  '.tsx',
  '.rb',
  '.pl',
  '.php',
  '.lua',
  '.go',
  '.rs',
  '.awk',
  '.sed',
  '.jq',
  '.makefile',
  '.mk',
  '.dockerfile',
  '.containerfile',
  '.cmake',
  '.gradle',
  '.kts',
  '.nix',
  '.tf',
  '.hcl',
]);

export const SKILL_BUNDLE_ALLOWED_BINARY_EXTENSIONS = new Set<string>([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.pdf',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
]);

export const SKILL_BUNDLE_DENIED_EXTENSIONS = new Set<string>([
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.elf',
  '.dmg',
  '.pkg',
  '.msi',
  '.app',
  '.deb',
  '.rpm',
  '.jar',
  '.class',
  '.pyc',
  '.pyo',
  '.wasm',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.7z',
  '.rar',
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.jks',
  '.kdbx',
]);

export const SKILL_BUNDLE_ALLOWED_BASENAMES = new Set<string>([
  'Makefile',
  'GNUmakefile',
  'Dockerfile',
  'Containerfile',
  'Justfile',
  'Rakefile',
  'Vagrantfile',
  'Tiltfile',
  'Earthfile',
  'Jenkinsfile',
  'Procfile',
  'LICENSE',
  'README',
  'NOTICE',
  '.gitignore',
  '.skillignore',
  '.env.example',
]);

const EXECUTABLE_BUILD_BASENAMES_LOWER = new Set<string>([
  'makefile',
  'gnumakefile',
  'dockerfile',
  'containerfile',
  'justfile',
  'rakefile',
  'vagrantfile',
  'tiltfile',
  'earthfile',
  'jenkinsfile',
  'procfile',
  'cmakelists.txt',
  'taskfile.yml',
  'taskfile.yaml',
  'compose.yml',
  'compose.yaml',
  'docker-compose.yml',
  'docker-compose.yaml',
  'podman-compose.yml',
  'podman-compose.yaml',
]);

const EXECUTABLE_BUILD_BASENAME_PATTERNS: ReadonlyArray<RegExp> = [
  /^(?:docker|container)file(?:\.[a-z0-9._-]+)?$/i,
  /^(?:gnu)?makefile(?:\.[a-z0-9._-]+)?$/i,
  /^(?:docker-|podman-)?compose(?:\.[a-z0-9._-]+)?\.ya?ml$/i,
  /^taskfile(?:\.[a-z0-9._-]+)?\.ya?ml$/i,
  /^build\.(?:gradle(?:\.kts)?|sbt|xml|sh|py|js|ts|mjs|cjs)$/i,
];

export function isExecutableBuildFilename(basename: string): boolean {
  const lower = basename.toLowerCase();
  if (EXECUTABLE_BUILD_BASENAMES_LOWER.has(lower)) {
    return true;
  }
  return EXECUTABLE_BUILD_BASENAME_PATTERNS.some((pattern) => pattern.test(basename));
}

export const SKILL_BUNDLE_RESERVED_FILENAMES = new Set<string>([
  '.iipark-managed.json',
  '.iipark-skill.json',
  'skill.md.disabled',
]);

export const SKILL_BUNDLE_FORBIDDEN_SEGMENTS = new Set<string>([
  '.git',
  'node_modules',
  '__macosx',
]);

export const SKILL_BUNDLE_DEFAULT_IGNORES: ReadonlyArray<string> = [
  '.git/',
  'node_modules/',
  '.DS_Store',
  'Thumbs.db',
  '__MACOSX/',
  '__pycache__/',
  '*.pyc',
  '*.pyo',
  '.venv/',
  '.iipark-managed.json',
  '.iipark-skill.json',
  'SKILL.md.disabled',
];

const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  '.md': 'text/markdown',
  '.mdx': 'text/markdown',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.jsonc': 'application/json',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.toml': 'application/toml',
  '.xml': 'application/xml',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.sql': 'application/sql',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.scss': 'text/x-scss',
  '.svg': 'image/svg+xml',
  '.sh': 'text/x-shellscript',
  '.bash': 'text/x-shellscript',
  '.zsh': 'text/x-shellscript',
  '.fish': 'text/x-shellscript',
  '.ps1': 'text/x-powershell',
  '.py': 'text/x-python',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.ts': 'text/typescript',
  '.mts': 'text/typescript',
  '.cts': 'text/typescript',
  '.jsx': 'text/jsx',
  '.tsx': 'text/tsx',
  '.rb': 'text/x-ruby',
  '.php': 'text/x-php',
  '.go': 'text/x-go',
  '.rs': 'text/x-rust',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

// ============================================================
// Schemas & Types
// ============================================================

export const SKILL_VERSION_CONSTRAINT_RE =
  /^(?:\*|latest|(?:>=|<=|>|<|=|\^)?v?[1-9]\d*(?:\.\d+){0,2})$/i;

export const Sha256HexSchema = z.string().regex(/^[a-f0-9]{64}$/);
export type Sha256Hex = z.infer<typeof Sha256HexSchema>;

export const SkillBundleFileModeSchema = z.union([
  z.literal(SKILL_BUNDLE_MODE_REGULAR),
  z.literal(SKILL_BUNDLE_MODE_EXECUTABLE),
]);
export type SkillBundleFileMode = z.infer<typeof SkillBundleFileModeSchema>;

export const SkillBundleFileSchema = z.object({
  path: z.string().min(1).max(SKILL_BUNDLE_MAX_PATH_LENGTH),
  sha256: Sha256HexSchema,
  size: z.number().int().nonnegative().max(SKILL_BUNDLE_MAX_FILE_BYTES),
  mode: SkillBundleFileModeSchema.default(SKILL_BUNDLE_MODE_REGULAR),
  isExecutable: z.boolean().default(false),
  isScript: z.boolean().optional(),
  mimeType: z.string().min(1).max(120).optional(),
});
export type SkillBundleFile = z.infer<typeof SkillBundleFileSchema>;

export const SkillBundleFileInputSchema = z
  .object({
    path: z.string().min(1).max(SKILL_BUNDLE_MAX_PATH_LENGTH),
    sha256: Sha256HexSchema.optional(),
    contentText: z.string().optional(),
    contentBase64: z.string().optional(),
    mode: SkillBundleFileModeSchema.optional(),
    isExecutable: z.boolean().optional(),
    mimeType: z.string().min(1).max(120).optional(),
  })
  .refine(
    (item) =>
      item.sha256 !== undefined ||
      item.contentText !== undefined ||
      item.contentBase64 !== undefined,
    {
      message: 'Each bundle file must specify sha256, contentText, or contentBase64',
    },
  );
export type SkillBundleFileInput = z.infer<typeof SkillBundleFileInputSchema>;

export const SkillSubSkillInfoSchema = z.object({
  path: z.string().min(1).max(SKILL_BUNDLE_MAX_PATH_LENGTH),
  slug: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  description: z.string().max(600).optional(),
});
export type SkillSubSkillInfo = z.infer<typeof SkillSubSkillInfoSchema>;

export const SkillDependencySpecSchema = z.object({
  slug: z.string().regex(SKILL_SLUG_REGEX),
  constraint: z.string().min(1).max(40).regex(SKILL_VERSION_CONSTRAINT_RE).optional(),
  raw: z.string().min(1).max(160),
});
export type SkillDependencySpec = z.infer<typeof SkillDependencySpecSchema>;

export const SkillSyncPolicyModeSchema = z.enum(['inherit', 'full', 'docs_only']);
export type SkillSyncPolicyMode = z.infer<typeof SkillSyncPolicyModeSchema>;

export const TeamSkillSyncModeSchema = z.enum(['full', 'docs_only']);
export type TeamSkillSyncMode = z.infer<typeof TeamSkillSyncModeSchema>;

export const SkillSigningPublicKeySchema = z.object({
  keyId: z.string().min(4).max(128),
  algorithm: z.literal('ed25519'),
  publicKeyPem: z.string().min(1),
  createdAt: IsoDateTimeSchema,
  active: z.boolean().default(true),
});
export type SkillSigningPublicKey = z.infer<typeof SkillSigningPublicKeySchema>;

export const SkillManifestSignatureSchema = z.object({
  algorithm: z.literal('ed25519'),
  keyId: z.string().min(4).max(128),
  value: z.string().min(1),
  signedAt: IsoDateTimeSchema,
});
export type SkillManifestSignature = z.infer<typeof SkillManifestSignatureSchema>;

export const SkillBlobCheckRequestSchema = z.object({
  teamId: IdSchema.optional(),
  hashes: z.array(Sha256HexSchema).min(1).max(200),
});
export type SkillBlobCheckRequest = z.infer<typeof SkillBlobCheckRequestSchema>;

export const SkillBlobCheckResponseSchema = z.object({
  existing: z.array(Sha256HexSchema),
  missing: z.array(Sha256HexSchema),
});
export type SkillBlobCheckResponse = z.infer<typeof SkillBlobCheckResponseSchema>;

export const SkillBlobUploadResponseSchema = z.object({
  sha256: Sha256HexSchema,
  size: z.number().int().nonnegative(),
  isText: z.boolean(),
  mimeType: z.string().nullable().optional(),
  created: z.boolean(),
});
export type SkillBlobUploadResponse = z.infer<typeof SkillBlobUploadResponseSchema>;

export const SkillBlobBatchRequestSchema = z.object({
  version: z.number().int().positive().optional(),
  hashes: z.array(Sha256HexSchema).min(1).max(50),
});
export type SkillBlobBatchRequest = z.infer<typeof SkillBlobBatchRequestSchema>;

export const SkillBlobBatchItemSchema = z.object({
  sha256: Sha256HexSchema,
  size: z.number().int().nonnegative(),
  contentBase64: z.string(),
});
export type SkillBlobBatchItem = z.infer<typeof SkillBlobBatchItemSchema>;

export const SkillBlobBatchResponseSchema = z.object({
  blobs: z.record(Sha256HexSchema, SkillBlobBatchItemSchema),
});
export type SkillBlobBatchResponse = z.infer<typeof SkillBlobBatchResponseSchema>;

export const SkillSigningKeyRotationStatementSchema = z.object({
  teamId: IdSchema.optional(),
  keysetVersion: z.number().int().positive(),
  issuedAt: IsoDateTimeSchema,
  expiresAt: IsoDateTimeSchema,
  keys: z.array(SkillSigningPublicKeySchema).min(1),
  revokedKeyIds: z.array(z.string().min(4).max(128)).default([]),
});
export type SkillSigningKeyRotationStatement = z.infer<
  typeof SkillSigningKeyRotationStatementSchema
>;

export const SignedSkillKeyRotationSchema = z.object({
  statement: SkillSigningKeyRotationStatementSchema,
  signature: SkillManifestSignatureSchema,
});
export type SignedSkillKeyRotation = z.infer<typeof SignedSkillKeyRotationSchema>;

export const SkillSigningKeysResponseSchema = z.object({
  keys: z.array(SkillSigningPublicKeySchema),
  rotation: SignedSkillKeyRotationSchema.nullable().optional(),
});
export type SkillSigningKeysResponse = z.infer<typeof SkillSigningKeysResponseSchema>;

export const SkillBundlePayloadSchema = z.object({
  skillId: IdSchema,
  slug: z.string().regex(SKILL_SLUG_REGEX),
  name: z.string().min(1),
  description: z.string(),
  scope: z.enum(['team', 'private']).optional(),
  departmentId: IdSchema.nullish(),
  version: z.number().int().positive(),
  entry: z.literal(SKILL_BUNDLE_ENTRY_PATH).default(SKILL_BUNDLE_ENTRY_PATH),
  content: z.string(),
  contentHash: z.string().min(1),
  bundleHash: Sha256HexSchema,
  files: z.array(SkillBundleFileSchema).min(1),
  fileCount: z.number().int().positive(),
  totalSize: z.number().int().nonnegative(),
  containsScripts: z.boolean().default(false),
  scriptCount: z.number().int().nonnegative().default(0),
  subSkills: z.array(SkillSubSkillInfoSchema).default([]),
  requires: z.array(SkillDependencySpecSchema).default([]),
  effectiveDocsOnly: z.boolean().default(false),
  enforcementMode: z.enum(['optional', 'mandatory']),
  targetAgents: z.array(AgentKindSchema),
  status: z.enum(['active', 'deprecated', 'archived']),
  signature: SkillManifestSignatureSchema.nullable().optional(),
  updatedAt: IsoDateTimeSchema,
});
export type SkillBundlePayload = z.infer<typeof SkillBundlePayloadSchema>;

export const SkillBundleFileDiffStatusSchema = z.enum([
  'added',
  'removed',
  'modified',
  'unchanged',
]);
export type SkillBundleFileDiffStatus = z.infer<
  typeof SkillBundleFileDiffStatusSchema
>;

export const SkillBundleFileDiffSchema = z.object({
  path: z.string().min(1),
  status: SkillBundleFileDiffStatusSchema,
  isScript: z.boolean(),
  isBinary: z.boolean(),
  isSubSkill: z.boolean(),
  oldSha256: Sha256HexSchema.nullable().optional(),
  newSha256: Sha256HexSchema.nullable().optional(),
  oldSize: z.number().int().nonnegative().nullable().optional(),
  newSize: z.number().int().nonnegative().nullable().optional(),
  oldMode: SkillBundleFileModeSchema.nullable().optional(),
  newMode: SkillBundleFileModeSchema.nullable().optional(),
  modeChanged: z.boolean().default(false),
  unifiedDiff: z.string().nullable().optional(),
  truncated: z.boolean().optional(),
});
export type SkillBundleFileDiff = z.infer<typeof SkillBundleFileDiffSchema>;

export const SkillBundleDiffResponseSchema = z.object({
  skillId: IdSchema,
  slug: z.string().regex(SKILL_SLUG_REGEX),
  fromVersion: z.number().int().nonnegative(),
  toVersion: z.number().int().positive(),
  fromBundleHash: z.string().nullable().optional(),
  toBundleHash: z.string().min(1),
  addedCount: z.number().int().nonnegative(),
  removedCount: z.number().int().nonnegative(),
  modifiedCount: z.number().int().nonnegative(),
  unchangedCount: z.number().int().nonnegative(),
  modeChangedCount: z.number().int().nonnegative(),
  scriptsChanged: z.boolean(),
  files: z.array(SkillBundleFileDiffSchema),
});
export type SkillBundleDiffResponse = z.infer<
  typeof SkillBundleDiffResponseSchema
>;

export const SkillBundleValidationIssueCodeSchema = z.enum([
  'empty_path',
  'absolute_path',
  'backslash_forbidden',
  'control_char_forbidden',
  'windows_forbidden_char',
  'path_traversal',
  'invalid_segment',
  'windows_reserved_name',
  'reserved_path',
  'path_too_long',
  'path_too_deep',
  'duplicate_path',
  'path_prefix_collision',
  'extension_not_allowed',
  'binary_executable_forbidden',
  'mode_executable_mismatch',
  'file_too_large',
  'too_many_files',
  'bundle_too_large',
  'missing_root_skill_md',
  'invalid_sha256',
]);
export type SkillBundleValidationIssueCode = z.infer<
  typeof SkillBundleValidationIssueCodeSchema
>;

export const SkillBundleValidationIssueSchema = z.object({
  code: SkillBundleValidationIssueCodeSchema,
  path: z.string().optional(),
  message: z.string(),
});
export type SkillBundleValidationIssue = z.infer<
  typeof SkillBundleValidationIssueSchema
>;

export const SkillBundleValidationResultSchema = z.object({
  valid: z.boolean(),
  issues: z.array(SkillBundleValidationIssueSchema),
  totalSize: z.number().int().nonnegative(),
  fileCount: z.number().int().nonnegative(),
  containsScripts: z.boolean(),
  scriptCount: z.number().int().nonnegative(),
});
export type SkillBundleValidationResult = z.infer<
  typeof SkillBundleValidationResultSchema
>;

export const SkillBundleInspectZipResponseSchema = z.object({
  files: z.array(SkillBundleFileSchema),
  fileContents: z.record(z.string(), z.string()),
  binaryContentsBase64: z.record(z.string(), z.string()).optional(),
  bundleHash: Sha256HexSchema,
  fileCount: z.number().int().nonnegative(),
  totalSize: z.number().int().nonnegative(),
  containsScripts: z.boolean(),
  scriptCount: z.number().int().nonnegative(),
  subSkills: z.array(SkillSubSkillInfoSchema),
  requires: z.array(SkillDependencySpecSchema),
  validation: SkillBundleValidationResultSchema,
});
export type SkillBundleInspectZipResponse = z.infer<
  typeof SkillBundleInspectZipResponseSchema
>;

// ============================================================
// Pure Browser+Node SHA-256 (FIPS 180-4, zero Node imports)
// ============================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const UTF8_ENCODER = new TextEncoder();

export function utf8ByteLength(input: string): number {
  return UTF8_ENCODER.encode(input).byteLength;
}

/**
 * Pure-TS FIPS 180-4 SHA-256 returning a 64-char lowercase hex string.
 * Used as the universal fallback in browsers and Electron renderers.
 */
export function sha256HexPureTs(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? UTF8_ENCODER.encode(input) : input;
  const byteLen = bytes.byteLength;
  const paddedLen = (((byteLen + 9) + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[byteLen] = 0x80;

  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const bitLen = byteLen * 8;
  const hiBits = Math.floor(bitLen / 0x100000000);
  const loBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, hiBits, false);
  view.setUint32(paddedLen - 4, loBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const s0 =
        ((w15 >>> 7) | (w15 << 25)) ^
        ((w15 >>> 18) | (w15 << 14)) ^
        (w15 >>> 3);
      const w2 = w[i - 2]!;
      const s1 =
        ((w2 >>> 17) | (w2 << 15)) ^
        ((w2 >>> 19) | (w2 << 13)) ^
        (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 =
        ((e >>> 6) | (e << 26)) ^
        ((e >>> 11) | (e << 21)) ^
        ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 =
        ((a >>> 2) | (a << 30)) ^
        ((a >>> 13) | (a << 19)) ^
        ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Synchronous FIPS 180-4 SHA-256 returning a 64-char lowercase hex string.
 * Delegates to native `node:crypto` on Node.js and falls back to `sha256HexPureTs`
 * in browsers and Electron renderers.
 */
export function sha256Hex(input: string | Uint8Array): string {
  const nativeCrypto = getNodeCrypto();
  if (nativeCrypto) {
    const hash = nativeCrypto.createHash('sha256');
    return (typeof input === 'string' ? hash.update(input, 'utf8') : hash.update(input)).digest('hex');
  }
  return sha256HexPureTs(input);
}

// ============================================================
// Path Normalization, Validation & File Classification
// ============================================================

const CONTROL_CHAR_RE =
  /[\x00-\x1f\x7f\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/u;
const WINDOWS_DRIVE_RE = /^[A-Za-z]:/;
const WINDOWS_FORBIDDEN_CHAR_RE = /[:*?"<>|]/;
const WINDOWS_RESERVED_NAME_RE =
  /^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(?:\..*)?$/i;

export type BundlePathValidationResult =
  | { ok: true; path: string }
  | { ok: false; code: SkillBundleValidationIssueCode; message: string };

/**
 * Strictly validates and normalizes a POSIX relative file path inside a Skill Bundle.
 * Rejects absolute paths, backslashes, `..`/`.` traversal, control chars,
 * Windows reserved device names, and IIPark/VCS reserved metadata paths.
 */
export function normalizeBundleFilePath(rawPath: string): BundlePathValidationResult {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    return { ok: false, code: 'empty_path', message: 'Bundle file path must not be empty' };
  }
  if (CONTROL_CHAR_RE.test(rawPath)) {
    return {
      ok: false,
      code: 'control_char_forbidden',
      message: 'Bundle file path must not contain control characters or NUL bytes',
    };
  }
  if (rawPath.includes('\\')) {
    return {
      ok: false,
      code: 'backslash_forbidden',
      message: `Bundle file path "${rawPath}" must use POSIX forward slashes (backslashes forbidden)`,
    };
  }
  if (rawPath.startsWith('/') || WINDOWS_DRIVE_RE.test(rawPath)) {
    return {
      ok: false,
      code: 'absolute_path',
      message: `Bundle file path "${rawPath}" must be relative`,
    };
  }
  if (WINDOWS_FORBIDDEN_CHAR_RE.test(rawPath)) {
    return {
      ok: false,
      code: 'windows_forbidden_char',
      message: `Bundle file path "${rawPath}" contains characters forbidden on Windows filesystems (: * ? " < > |)`,
    };
  }
  if (rawPath.endsWith('/')) {
    return {
      ok: false,
      code: 'invalid_segment',
      message: `Bundle file path "${rawPath}" must refer to a file, not a directory`,
    };
  }
  if (rawPath.length > SKILL_BUNDLE_MAX_PATH_LENGTH) {
    return {
      ok: false,
      code: 'path_too_long',
      message: `Bundle file path exceeds maximum length of ${SKILL_BUNDLE_MAX_PATH_LENGTH} characters`,
    };
  }

  const segments = rawPath.split('/');
  if (segments.length > SKILL_BUNDLE_MAX_DEPTH) {
    return {
      ok: false,
      code: 'path_too_deep',
      message: `Bundle file path "${rawPath}" exceeds maximum nesting depth of ${SKILL_BUNDLE_MAX_DEPTH}`,
    };
  }

  for (const segment of segments) {
    if (segment.length === 0) {
      return {
        ok: false,
        code: 'invalid_segment',
        message: `Bundle file path "${rawPath}" contains an empty path segment`,
      };
    }
    if (segment === '.' || segment === '..') {
      return {
        ok: false,
        code: 'path_traversal',
        message: `Bundle file path "${rawPath}" must not contain "." or ".." segments`,
      };
    }
    if (segment !== segment.trim() || segment.endsWith('.')) {
      return {
        ok: false,
        code: 'invalid_segment',
        message: `Bundle file path "${rawPath}" contains a segment with leading/trailing whitespace or trailing dot`,
      };
    }
    if (WINDOWS_RESERVED_NAME_RE.test(segment)) {
      return {
        ok: false,
        code: 'windows_reserved_name',
        message: `Bundle file path "${rawPath}" uses a Windows reserved device name "${segment}"`,
      };
    }
    if (SKILL_BUNDLE_FORBIDDEN_SEGMENTS.has(segment.toLowerCase())) {
      return {
        ok: false,
        code: 'reserved_path',
        message: `Bundle file path "${rawPath}" uses a forbidden directory segment "${segment}"`,
      };
    }
  }

  const basename = segments[segments.length - 1]!;
  if (SKILL_BUNDLE_RESERVED_FILENAMES.has(basename.toLowerCase())) {
    return {
      ok: false,
      code: 'reserved_path',
      message: `Bundle file path "${rawPath}" conflicts with a reserved IIPark metadata filename`,
    };
  }

  return { ok: true, path: segments.join('/') };
}

export function isValidBundleFilePath(rawPath: string): boolean {
  return normalizeBundleFilePath(rawPath).ok;
}

function getBasename(normalizedPath: string): string {
  const idx = normalizedPath.lastIndexOf('/');
  return idx === -1 ? normalizedPath : normalizedPath.slice(idx + 1);
}

function getLowerExtension(normalizedPath: string): string {
  const base = getBasename(normalizedPath);
  const lower = base.toLowerCase();
  if (lower.endsWith('.env.example')) return '.env.example';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0) {
    // Leading-dot filenames like `.gitignore` or `.skillignore`
    if (dotIdx === 0 && base.length > 1) return lower;
    return '';
  }
  return base.slice(dotIdx).toLowerCase();
}

export function isUnderScriptDirectory(normalizedPath: string): boolean {
  const segments = normalizedPath.split('/');
  // Match `scripts/...`, `bin/...`, or nested `<subpath>/scripts/...`, `<subpath>/bin/...`
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i]!.toLowerCase();
    if (seg === 'scripts' || seg === 'bin') return true;
  }
  return false;
}

export function isEmbeddedSubSkillPath(normalizedPath: string): boolean {
  if (normalizedPath === SKILL_BUNDLE_ENTRY_PATH) return false;
  return normalizedPath.endsWith(`/${SKILL_BUNDLE_ENTRY_PATH}`);
}

export interface BundleExtensionClassification {
  allowed: boolean;
  kind: 'text' | 'script' | 'binary' | 'denied';
  mimeType?: string;
  reason?: string;
}

export function isExtensionAllowedForSkillBundle(
  normalizedPath: string,
  options?: { hasShebang?: boolean },
): BundleExtensionClassification {
  const base = getBasename(normalizedPath);
  const ext = getLowerExtension(normalizedPath);

  if (ext && SKILL_BUNDLE_DENIED_EXTENSIONS.has(ext)) {
    return {
      allowed: false,
      kind: 'denied',
      reason: `File extension "${ext}" is forbidden in Skill Bundles`,
    };
  }

  // Classify container/compose/build scripts (Dockerfile, Containerfile, docker-compose, Makefile, etc.)
  // as executable/high-risk ('script') rather than benign 'text' so docs_only strips them and review triggers.
  if (isExecutableBuildFilename(base)) {
    return {
      allowed: true,
      kind: 'script',
      mimeType: EXTENSION_MIME_MAP[ext] ?? 'text/plain',
    };
  }

  if (SKILL_BUNDLE_ALLOWED_BASENAMES.has(base)) {
    return {
      allowed: true,
      kind: 'text',
      mimeType: 'text/plain',
    };
  }

  if (ext === '.env.example') {
    return { allowed: true, kind: 'text', mimeType: 'text/plain' };
  }

  if (ext && SKILL_BUNDLE_SCRIPT_EXTENSIONS.has(ext)) {
    return {
      allowed: true,
      kind: 'script',
      mimeType: EXTENSION_MIME_MAP[ext] ?? 'text/plain',
    };
  }

  if (ext && SKILL_BUNDLE_ALLOWED_TEXT_EXTENSIONS.has(ext)) {
    return {
      allowed: true,
      kind: 'text',
      mimeType: EXTENSION_MIME_MAP[ext] ?? 'text/plain',
    };
  }

  if (ext && SKILL_BUNDLE_ALLOWED_BINARY_EXTENSIONS.has(ext)) {
    return {
      allowed: true,
      kind: 'binary',
      mimeType: EXTENSION_MIME_MAP[ext] ?? 'application/octet-stream',
    };
  }

  // Allow extensionless UTF-8 scripts inside scripts/ or bin/ when they carry a #! shebang
  if (!ext && options?.hasShebang && isUnderScriptDirectory(normalizedPath)) {
    return {
      allowed: true,
      kind: 'script',
      mimeType: 'text/x-shellscript',
    };
  }

  return {
    allowed: false,
    kind: 'denied',
    reason: ext
      ? `File extension "${ext}" is not in the Skill Bundle allowlist`
      : `Extensionless file "${normalizedPath}" is not allowed (only allowlisted filenames or scripts/ files with #! shebang)`,
  };
}

/**
 * Determines whether a file in a Skill Bundle should be classified as a script/executable
 * for security approval, script counting, and docs-only policy stripping.
 */
export function isScriptBundleFile(
  file: { path: string; mode?: number; isExecutable?: boolean; isScript?: boolean },
  contentPrefix?: string,
): boolean {
  if (file.isScript === true) {
    return true;
  }
  if (file.isExecutable === true || file.mode === SKILL_BUNDLE_MODE_EXECUTABLE) {
    return true;
  }
  if (isUnderScriptDirectory(file.path)) {
    return true;
  }
  const hasShebang = typeof contentPrefix === 'string' && contentPrefix.startsWith('#!');
  if (hasShebang) {
    return true;
  }
  const cls = isExtensionAllowedForSkillBundle(file.path, { hasShebang });
  return cls.kind === 'script';
}

// ============================================================
// Deterministic Bundle Hashing & Legacy 1-File Compatibility
// ============================================================

function compareCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Computes the deterministic SHA-256 hash of a Skill Bundle's file table.
 * Independent of input ordering; sensitive to path, content sha256, size, and POSIX mode.
 */
export function computeBundleHash(
  files: ReadonlyArray<Pick<SkillBundleFile, 'path' | 'sha256' | 'size' | 'mode'>>,
): string {
  const sorted = [...files].sort((a, b) => compareCodePoint(a.path, b.path));
  const lines: string[] = [SKILL_BUNDLE_HASH_PREFIX];
  for (const file of sorted) {
    const modeOctal = (file.mode ?? SKILL_BUNDLE_MODE_REGULAR).toString(8);
    lines.push(`${file.path}\0${file.sha256.toLowerCase()}\0${file.size}\0${modeOctal}`);
  }
  return sha256Hex(`${lines.join('\n')}\n`);
}

/**
 * Synthesizes a canonical 1-file Skill Bundle view for legacy single-SKILL.md entries.
 */
export function createLegacySingleFileBundle(
  content: string,
  contentHash?: string,
): { files: [SkillBundleFile]; bundleHash: string; totalSize: number } {
  const bytes = UTF8_ENCODER.encode(content);
  const normalizedHash = contentHash
    ? contentHash.trim().replace(/^sha256:/i, '').toLowerCase()
    : sha256Hex(bytes);
  const file: SkillBundleFile = {
    path: SKILL_BUNDLE_ENTRY_PATH,
    sha256: normalizedHash,
    size: bytes.byteLength,
    mode: SKILL_BUNDLE_MODE_REGULAR,
    isExecutable: false,
    mimeType: 'text/markdown',
  };
  return {
    files: [file],
    bundleHash: computeBundleHash([file]),
    totalSize: bytes.byteLength,
  };
}

// ============================================================
// Bundle Manifest Validation & Docs-Only Policy Filtering
// ============================================================

export function validateSkillBundleManifest(
  files: ReadonlyArray<SkillBundleFile>,
  options?: {
    requireRootSkillMd?: boolean;
    shebangPaths?: ReadonlySet<string>;
  },
): SkillBundleValidationResult {
  const issues: SkillBundleValidationIssue[] = [];
  const requireRootSkillMd = options?.requireRootSkillMd ?? true;
  const shebangPaths = options?.shebangPaths;
  const seenLowerPaths = new Map<string, string>();
  const dirPrefixes = new Map<string, string>();

  let totalSize = 0;
  let scriptCount = 0;
  let hasRootSkillMd = false;

  if (files.length > SKILL_BUNDLE_MAX_FILES) {
    issues.push({
      code: 'too_many_files',
      message: `Bundle contains ${files.length} files, exceeding the limit of ${SKILL_BUNDLE_MAX_FILES}`,
    });
  }

  for (const file of files) {
    const pathCheck = normalizeBundleFilePath(file.path);
    if (!pathCheck.ok) {
      issues.push({
        code: pathCheck.code,
        path: file.path,
        message: pathCheck.message,
      });
      continue;
    }
    const normalizedPath = pathCheck.path;

    // Normalize Unicode to NFC + lowercase so macOS/APFS NFD vs NFC equivalents and case variants collide cleanly
    const canonicalPath = normalizedPath.normalize('NFC').toLowerCase();
    const existing = seenLowerPaths.get(canonicalPath);
    if (existing !== undefined) {
      issues.push({
        code: 'duplicate_path',
        path: normalizedPath,
        message: `Duplicate, Unicode-equivalent, or case-colliding bundle path "${normalizedPath}" (conflicts with "${existing}")`,
      });
    } else {
      seenLowerPaths.set(canonicalPath, normalizedPath);
    }

    const segments = canonicalPath.split('/');
    for (let i = 1; i < segments.length; i += 1) {
      const prefix = segments.slice(0, i).join('/');
      if (!dirPrefixes.has(prefix)) {
        dirPrefixes.set(prefix, normalizedPath);
      }
    }

    if (normalizedPath === SKILL_BUNDLE_ENTRY_PATH) {
      hasRootSkillMd = true;
    }

    if (!Sha256HexSchema.safeParse(file.sha256).success) {
      issues.push({
        code: 'invalid_sha256',
        path: normalizedPath,
        message: `Invalid SHA-256 hex digest for "${normalizedPath}"`,
      });
    }

    if (!Number.isInteger(file.size) || file.size < 0 || file.size > SKILL_BUNDLE_MAX_FILE_BYTES) {
      issues.push({
        code: 'file_too_large',
        path: normalizedPath,
        message: `File "${normalizedPath}" size (${file.size} bytes) exceeds limit of ${SKILL_BUNDLE_MAX_FILE_BYTES} bytes`,
      });
    } else {
      totalSize += file.size;
    }

    const expectedExecutable = file.mode === SKILL_BUNDLE_MODE_EXECUTABLE;
    if (file.isExecutable !== expectedExecutable) {
      issues.push({
        code: 'mode_executable_mismatch',
        path: normalizedPath,
        message: `File "${normalizedPath}" has mismatched mode (${file.mode.toString(8)}) and isExecutable (${file.isExecutable})`,
      });
    }

    const hasShebang = Boolean(
      shebangPaths?.has(normalizedPath) ||
        (isUnderScriptDirectory(normalizedPath) &&
          (expectedExecutable || file.isScript === true)),
    );
    const extCls = isExtensionAllowedForSkillBundle(normalizedPath, {
      hasShebang,
    });
    if (!extCls.allowed) {
      issues.push({
        code: 'extension_not_allowed',
        path: normalizedPath,
        message: extCls.reason ?? `Extension not allowed for "${normalizedPath}"`,
      });
    } else if (extCls.kind === 'binary' && (expectedExecutable || file.isExecutable)) {
      issues.push({
        code: 'binary_executable_forbidden',
        path: normalizedPath,
        message: `Static binary asset "${normalizedPath}" must not be executable (mode must be 0644)`,
      });
    }

    if (
      isScriptBundleFile({
        path: normalizedPath,
        mode: file.mode,
        isExecutable: file.isExecutable,
        isScript: file.isScript === true || Boolean(shebangPaths?.has(normalizedPath)),
      })
    ) {
      scriptCount += 1;
    }
  }

  for (const [lowerFile, originalFile] of seenLowerPaths) {
    const childPath = dirPrefixes.get(lowerFile);
    if (childPath !== undefined) {
      issues.push({
        code: 'path_prefix_collision',
        path: originalFile,
        message: `Bundle file "${originalFile}" collides with directory prefix of "${childPath}"`,
      });
    }
  }

  if (totalSize > SKILL_BUNDLE_MAX_TOTAL_BYTES) {
    issues.push({
      code: 'bundle_too_large',
      message: `Total bundle size (${totalSize} bytes) exceeds limit of ${SKILL_BUNDLE_MAX_TOTAL_BYTES} bytes`,
    });
  }

  if (requireRootSkillMd && !hasRootSkillMd) {
    issues.push({
      code: 'missing_root_skill_md',
      path: SKILL_BUNDLE_ENTRY_PATH,
      message: `Skill Bundle must contain a root "${SKILL_BUNDLE_ENTRY_PATH}" file`,
    });
  }

  return {
    valid: issues.length === 0,
    issues,
    totalSize,
    fileCount: files.length,
    containsScripts: scriptCount > 0,
    scriptCount,
  };
}

/**
 * Strips scripts/ and executable files for Docs-Only sync policy and recomputes
 * the effective bundleHash and totalSize.
 */
export function filterDocsOnlyBundleFiles<
  T extends Pick<SkillBundleFile, 'path' | 'sha256' | 'size' | 'mode' | 'isExecutable' | 'isScript'>,
>(
  files: ReadonlyArray<T>,
): {
  files: T[];
  strippedPaths: string[];
  bundleHash: string;
  totalSize: number;
} {
  const kept: T[] = [];
  const strippedPaths: string[] = [];
  let totalSize = 0;

  for (const file of files) {
    if (isScriptBundleFile(file)) {
      strippedPaths.push(file.path);
    } else {
      kept.push(file);
      totalSize += file.size;
    }
  }

  return {
    files: kept,
    strippedPaths,
    bundleHash: computeBundleHash(kept),
    totalSize,
  };
}

// ============================================================
// .skillignore Matching (Gitignore-style, linear Thompson NFA)
// ============================================================

type GlobNfaStep =
  | { kind: 'literal'; ch: string }
  | { kind: 'qmark' }
  | { kind: 'star' }
  | { kind: 'globstar' }
  | { kind: 'split'; target: number };

type GlobMatchMode = 'exact' | 'any_ancestor' | 'strict_ancestor';

interface CompiledGlobMatcher {
  steps: ReadonlyArray<GlobNfaStep>;
  test(text: string, mode?: GlobMatchMode): boolean;
}

interface CompiledIgnoreRule {
  negated: boolean;
  directoryOnly: boolean;
  anchored: boolean;
  hasSlash: boolean;
  matcher: CompiledGlobMatcher;
}

function appendGlobstarSlash(steps: GlobNfaStep[]): void {
  // Collapse redundant adjacent `**/` prefixes
  const n = steps.length;
  if (
    n >= 3 &&
    steps[n - 3]?.kind === 'split' &&
    steps[n - 2]?.kind === 'globstar' &&
    steps[n - 1]?.kind === 'literal' &&
    (steps[n - 1] as { kind: 'literal'; ch: string }).ch === '/'
  ) {
    return;
  }
  const splitIdx = steps.length;
  steps.push({ kind: 'split', target: splitIdx + 3 });
  steps.push({ kind: 'globstar' });
  steps.push({ kind: 'literal', ch: '/' });
}

function compileLinearGlob(pattern: string, prefixDirBoundary: boolean): CompiledGlobMatcher {
  const steps: GlobNfaStep[] = [];
  if (prefixDirBoundary) {
    appendGlobstarSlash(steps);
  }

  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        const atSegmentStart = i === 0 || pattern[i - 1] === '/';
        while (pattern[i + 1] === '*') i += 1;
        if (atSegmentStart && pattern[i + 1] === '/') {
          appendGlobstarSlash(steps);
          i += 2;
          continue;
        }
        if (steps[steps.length - 1]?.kind !== 'globstar') {
          steps.push({ kind: 'globstar' });
        }
        i += 1;
        continue;
      }
      if (
        steps[steps.length - 1]?.kind !== 'star' &&
        steps[steps.length - 1]?.kind !== 'globstar'
      ) {
        steps.push({ kind: 'star' });
      }
      i += 1;
      continue;
    }
    if (ch === '?') {
      steps.push({ kind: 'qmark' });
      i += 1;
      continue;
    }
    steps.push({ kind: 'literal', ch });
    i += 1;
  }

  const numStates = steps.length + 1;
  const acceptState = steps.length;

  const closeEpsilon = (states: Uint8Array): void => {
    // All epsilon transitions strictly increase state index, so one forward pass suffices.
    for (let s = 0; s < acceptState; s += 1) {
      if (!states[s]) continue;
      const step = steps[s]!;
      if (step.kind === 'split') {
        states[s + 1] = 1;
        states[step.target] = 1;
      } else if (step.kind === 'star' || step.kind === 'globstar') {
        states[s + 1] = 1;
      }
    }
  };

  const bufA = new Uint8Array(numStates);
  const bufB = new Uint8Array(numStates);

  return {
    steps,
    test(text: string, mode: GlobMatchMode = 'exact'): boolean {
      let current = bufA;
      let next = bufB;
      current.fill(0);
      current[0] = 1;
      closeEpsilon(current);

      for (let ti = 0; ti < text.length; ti += 1) {
        const ch = text[ti]!;
        // Single-pass ancestor directory check right before consuming a `/` boundary
        if (ch === '/' && mode !== 'exact' && current[acceptState] === 1) {
          return true;
        }
        next.fill(0);
        let anyActive = false;

        for (let s = 0; s < acceptState; s += 1) {
          if (!current[s]) continue;
          const step = steps[s]!;
          if (step.kind === 'literal') {
            if (ch === step.ch) {
              next[s + 1] = 1;
              anyActive = true;
            }
          } else if (step.kind === 'qmark') {
            if (ch !== '/') {
              next[s + 1] = 1;
              anyActive = true;
            }
          } else if (step.kind === 'star') {
            if (ch !== '/') {
              next[s] = 1;
              anyActive = true;
            }
          } else if (step.kind === 'globstar') {
            next[s] = 1;
            anyActive = true;
          }
        }

        if (!anyActive) return false;
        closeEpsilon(next);
        const tmp = current;
        current = next;
        next = tmp;
      }

      return mode !== 'strict_ancestor' && current[acceptState] === 1;
    },
  };
}

function compileIgnorePattern(rawLine: string): CompiledIgnoreRule | null {
  let line = rawLine.replace(/\r$/, '');
  if (!line.trim()) return null;
  if (line.startsWith('#')) return null;

  let negated = false;
  if (line.startsWith('!')) {
    negated = true;
    line = line.slice(1);
  } else if (line.startsWith('\\#') || line.startsWith('\\!')) {
    line = line.slice(1);
  }

  line = line.trim();
  if (!line) return null;

  const directoryOnly = line.endsWith('/');
  if (directoryOnly) {
    line = line.replace(/\/+$/, '');
  }
  if (!line) return null;

  const anchored = line.startsWith('/');
  if (anchored) {
    line = line.replace(/^\/+/, '');
  }
  const hasSlash = anchored || line.includes('/');
  const matcher = compileLinearGlob(line, !hasSlash);

  return {
    negated,
    directoryOnly,
    anchored,
    hasSlash,
    matcher,
  };
}

export interface SkillIgnoreMatcher {
  ignores(relPath: string, isDirectory?: boolean): boolean;
}

export function parseSkillIgnore(
  ignoreContent: string,
  options?: { includeDefaults?: boolean; protectRootSkillMd?: boolean },
): SkillIgnoreMatcher {
  const includeDefaults = options?.includeDefaults ?? true;
  const protectRootSkillMd = options?.protectRootSkillMd ?? true;
  const rawPatterns = [
    ...(includeDefaults ? SKILL_BUNDLE_DEFAULT_IGNORES : []),
    ...ignoreContent.split(/\r?\n/),
  ];
  const rules: CompiledIgnoreRule[] = [];
  for (const line of rawPatterns) {
    const compiled = compileIgnorePattern(line);
    if (compiled) rules.push(compiled);
  }

  const testRule = (
    rule: CompiledIgnoreRule,
    normalizedPath: string,
    isDirectory: boolean,
  ): boolean => {
    if (rule.negated) {
      // Negated rules match ONLY the target path itself (never blanket-unignore descendants via ancestors)
      if (rule.directoryOnly && !isDirectory) {
        return false;
      }
      return rule.matcher.test(normalizedPath, 'exact');
    }

    if (rule.directoryOnly) {
      // Directory rule matches the directory itself (when isDirectory) OR any strict ancestor directory
      return rule.matcher.test(
        normalizedPath,
        isDirectory ? 'any_ancestor' : 'strict_ancestor',
      );
    }
    // Non-directory ignore rule matches the path itself OR any ancestor directory in a single O(m*n) pass
    return rule.matcher.test(normalizedPath, 'any_ancestor');
  };

  const isHardForbiddenPath = (normalizedPath: string): boolean => {
    const parts = normalizedPath.split('/');
    for (const seg of parts) {
      if (SKILL_BUNDLE_FORBIDDEN_SEGMENTS.has(seg.toLowerCase())) {
        return true;
      }
    }
    const base = parts[parts.length - 1] ?? '';
    return SKILL_BUNDLE_RESERVED_FILENAMES.has(base.toLowerCase());
  };

  return {
    ignores(relPath: string, isDirectory = false): boolean {
      const normalized = relPath
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
        .replace(/\/+$/, '');
      if (!normalized) return false;
      if (protectRootSkillMd && !isDirectory && normalized === SKILL_BUNDLE_ENTRY_PATH) {
        return false;
      }
      if (includeDefaults && isHardForbiddenPath(normalized)) {
        return true;
      }

      let ignored = false;
      for (const rule of rules) {
        if (testRule(rule, normalized, isDirectory)) {
          ignored = !rule.negated;
        }
      }
      return ignored;
    },
  };
}

export function shouldIgnoreSkillPath(
  relPath: string,
  patterns: ReadonlyArray<string>,
  isDirectory = false,
): boolean {
  return parseSkillIgnore(patterns.join('\n'), { includeDefaults: false }).ignores(
    relPath,
    isDirectory,
  );
}

// ============================================================
// Frontmatter `requires`, Version Constraints & Embedded Sub-Skills
// ============================================================

export function parseSkillDependencySpec(raw: string): SkillDependencySpec | null {
  const trimmed = raw.trim().replace(/^['"]|['"]$/g, '').trim();
  if (!trimmed) return null;

  const atIdx = trimmed.indexOf('@');
  if (atIdx === -1) {
    const slug = trimmed.toLowerCase();
    if (!SKILL_SLUG_REGEX.test(slug)) return null;
    return { slug, raw: slug };
  }

  const slug = trimmed.slice(0, atIdx).trim().toLowerCase();
  const constraint = trimmed.slice(atIdx + 1).trim();
  if (!SKILL_SLUG_REGEX.test(slug)) return null;
  if (!constraint || !SKILL_VERSION_CONSTRAINT_RE.test(constraint)) return null;

  return {
    slug,
    constraint,
    raw: `${slug}@${constraint}`,
  };
}

/**
 * Evaluates an IIPark positive integer skill version against a dependency constraint.
 * Semantics:
 * - omitted / `*` / `latest`: any version >= 1
 * - `=N` / `N` / `vN`: exact version N
 * - `>=N` / `<=N` / `>N` / `<N`: numeric comparison
 * - `^N` (or `^N.0.0`): compatible with monotonically incrementing integer version >= N
 */
export function matchesSkillVersionConstraint(
  version: number,
  constraint?: string | null,
): boolean {
  if (!Number.isInteger(version) || version < 1) return false;
  const trimmed = constraint?.trim();
  if (!trimmed || trimmed === '*' || trimmed.toLowerCase() === 'latest') {
    return true;
  }

  const match = /^(>=|<=|>|<|=|\^)?v?(\d+)(?:\.\d+){0,2}$/i.exec(trimmed);
  if (!match) return false;
  const op = match[1] ?? '=';
  const target = Number.parseInt(match[2]!, 10);
  if (!Number.isInteger(target) || target < 1) return false;

  switch (op) {
    case '=':
      return version === target;
    case '>=':
    case '^':
      return version >= target;
    case '<=':
      return version <= target;
    case '>':
      return version > target;
    case '<':
      return version < target;
    default:
      return false;
  }
}

function extractYamlFrontmatterBlock(markdown: string): string | null {
  const cleaned = markdown.replace(/^\uFEFF/, '');
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(cleaned);
  return match ? match[1]! : null;
}

function stripYamlInlineComment(value: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(value[i - 1]!)) {
        return value.slice(0, i).trim();
      }
    }
  }
  return value.trim();
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = stripYamlInlineComment(raw);
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Parses `requires` declarations from SKILL.md YAML frontmatter.
 * Supports YAML inline arrays (`requires: [a, b@^2]`), block sequences (`- a`),
 * and single scalar values (`requires: a`).
 */
export function parseSkillRequiresFromFrontmatter(markdown: string): {
  requires: SkillDependencySpec[];
  invalid: string[];
} {
  const frontmatter = extractYamlFrontmatterBlock(markdown);
  if (!frontmatter) {
    return { requires: [], invalid: [] };
  }

  const lines = frontmatter.split(/\r?\n/);
  const rawTokens: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const keyMatch = /^["']?requires["']?[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!keyMatch) continue;

    const rest = stripYamlInlineComment(keyMatch[1] ?? '');
    if (rest.startsWith('[')) {
      // Inline YAML array, possibly spanning lines until ']'
      let combined = rest;
      while (!combined.includes(']') && i + 1 < lines.length) {
        i += 1;
        combined += ` ${stripYamlInlineComment(lines[i]!)}`;
      }
      const closeIdx = combined.indexOf(']');
      const inner = closeIdx !== -1 ? combined.slice(1, closeIdx) : combined.slice(1);
      for (const token of inner.split(',')) {
        const cleaned = unquoteYamlScalar(token);
        if (cleaned) rawTokens.push(cleaned);
      }
    } else if (rest.length > 0) {
      const cleaned = unquoteYamlScalar(rest);
      if (cleaned && cleaned !== 'null' && cleaned !== '~') {
        rawTokens.push(cleaned);
      }
    } else {
      // Block sequence: indented or zero-indented `- item` lines (YAML 1.2)
      while (i + 1 < lines.length) {
        const nextLine = lines[i + 1]!;
        if (!nextLine.trim() || /^\s*#/.test(nextLine)) {
          i += 1;
          continue;
        }
        const itemMatch = /^[ \t]*-[ \t]+(.+)$/.exec(nextLine);
        if (!itemMatch) break;
        const cleaned = unquoteYamlScalar(itemMatch[1]!);
        if (cleaned) rawTokens.push(cleaned);
        i += 1;
      }
    }
    break;
  }

  const requires: SkillDependencySpec[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const token of rawTokens) {
    const parsed = parseSkillDependencySpec(token);
    if (!parsed) {
      invalid.push(token);
      continue;
    }
    if (!seen.has(parsed.slug)) {
      seen.add(parsed.slug);
      requires.push(parsed);
    }
  }

  return { requires, invalid };
}

function parseSubSkillFrontmatterMetadata(markdown: string): {
  name?: string;
  description?: string;
} {
  const fm = extractYamlFrontmatterBlock(markdown);
  let name: string | undefined;
  let description: string | undefined;

  if (fm) {
    for (const line of fm.split(/\r?\n/)) {
      const nameMatch = /^["']?name["']?[ \t]*:[ \t]*(.+)$/.exec(line);
      if (nameMatch && !name) {
        const val = unquoteYamlScalar(nameMatch[1]!);
        if (val) name = val.slice(0, 200);
      }
      const descMatch = /^["']?description["']?[ \t]*:[ \t]*(.+)$/.exec(line);
      if (descMatch && !description) {
        const val = unquoteYamlScalar(descMatch[1]!);
        if (val) description = val.slice(0, 600);
      }
    }
  }

  if (!name) {
    const headingMatch = /^#[ \t]+(.+)$/m.exec(markdown);
    if (headingMatch) {
      name = headingMatch[1]!.trim().slice(0, 200);
    }
  }

  return { name, description };
}

/**
 * Extracts embedded sub-skill metadata from bundle files matching `<subdir>/SKILL.md`.
 */
export function extractEmbeddedSubSkills(
  files: ReadonlyArray<{ path: string; content?: string }>,
): SkillSubSkillInfo[] {
  const results: SkillSubSkillInfo[] = [];

  for (const file of files) {
    if (!isEmbeddedSubSkillPath(file.path)) continue;
    const segments = file.path.split('/');
    const parentSegment = segments[segments.length - 2] ?? 'sub-skill';
    const meta = file.content ? parseSubSkillFrontmatterMetadata(file.content) : {};
    results.push({
      path: file.path,
      slug: parentSegment,
      name: meta.name || parentSegment,
      ...(meta.description ? { description: meta.description } : {}),
    });
  }

  results.sort((a, b) => compareCodePoint(a.path, b.path));
  return results;
}

// ============================================================
// Dependency Graph: Cycle Detection & Transitive Expansion
// ============================================================

/**
 * Detects a cycle in a directed skill dependency graph using 3-color DFS.
 * Returns the exact cycle path (e.g. `['a', 'b', 'a']`) if a cycle exists, or `null`.
 */
export function detectSkillDependencyCycle(
  graph: ReadonlyMap<string, ReadonlyArray<string>>,
  startSlug?: string,
): string[] | null {
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];

  const dfs = (node: string): string[] | null => {
    color.set(node, 1);
    stack.push(node);

    const neighbors = graph.get(node) ?? [];
    for (const next of neighbors) {
      const state = color.get(next) ?? 0;
      if (state === 1) {
        const idx = stack.indexOf(next);
        return [...stack.slice(idx), next];
      }
      if (state === 0) {
        const cycle = dfs(next);
        if (cycle) return cycle;
      }
    }

    stack.pop();
    color.set(node, 2);
    return null;
  };

  if (startSlug !== undefined) {
    return dfs(startSlug);
  }

  const keys = Array.from(graph.keys()).sort(compareCodePoint);
  for (const key of keys) {
    if ((color.get(key) ?? 0) === 0) {
      const cycle = dfs(key);
      if (cycle) return cycle;
    }
  }
  return null;
}

/**
 * Expands transitive dependencies starting from `seedSlugs` using bounded BFS.
 * Never loops on cycles; reports unknown slugs in `missing` and stops cleanly at depth/total caps.
 */
export function expandSkillDependencies(
  seedSlugs: ReadonlyArray<string>,
  graph: ReadonlyMap<string, ReadonlyArray<string>>,
  options?: { maxDepth?: number; maxTotal?: number },
): { ordered: string[]; missing: string[]; truncated: boolean } {
  const maxDepth = options?.maxDepth ?? SKILL_BUNDLE_MAX_DEPENDENCY_DEPTH;
  const maxTotal = options?.maxTotal ?? SKILL_BUNDLE_MAX_EXPANDED_DEPENDENCIES;

  const visited = new Set<string>();
  const ordered: string[] = [];
  const missingSet = new Set<string>();
  let truncated = false;

  const queue: Array<{ slug: string; depth: number }> = [];
  for (const seed of seedSlugs) {
    if (!visited.has(seed)) {
      visited.add(seed);
      queue.push({ slug: seed, depth: 0 });
    }
  }

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    if (!graph.has(current.slug)) {
      missingSet.add(current.slug);
      continue;
    }
    if (ordered.length >= maxTotal) {
      truncated = true;
      break;
    }
    ordered.push(current.slug);

    const deps = graph.get(current.slug) ?? [];
    if (deps.length > 0 && current.depth >= maxDepth) {
      if (deps.some((d) => !visited.has(d))) {
        truncated = true;
      }
      continue;
    }

    for (const dep of deps) {
      if (!visited.has(dep)) {
        visited.add(dep);
        queue.push({ slug: dep, depth: current.depth + 1 });
      }
    }
  }

  return {
    ordered,
    missing: Array.from(missingSet).sort(compareCodePoint),
    truncated,
  };
}

// ============================================================
// Multi-File Manifest Diff
// ============================================================

export interface SkillBundleFileDiffSummary {
  addedCount: number;
  removedCount: number;
  modifiedCount: number;
  unchangedCount: number;
  modeChangedCount: number;
  scriptsChanged: boolean;
  files: SkillBundleFileDiff[];
}

export function diffSkillBundleFiles(
  fromFiles: ReadonlyArray<SkillBundleFile>,
  toFiles: ReadonlyArray<SkillBundleFile>,
): SkillBundleFileDiffSummary {
  const fromMap = new Map(fromFiles.map((f) => [f.path, f]));
  const toMap = new Map(toFiles.map((f) => [f.path, f]));
  const allPaths = Array.from(new Set([...fromMap.keys(), ...toMap.keys()])).sort(
    compareCodePoint,
  );

  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;
  let unchangedCount = 0;
  let modeChangedCount = 0;
  let scriptsChanged = false;
  const files: SkillBundleFileDiff[] = [];

  for (const filePath of allPaths) {
    const oldFile = fromMap.get(filePath);
    const newFile = toMap.get(filePath);
    const refFile = newFile ?? oldFile!;
    const extCls = isExtensionAllowedForSkillBundle(filePath, {
      hasShebang: refFile.isExecutable && isUnderScriptDirectory(filePath),
    });
    const isBinary = extCls.kind === 'binary';
    const isSubSkill = isEmbeddedSubSkillPath(filePath);
    const isScript = Boolean(
      (oldFile && isScriptBundleFile(oldFile)) ||
        (newFile && isScriptBundleFile(newFile)),
    );

    if (!oldFile && newFile) {
      addedCount += 1;
      if (isScript) scriptsChanged = true;
      files.push({
        path: filePath,
        status: 'added',
        isScript,
        isBinary,
        isSubSkill,
        oldSha256: null,
        newSha256: newFile.sha256,
        oldSize: null,
        newSize: newFile.size,
        oldMode: null,
        newMode: newFile.mode,
        modeChanged: false,
      });
    } else if (oldFile && !newFile) {
      removedCount += 1;
      if (isScript) scriptsChanged = true;
      files.push({
        path: filePath,
        status: 'removed',
        isScript,
        isBinary,
        isSubSkill,
        oldSha256: oldFile.sha256,
        newSha256: null,
        oldSize: oldFile.size,
        newSize: null,
        oldMode: oldFile.mode,
        newMode: null,
        modeChanged: false,
      });
    } else if (oldFile && newFile) {
      const contentChanged =
        oldFile.sha256.toLowerCase() !== newFile.sha256.toLowerCase();
      const modeChanged = oldFile.mode !== newFile.mode;
      if (modeChanged) modeChangedCount += 1;
      if (contentChanged || modeChanged) {
        modifiedCount += 1;
        if (isScript) scriptsChanged = true;
        files.push({
          path: filePath,
          status: 'modified',
          isScript,
          isBinary,
          isSubSkill,
          oldSha256: oldFile.sha256,
          newSha256: newFile.sha256,
          oldSize: oldFile.size,
          newSize: newFile.size,
          oldMode: oldFile.mode,
          newMode: newFile.mode,
          modeChanged,
        });
      } else {
        unchangedCount += 1;
        files.push({
          path: filePath,
          status: 'unchanged',
          isScript,
          isBinary,
          isSubSkill,
          oldSha256: oldFile.sha256,
          newSha256: newFile.sha256,
          oldSize: oldFile.size,
          newSize: newFile.size,
          oldMode: oldFile.mode,
          newMode: newFile.mode,
          modeChanged: false,
        });
      }
    }
  }

  return {
    addedCount,
    removedCount,
    modifiedCount,
    unchangedCount,
    modeChangedCount,
    scriptsChanged,
    files,
  };
}

// ============================================================
// Canonical Manifest & Bundle Signing Payloads + Key Rotation Continuity
// ============================================================

export interface SkillManifestSigningEntryInput {
  skillId: string;
  slug: string;
  name?: string;
  description?: string;
  scope?: string;
  departmentId?: string | null;
  version: number;
  contentHash: string;
  bundleHash?: string | null;
  fileCount?: number;
  totalSize?: number;
  containsScripts?: boolean;
  scriptCount?: number;
  effectiveDocsOnly?: boolean;
  status: string;
  enforcementMode: string;
  targetAgents?: ReadonlyArray<string>;
  dependencyTargetAgents?: ReadonlyArray<string>;
  requires?: ReadonlyArray<Pick<SkillDependencySpec, 'slug' | 'constraint' | 'raw'>>;
  subSkills?: ReadonlyArray<
    Pick<SkillSubSkillInfo, 'path' | 'slug' | 'name' | 'description'>
  >;
  missingDependencies?: ReadonlyArray<string>;
  urgent?: boolean;
  urgentSyncAt?: string | null;
  files?: ReadonlyArray<
    Pick<
      SkillBundleFile,
      'path' | 'sha256' | 'size' | 'mode' | 'isExecutable' | 'isScript'
    >
  >;
}

export interface SkillManifestSigningInput {
  teamId: string;
  manifestHash: string;
  docsOnly?: boolean;
  generatedAt: string;
  keysetVersion?: number | null;
  skills: ReadonlyArray<SkillManifestSigningEntryInput>;
}

/**
 * Deterministic, collision-proof canonical UTF-8 payload signed by the server's
 * Ed25519 private key and verified by Connectors using pinned public keys.
 *
 * Uses JSON framing with fixed property order and sorted collections so every
 * security-relevant manifest & entry field is cryptographically bound and arbitrary
 * field content (including newlines, NULs, or delimiters) can never spoof framing.
 */
export function buildSkillManifestSigningPayload(
  input: SkillManifestSigningInput,
): string {
  const sorted = [...input.skills].sort(
    (a, b) => compareCodePoint(a.skillId, b.skillId) || compareCodePoint(a.slug, b.slug),
  );

  const canonicalSkills = sorted.map((s) => {
    const canonicalFiles = [...(s.files ?? [])]
      .map((f) => ({
        path: f.path,
        sha256: f.sha256.toLowerCase(),
        size: f.size,
        mode: f.mode ?? SKILL_BUNDLE_MODE_REGULAR,
        isExecutable: Boolean(f.isExecutable),
        isScript: Boolean(f.isScript ?? isScriptBundleFile(f)),
      }))
      .sort((a, b) => compareCodePoint(a.path, b.path));

    const canonicalRequires = [...(s.requires ?? [])]
      .map((r) => ({
        slug: r.slug,
        constraint: r.constraint ?? null,
        raw: r.raw,
      }))
      .sort(
        (a, b) => compareCodePoint(a.slug, b.slug) || compareCodePoint(a.raw, b.raw),
      );

    const canonicalSubSkills = [...(s.subSkills ?? [])]
      .map((sub) => ({
        path: sub.path,
        slug: sub.slug,
        name: sub.name,
        description: sub.description ?? null,
      }))
      .sort((a, b) => compareCodePoint(a.path, b.path));

    const canonicalTargetAgents = Array.from(new Set(s.targetAgents ?? [])).sort(
      compareCodePoint,
    );
    const canonicalDepTargetAgents = Array.from(
      new Set(s.dependencyTargetAgents ?? []),
    ).sort(compareCodePoint);
    const canonicalMissingDeps = Array.from(
      new Set(s.missingDependencies ?? []),
    ).sort(compareCodePoint);

    const computedFileCount = s.fileCount ?? (canonicalFiles.length > 0 ? canonicalFiles.length : 1);
    const computedTotalSize =
      s.totalSize ??
      canonicalFiles.reduce((sum, f) => sum + f.size, 0);

    return {
      skillId: s.skillId,
      slug: s.slug,
      name: s.name ?? '',
      description: s.description ?? '',
      scope: s.scope ?? 'team',
      departmentId: s.departmentId ?? null,
      version: s.version,
      contentHash: s.contentHash.toLowerCase(),
      bundleHash: s.bundleHash ? s.bundleHash.toLowerCase() : null,
      fileCount: computedFileCount,
      totalSize: computedTotalSize,
      containsScripts: Boolean(s.containsScripts),
      scriptCount: s.scriptCount ?? 0,
      effectiveDocsOnly: Boolean(s.effectiveDocsOnly),
      status: s.status,
      enforcementMode: s.enforcementMode,
      targetAgents: canonicalTargetAgents,
      dependencyTargetAgents: canonicalDepTargetAgents,
      requires: canonicalRequires,
      subSkills: canonicalSubSkills,
      missingDependencies: canonicalMissingDeps,
      urgent: Boolean(s.urgent),
      urgentSyncAt: s.urgentSyncAt ?? null,
      files: canonicalFiles,
    };
  });

  const envelope = {
    teamId: input.teamId,
    manifestHash: input.manifestHash.toLowerCase(),
    docsOnly: Boolean(input.docsOnly),
    generatedAt: input.generatedAt,
    keysetVersion: input.keysetVersion ?? null,
    skills: canonicalSkills,
  };

  return `${SKILL_MANIFEST_SIGNING_PREFIX}\n${JSON.stringify(envelope)}\n`;
}

export interface SkillBundleSigningInput {
  teamId: string;
  skillId: string;
  slug: string;
  version: number;
  bundleHash: string;
  effectiveDocsOnly: boolean;
}

/**
 * Deterministic, collision-proof canonical UTF-8 payload for per-bundle Ed25519 signatures.
 */
export function buildSkillBundleSigningPayload(
  input: SkillBundleSigningInput,
): string {
  const envelope = {
    teamId: input.teamId,
    skillId: input.skillId,
    slug: input.slug,
    version: input.version,
    bundleHash: input.bundleHash.toLowerCase(),
    effectiveDocsOnly: Boolean(input.effectiveDocsOnly),
  };
  return `${SKILL_BUNDLE_SIGNING_PREFIX}\n${JSON.stringify(envelope)}\n`;
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function buildBase64DecodeTable(): Int16Array {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
}

const BASE64_DECODE_TABLE = /* @__PURE__ */ buildBase64DecodeTable();

function decodeBase64Strict(b64: string): Uint8Array | null {
  if (!b64 || b64.length % 4 !== 0) return null;
  let padding = 0;
  if (b64.endsWith('==')) padding = 2;
  else if (b64.endsWith('=')) padding = 1;

  const outLen = (b64.length / 4) * 3 - padding;
  if (outLen <= 0) return null;
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < b64.length; i += 4) {
    const c0 = b64.charCodeAt(i);
    const c1 = b64.charCodeAt(i + 1);
    const c2 = b64.charCodeAt(i + 2);
    const c3 = b64.charCodeAt(i + 3);
    const isLast = i + 4 === b64.length;

    const v0 = c0 < 128 ? BASE64_DECODE_TABLE[c0]! : -1;
    const v1 = c1 < 128 ? BASE64_DECODE_TABLE[c1]! : -1;
    const pad2 = isLast && padding === 2 && c2 === 61;
    const pad3 = isLast && padding >= 1 && c3 === 61;
    const v2 = pad2 ? 0 : c2 < 128 ? BASE64_DECODE_TABLE[c2]! : -1;
    const v3 = pad3 ? 0 : c3 < 128 ? BASE64_DECODE_TABLE[c3]! : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null;
    // RFC 4648 §3.5: canonical base64 requires unused trailing pad bits to be zero.
    if (pad2 && (v1 & 0x0f) !== 0) return null;
    if (pad3 && !pad2 && (v2 & 0x03) !== 0) return null;

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[outIdx++] = (triple >>> 16) & 0xff;
    if (!pad2 && outIdx < outLen) out[outIdx++] = (triple >>> 8) & 0xff;
    if (!pad3 && outIdx < outLen) out[outIdx++] = triple & 0xff;
  }

  return out;
}

export function normalizePublicKeyPem(pem: string): string {
  return pem
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * Decodes an SPKI PEM public key (`-----BEGIN PUBLIC KEY-----`) into raw DER bytes.
 * Pure TypeScript (Node + browser compatible); returns `null` for malformed PEM.
 */
export function decodeSpkiPublicKeyPemToDer(publicKeyPem: string): Uint8Array | null {
  const normalized = normalizePublicKeyPem(publicKeyPem);
  const match =
    /^-----BEGIN PUBLIC KEY-----\n([A-Za-z0-9+/=\n]+)\n-----END PUBLIC KEY-----$/.exec(
      normalized,
    );
  if (!match) return null;
  const body = match[1]!.replace(/\n/g, '');
  return decodeBase64Strict(body);
}

/**
 * Derives the canonical 16-char lowercase hex signing keyId from SPKI DER bytes:
 * `sha256Hex(spkiDer).slice(0, 16)`.
 * Shared single source of truth across Server and Connector.
 */
export function computeSigningKeyIdFromSpkiDer(spkiDer: Uint8Array): string {
  return sha256Hex(spkiDer).slice(0, 16);
}

/**
 * Derives the canonical 16-char lowercase hex signing keyId directly from an SPKI PEM string.
 * Returns `null` if the PEM is malformed.
 */
export function computeSigningKeyIdFromPublicKeyPem(
  publicKeyPem: string,
): string | null {
  const der = decodeSpkiPublicKeyPemToDer(publicKeyPem);
  if (!der) return null;
  return computeSigningKeyIdFromSpkiDer(der);
}

/**
 * Verifies a base64-encoded Ed25519 signature over `payload` using an SPKI PEM public key.
 * Pure TypeScript (Node + Electron renderer + browser compatible).
 */
export function verifyEd25519Signature(
  publicKeyPem: string,
  payload: string | Uint8Array,
  signatureBase64: string,
): boolean {
  const spkiDer = decodeSpkiPublicKeyPemToDer(publicKeyPem);
  if (!spkiDer) return false;
  const rawPubKey = extractEd25519RawPublicKeyFromSpkiDer(spkiDer);
  if (!rawPubKey) return false;
  const sigBytes = decodeBase64Strict(signatureBase64.trim());
  if (!sigBytes || sigBytes.byteLength !== 64) return false;
  return verifyEd25519RawSignature(rawPubKey, payload, sigBytes);
}

/**
 * Deterministic canonical UTF-8 payload signed by an already-pinned active Ed25519 key
 * to authorize a keyset rotation or revocation statement.
 */
export function buildSigningKeyRotationPayload(
  statement: SkillSigningKeyRotationStatement,
): string {
  const canonicalKeys = [...statement.keys]
    .map((k) => ({
      keyId: k.keyId,
      algorithm: k.algorithm,
      publicKeyPem: normalizePublicKeyPem(k.publicKeyPem),
      createdAt: k.createdAt,
      active: Boolean(k.active),
    }))
    .sort((a, b) => compareCodePoint(a.keyId, b.keyId));

  const canonicalRevoked = Array.from(new Set(statement.revokedKeyIds ?? [])).sort(
    compareCodePoint,
  );

  const envelope = {
    teamId: statement.teamId ?? null,
    keysetVersion: statement.keysetVersion,
    issuedAt: statement.issuedAt,
    expiresAt: statement.expiresAt,
    keys: canonicalKeys,
    revokedKeyIds: canonicalRevoked,
  };

  return `${SKILL_SIGNING_KEYSET_PREFIX}\n${JSON.stringify(envelope)}\n`;
}

export type Ed25519SignatureVerifier = (
  publicKeyPem: string,
  payload: string,
  signatureBase64: string,
) => boolean;

export interface SigningKeyRotationValidationOptions {
  /**
   * Cryptographically signed rotation statement authorizing the new keyset.
   * REQUIRED whenever `pinnedKeys` is non-empty — plain public-key set overlap is NEVER accepted.
   */
  rotation?: SignedSkillKeyRotation | null;
  /** Expected teamId; when provided, `rotation.statement.teamId` must match exactly. */
  expectedTeamId?: string;
  /** Previously accepted `keysetVersion`; rotation must strictly increase (`> previousKeysetVersion`). */
  previousKeysetVersion?: number;
  /** Wall-clock reference time (epoch ms or Date) for `issuedAt`/`expiresAt` validation. Defaults to `Date.now()`. */
  now?: number | Date;
  /** Maximum allowed future clock skew for `issuedAt` in ms. Defaults to 5 minutes. */
  maxClockSkewMs?: number;
  /**
   * When true (default), every key's `keyId` must match
   * `computeSigningKeyIdFromPublicKeyPem(key.publicKeyPem)` to prevent keyId spoofing.
   */
  verifyDerivedKeyId?: boolean;
  /** Optional custom Ed25519 verifier (defaults to built-in RFC 8032 pure-TS verifier). */
  verifySignature?: Ed25519SignatureVerifier;
}

export interface SigningKeyRotationValidationResult {
  ok: boolean;
  reason?: string;
  overlappingKeyIds: string[];
  keys: SkillSigningPublicKey[];
  activeKeys: SkillSigningPublicKey[];
  revokedKeyIds: string[];
  verifiedByKeyId?: string;
  keysetVersion?: number;
}

const DEFAULT_CLOCK_SKEW_MS = 5 * 60 * 1000;

function validateSingleEd25519SigningKey(
  key: SkillSigningPublicKey,
  verifyDerivedKeyId: boolean,
): { ok: true; normPem: string; derivedKeyId: string } | { ok: false; reason: string } {
  if (!key || typeof key.keyId !== 'string' || !key.keyId.trim()) {
    return { ok: false, reason: 'Signing key entry is missing a valid keyId' };
  }
  if (key.algorithm !== 'ed25519') {
    return {
      ok: false,
      reason: `Unsupported signing key algorithm "${String(key.algorithm)}" for keyId "${key.keyId}"`,
    };
  }
  if (!IsoDateTimeSchema.safeParse(key.createdAt).success) {
    return {
      ok: false,
      reason: `Invalid ISO-8601 createdAt timestamp for keyId "${key.keyId}"`,
    };
  }
  const spkiDer = decodeSpkiPublicKeyPemToDer(key.publicKeyPem);
  if (!spkiDer || !extractEd25519RawPublicKeyFromSpkiDer(spkiDer)) {
    return {
      ok: false,
      reason: `Malformed Ed25519 SPKI publicKeyPem for keyId "${key.keyId}"`,
    };
  }
  const derivedKeyId = computeSigningKeyIdFromSpkiDer(spkiDer);
  if (verifyDerivedKeyId && key.keyId !== derivedKeyId) {
    return {
      ok: false,
      reason: `Signing keyId "${key.keyId}" does not match derived SPKI SHA-256 fingerprint "${derivedKeyId}"`,
    };
  }
  return {
    ok: true,
    normPem: normalizePublicKeyPem(key.publicKeyPem),
    derivedKeyId,
  };
}

function sameKeyList(
  a: ReadonlyArray<SkillSigningPublicKey>,
  b: ReadonlyArray<SkillSigningPublicKey>,
): boolean {
  const toCanonicalMap = (
    keys: ReadonlyArray<SkillSigningPublicKey>,
  ): Map<string, string> | null => {
    const map = new Map<string, string>();
    for (const k of keys) {
      const norm = `${normalizePublicKeyPem(k.publicKeyPem)}\0${Boolean(k.active)}\0${k.createdAt}`;
      const existing = map.get(k.keyId);
      if (existing !== undefined && existing !== norm) {
        return null;
      }
      map.set(k.keyId, norm);
    }
    return map;
  };
  const mapA = toCanonicalMap(a);
  const mapB = toCanonicalMap(b);
  if (!mapA || !mapB || mapA.size !== mapB.size) return false;
  for (const [id, val] of mapA) {
    if (mapB.get(id) !== val) return false;
  }
  return true;
}

/**
 * Cryptographically validates Ed25519 signing key rotation against already-pinned keys.
 *
 * Security invariants enforced:
 * 1. Every key must be a valid RFC 8410 Ed25519 SPKI PEM with derived `keyId === sha256(spkiDer)[0..16]`.
 * 2. When `pinnedKeys` is non-empty, plain public-key set overlap is NEVER sufficient:
 *    a `SignedSkillKeyRotation` statement (`options.rotation`) MUST be provided and verified
 *    using an already-pinned **`active: true`** key's Ed25519 signature over `buildSigningKeyRotationPayload()`.
 * 3. Enforces `expectedTeamId`, `issuedAt <= now + skew`, `now <= expiresAt`, and strictly
 *    monotonic `keysetVersion > previousKeysetVersion`.
 * 4. Rejects any keyId PEM mutation against pinned keys and rejects contradictory active+revoked entries.
 * 5. Prunes all `revokedKeyIds` from the returned keyset and requires at least one remaining active key.
 */
export function validateSigningKeyRotation(
  pinnedKeys: ReadonlyArray<SkillSigningPublicKey>,
  fetchedKeys: ReadonlyArray<SkillSigningPublicKey>,
  options?: SigningKeyRotationValidationOptions,
): SigningKeyRotationValidationResult {
  const verifyDerivedKeyId = options?.verifyDerivedKeyId ?? true;
  const verifySig: Ed25519SignatureVerifier =
    options?.verifySignature ?? verifyEd25519Signature;
  const nowMs =
    options?.now instanceof Date
      ? options.now.getTime()
      : typeof options?.now === 'number'
        ? options.now
        : Date.now();
  const maxClockSkewMs = options?.maxClockSkewMs ?? DEFAULT_CLOCK_SKEW_MS;

  const fail = (reason: string): SigningKeyRotationValidationResult => ({
    ok: false,
    reason,
    overlappingKeyIds: [],
    keys: [],
    activeKeys: [],
    revokedKeyIds: [],
  });

  if (!Array.isArray(fetchedKeys) || fetchedKeys.length === 0) {
    return fail('Fetched signing key list is empty');
  }

  const fetchedById = new Map<string, { key: SkillSigningPublicKey; normPem: string }>();
  const dedupedFetched: SkillSigningPublicKey[] = [];

  for (const key of fetchedKeys) {
    const check = validateSingleEd25519SigningKey(key, verifyDerivedKeyId);
    if (!check.ok) {
      return fail(check.reason);
    }
    const prev = fetchedById.get(key.keyId);
    if (prev) {
      if (prev.normPem !== check.normPem) {
        return fail(`Conflicting publicKeyPem entries for duplicate keyId "${key.keyId}"`);
      }
      continue;
    }
    const normalizedKey: SkillSigningPublicKey = {
      ...key,
      publicKeyPem: check.normPem,
      active: Boolean(key.active),
    };
    fetchedById.set(key.keyId, { key: normalizedKey, normPem: check.normPem });
    dedupedFetched.push(normalizedKey);
  }

  const hasPinnedKeys = Array.isArray(pinnedKeys) && pinnedKeys.length > 0;
  const pinnedById = new Map<string, { key: SkillSigningPublicKey; normPem: string }>();

  if (hasPinnedKeys) {
    for (const pinned of pinnedKeys) {
      const check = validateSingleEd25519SigningKey(pinned, verifyDerivedKeyId);
      if (!check.ok) {
        return fail(`Pinned signing key invalid: ${check.reason}`);
      }
      const prev = pinnedById.get(pinned.keyId);
      if (prev && prev.normPem !== check.normPem) {
        return fail(`Conflicting pinned keys for keyId "${pinned.keyId}"`);
      }
      pinnedById.set(pinned.keyId, {
        key: { ...pinned, publicKeyPem: check.normPem, active: Boolean(pinned.active) },
        normPem: check.normPem,
      });
    }
  }

  // Initial trust pin (no prior pinned keys)
  if (!hasPinnedKeys) {
    if (options?.rotation) {
      const parsed = SignedSkillKeyRotationSchema.safeParse(options.rotation);
      if (!parsed.success) {
        return fail('Invalid signed rotation statement format on initial key pin');
      }
      const { statement, signature } = parsed.data;
      if (!sameKeyList(dedupedFetched, statement.keys)) {
        return fail('Fetched signing keys do not match signed rotation statement keys');
      }
      if (options.expectedTeamId && statement.teamId !== options.expectedTeamId) {
        return fail('Signing key rotation teamId mismatch');
      }
      const issuedMs = Date.parse(statement.issuedAt);
      const expiresMs = Date.parse(statement.expiresAt);
      if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || expiresMs <= issuedMs) {
        return fail('Signing key rotation statement has invalid issuedAt/expiresAt bounds');
      }
      if (nowMs > expiresMs) {
        return fail('Signing key rotation statement has expired');
      }
      if (issuedMs > nowMs + maxClockSkewMs) {
        return fail('Signing key rotation statement issuedAt is in the future');
      }
      const revokedSet = new Set(statement.revokedKeyIds);
      for (const k of dedupedFetched) {
        if (revokedSet.has(k.keyId) && k.active) {
          return fail(`Revoked keyId "${k.keyId}" cannot simultaneously be marked active`);
        }
      }
      const signerEntry = fetchedById.get(signature.keyId);
      if (!signerEntry || !signerEntry.key.active || revokedSet.has(signature.keyId)) {
        return fail(`Initial rotation signer "${signature.keyId}" is not an active unrevoked key`);
      }
      const payload = buildSigningKeyRotationPayload(statement);
      if (!verifySig(signerEntry.normPem, payload, signature.value)) {
        return fail('Initial rotation statement signature verification failed');
      }
      const prunedKeys = dedupedFetched.filter((k) => !revokedSet.has(k.keyId));
      const activeKeys = prunedKeys.filter((k) => k.active);
      if (activeKeys.length === 0) {
        return fail('Signing keyset must retain at least one active unrevoked key');
      }
      return {
        ok: true,
        overlappingKeyIds: [],
        keys: prunedKeys,
        activeKeys,
        revokedKeyIds: Array.from(revokedSet).sort(compareCodePoint),
        verifiedByKeyId: signature.keyId,
        keysetVersion: statement.keysetVersion,
      };
    }

    const activeKeys = dedupedFetched.filter((k) => k.active);
    if (activeKeys.length === 0) {
      return fail('Initial signing keyset must contain at least one active key');
    }
    return {
      ok: true,
      overlappingKeyIds: [],
      keys: dedupedFetched,
      activeKeys,
      revokedKeyIds: [],
    };
  }

  // Rotation / update against existing pinned trust anchors:
  // ALWAYS require cryptographic proof signed by an already-pinned ACTIVE key.
  const activePinnedCount = Array.from(pinnedById.values()).filter((p) => p.key.active).length;
  if (activePinnedCount === 0) {
    return fail('Signing key rotation rejected: no active pinned signing keys available to authorize rotation');
  }

  // Reject any attempt to mutate the PEM of an existing pinned keyId before signature check
  const overlappingKeyIds: string[] = [];
  for (const [keyId, entry] of fetchedById) {
    const pinnedEntry = pinnedById.get(keyId);
    if (pinnedEntry !== undefined) {
      if (pinnedEntry.normPem !== entry.normPem) {
        return fail(`Signing key rotation rejected: keyId "${keyId}" changed publicKeyPem`);
      }
      overlappingKeyIds.push(keyId);
    }
  }

  if (!options?.rotation) {
    return fail(
      'Signing key rotation rejected: missing cryptographic rotation proof signed by an active pinned key',
    );
  }

  const parsedRotation = SignedSkillKeyRotationSchema.safeParse(options.rotation);
  if (!parsedRotation.success) {
    return fail('Signing key rotation rejected: malformed rotation statement or signature');
  }

  const { statement, signature } = parsedRotation.data;
  if (!sameKeyList(dedupedFetched, statement.keys)) {
    return fail(
      'Signing key rotation rejected: fetched keys do not match signed rotation statement keys',
    );
  }

  if (options.expectedTeamId && statement.teamId !== options.expectedTeamId) {
    return fail(
      `Signing key rotation rejected: expected teamId "${options.expectedTeamId}", received "${statement.teamId ?? ''}"`,
    );
  }

  if (
    options.previousKeysetVersion !== undefined &&
    statement.keysetVersion <= options.previousKeysetVersion
  ) {
    return fail(
      `Signing key rotation rejected: non-monotonic keysetVersion ${statement.keysetVersion} (previous ${options.previousKeysetVersion})`,
    );
  }

  const issuedMs = Date.parse(statement.issuedAt);
  const expiresMs = Date.parse(statement.expiresAt);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || expiresMs <= issuedMs) {
    return fail('Signing key rotation rejected: invalid issuedAt/expiresAt timestamps');
  }
  if (nowMs > expiresMs) {
    return fail('Signing key rotation rejected: rotation statement has expired');
  }
  if (issuedMs > nowMs + maxClockSkewMs) {
    return fail('Signing key rotation rejected: rotation statement issuedAt is in the future');
  }

  // Cryptographic authorization: signer MUST be an already-pinned ACTIVE key
  const pinnedSigner = pinnedById.get(signature.keyId);
  if (!pinnedSigner) {
    return fail(
      `Signing key rotation rejected: signer keyId "${signature.keyId}" is not in pinned trust anchors`,
    );
  }
  if (!pinnedSigner.key.active) {
    return fail(
      `Signing key rotation rejected: pinned signer keyId "${signature.keyId}" is inactive/revoked`,
    );
  }

  const payload = buildSigningKeyRotationPayload(statement);
  if (!verifySig(pinnedSigner.normPem, payload, signature.value)) {
    return fail(
      `Signing key rotation rejected: invalid Ed25519 signature from pinned keyId "${signature.keyId}"`,
    );
  }

  // Revocation pruning: revoked keys cannot remain active and are pruned from the trusted set
  const revokedSet = new Set(statement.revokedKeyIds);
  for (const k of dedupedFetched) {
    if (revokedSet.has(k.keyId) && k.active) {
      return fail(
        `Signing key rotation rejected: revoked keyId "${k.keyId}" cannot simultaneously be marked active`,
      );
    }
  }

  const prunedKeys = dedupedFetched.filter((k) => !revokedSet.has(k.keyId));
  const activeKeys = prunedKeys.filter((k) => k.active);
  if (activeKeys.length === 0) {
    return fail(
      'Signing key rotation rejected: rotated keyset must contain at least one active unrevoked key',
    );
  }

  const prunedOverlap = overlappingKeyIds
    .filter((id) => !revokedSet.has(id))
    .sort(compareCodePoint);

  return {
    ok: true,
    overlappingKeyIds: prunedOverlap,
    keys: prunedKeys,
    activeKeys,
    revokedKeyIds: Array.from(revokedSet).sort(compareCodePoint),
    verifiedByKeyId: signature.keyId,
    keysetVersion: statement.keysetVersion,
  };
}

export interface VerifySignedSkillPayloadOptions {
  revokedKeyIds?: ReadonlySet<string>;
  /** When true (default), only keys with `active === true` are accepted for signature verification. */
  requireActiveKey?: boolean;
  verifyDerivedKeyId?: boolean;
  verifySignature?: Ed25519SignatureVerifier;
}

export interface VerifySignedSkillPayloadResult {
  ok: boolean;
  reason?: string;
  verifiedByKeyId?: string;
}

/**
 * Verifies a canonical skill manifest or bundle payload signature against pinned keys.
 * Fails closed when `trustedKeys` is non-empty and `signature` is missing, signed by an
 * inactive/revoked key, or cryptographically invalid.
 */
export function verifySignedSkillPayload(
  payload: string,
  signature: SkillManifestSignature | null | undefined,
  trustedKeys: ReadonlyArray<SkillSigningPublicKey>,
  options?: VerifySignedSkillPayloadOptions,
): VerifySignedSkillPayloadResult {
  const requireActiveKey = options?.requireActiveKey ?? true;
  const verifyDerivedKeyId = options?.verifyDerivedKeyId ?? true;
  const verifySig: Ed25519SignatureVerifier =
    options?.verifySignature ?? verifyEd25519Signature;

  if (!Array.isArray(trustedKeys) || trustedKeys.length === 0) {
    return { ok: false, reason: 'No trusted signing keys configured' };
  }
  if (!signature) {
    return {
      ok: false,
      reason: 'Missing Ed25519 signature (unsigned downgrade rejected while signing keys are pinned)',
    };
  }
  const parsedSig = SkillManifestSignatureSchema.safeParse(signature);
  if (!parsedSig.success) {
    return { ok: false, reason: 'Malformed Ed25519 signature object' };
  }

  if (options?.revokedKeyIds?.has(parsedSig.data.keyId)) {
    return {
      ok: false,
      reason: `Signing key "${parsedSig.data.keyId}" has been revoked`,
    };
  }

  const key = trustedKeys.find((k) => k.keyId === parsedSig.data.keyId);
  if (!key) {
    return {
      ok: false,
      reason: `Unknown signing keyId "${parsedSig.data.keyId}"`,
    };
  }
  if (requireActiveKey && !key.active) {
    return {
      ok: false,
      reason: `Signing key "${key.keyId}" is inactive`,
    };
  }

  const keyCheck = validateSingleEd25519SigningKey(key, verifyDerivedKeyId);
  if (!keyCheck.ok) {
    return { ok: false, reason: keyCheck.reason };
  }

  if (!verifySig(keyCheck.normPem, payload, parsedSig.data.value)) {
    return {
      ok: false,
      reason: `Ed25519 signature verification failed for keyId "${key.keyId}"`,
    };
  }

  return { ok: true, verifiedByKeyId: key.keyId };
}

export interface ManifestFreshnessState {
  lastGeneratedAt?: string | null;
  lastManifestHash?: string | null;
  lastKeysetVersion?: number | null;
}

export interface ManifestFreshnessOptions {
  now?: number | Date;
  maxFutureSkewMs?: number;
}

export interface ManifestFreshnessResult {
  ok: boolean;
  reason?: string;
}

/**
 * Enforces monotonic manifest freshness and rollback protection across sync cycles:
 * rejects unparseable timestamps, far-future timestamps, timestamp rollback,
 * conflicting hashes at an identical timestamp, and keysetVersion rollback.
 */
export function validateManifestFreshness(
  manifest: {
    generatedAt: string;
    manifestHash?: string | null;
    keysetVersion?: number | null;
  },
  previous: ManifestFreshnessState | null | undefined,
  options?: ManifestFreshnessOptions,
): ManifestFreshnessResult {
  const nowMs =
    options?.now instanceof Date
      ? options.now.getTime()
      : typeof options?.now === 'number'
        ? options.now
        : Date.now();
  const maxFutureSkewMs = options?.maxFutureSkewMs ?? DEFAULT_CLOCK_SKEW_MS;

  const currentMs = Date.parse(manifest.generatedAt);
  if (!Number.isFinite(currentMs)) {
    return { ok: false, reason: 'Manifest generatedAt is not a valid ISO-8601 timestamp' };
  }
  if (currentMs > nowMs + maxFutureSkewMs) {
    return { ok: false, reason: 'Manifest generatedAt is unreasonably far in the future' };
  }

  if (previous?.lastGeneratedAt) {
    const prevMs = Date.parse(previous.lastGeneratedAt);
    if (Number.isFinite(prevMs)) {
      if (currentMs < prevMs) {
        return {
          ok: false,
          reason: `Manifest rollback rejected: generatedAt (${manifest.generatedAt}) predates last applied (${previous.lastGeneratedAt})`,
        };
      }
      if (
        currentMs === prevMs &&
        manifest.manifestHash &&
        previous.lastManifestHash &&
        manifest.manifestHash.toLowerCase() !== previous.lastManifestHash.toLowerCase()
      ) {
        return {
          ok: false,
          reason: 'Manifest replay/equivocation rejected: manifestHash changed at identical generatedAt',
        };
      }
    }
  }

  if (typeof previous?.lastKeysetVersion === 'number') {
    if (
      typeof manifest.keysetVersion !== 'number' ||
      !Number.isInteger(manifest.keysetVersion) ||
      manifest.keysetVersion < 1
    ) {
      return {
        ok: false,
        reason: `Manifest keysetVersion is required once pinned (previous ${previous.lastKeysetVersion})`,
      };
    }
    if (manifest.keysetVersion < previous.lastKeysetVersion) {
      return {
        ok: false,
        reason: `Manifest keysetVersion rollback rejected (${manifest.keysetVersion} < ${previous.lastKeysetVersion})`,
      };
    }
  } else if (
    manifest.keysetVersion !== undefined &&
    manifest.keysetVersion !== null &&
    (!Number.isInteger(manifest.keysetVersion) || manifest.keysetVersion < 1)
  ) {
    return {
      ok: false,
      reason: 'Manifest keysetVersion must be a positive integer',
    };
  }

  return { ok: true };
}
