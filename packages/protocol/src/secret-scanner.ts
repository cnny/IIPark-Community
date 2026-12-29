import type { SecretFinding } from './skills.js';

const PLACEHOLDER_TOKEN_WORDS =
  '(?:example|sample|dummy|placeholder|changeme|change[_-]?me|replace[_-]?(?:me|with|this)|your|my|test|fake|mock|demo|redacted|masked|secret|token|key|api[_-]?key|password|passwd|pass|pwd|value|here|xxx+)';

/**
 * Strictly anchored placeholder value matcher so real secrets that merely contain
 * substrings like "example" or "your_" cannot bypass scanning.
 */
export const PLACEHOLDER_VALUE_RE = new RegExp(
  `^(?:` +
    `<[^>]+>|` +
    `\\$\\{[^}]+\\}|` +
    `\\{\\{[^}]+\\}\\}|` +
    `\\{[A-Za-z0-9_.-]+\\}|` +
    `\\$[A-Za-z_][A-Za-z0-9_]*|` +
    `process\\.env\\.[A-Za-z0-9_]+|` +
    `\\[REDACTED:[^\\]]+\\]|` +
    `\\*{4,}|` +
    `x{4,}|` +
    `(?:example|sample|dummy|placeholder|changeme|change[_-]?me|replace[_-]?(?:me|with|this)|your|redacted|masked)(?:[_-](?:${PLACEHOLDER_TOKEN_WORDS}|[a-z]+)){0,4}|` +
    `(?:fake|mock|demo|test)[_-](?:${PLACEHOLDER_TOKEN_WORDS})(?:[_-](?:${PLACEHOLDER_TOKEN_WORDS}|[a-z]+)){0,3}|` +
    `null|none|undefined|true|false|string|number|boolean|object|unknown|optional|required` +
  `)$`,
  'i',
);

/**
 * Anchored Chinese placeholder matcher: only exempts obvious placeholder phrases,
 * never arbitrary real secrets that happen to contain a CJK character.
 */
const ZH_PLACEHOLDER_VALUE_RE =
  /^(?:请(?:填写|替换|输入|配置|设置|填入|修改)(?:为)?[\u4e00-\u9fffA-Za-z0-9_-]{0,16}|(?:你的|您的|示例|测试|占位|默认|模拟|假)(?:的)?(?:占位符|密钥|秘钥|密码|口令|令牌|凭据|凭证|内容|值|token|key|secret|password|api[_-]?key)|占位符)$/i;

const MEMBER_EXPRESSION_RE =
  /^[A-Za-z_$][A-Za-z0-9_$]*(?:\??\.[A-Za-z_$][A-Za-z0-9_$]*)+$/;

const SIMPLE_IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const PASCAL_OR_TYPE_IDENTIFIER_RE =
  /^[A-Z][a-z]+(?:[A-Z][A-Za-z]*)*$/;

const CAMEL_IDENTIFIER_NO_DIGITS_RE =
  /^[a-z]+(?:[A-Z][a-z]+)+$/;

const SNAKE_IDENTIFIER_NO_DIGITS_RE =
  /^[a-z]+(?:_[a-z]+)+$/;

const SCREAMING_SNAKE_IDENTIFIER_NO_DIGITS_RE =
  /^[A-Z]+(?:_[A-Z]+)+$/;

const TYPED_ARRAY_TYPE_RE =
  /^(?:Big)?(?:U?int|Float)(?:8|16|32|64)(?:Clamped)?Array$/;

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

const FILESYSTEM_PATH_VALUE_RE =
  /^(?:\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+|\.\.?[\\/][A-Za-z0-9._/\\-]+|~[\\/][A-Za-z0-9._/\\-]+|[A-Za-z]:[\\/][A-Za-z0-9._/\\ -]+)$/;

const RELATIVE_SLASH_PATH_RE =
  /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+$/;

// Bounded label repetition (max 4 words of max 20 chars) guarantees O(1) per BEGIN/END marker.
const PEM_PRIVATE_KEY_HEADER_RE =
  /-----BEGIN (?:[A-Z0-9-]{1,20} ){0,4}PRIVATE KEY(?: BLOCK)?-----/g;
const PEM_PRIVATE_KEY_FOOTER_RE =
  /-----END (?:[A-Z0-9-]{1,20} ){0,4}PRIVATE KEY(?: BLOCK)?-----/g;

// Matches snake_case, kebab-case, SCREAMING_SNAKE_CASE, and camelCase secret key names
const SECRET_ASSIGNMENT_KEY_RE =
  /^[A-Za-z0-9_-]*(?:password|passwd|db[_-]?pass|pwd|(?:api|access|secret|private|signing|encryption|master|consumer|oauth|stripe|aws)[_-]?key|apikey|(?:client|app|webhook|signing|jwt|session|cookie|token|shared|hmac|master|oauth|api|auth|aws|db)[_-]?secret|[_-]secret|(?:auth|access|refresh|api|node|bot|bearer|session|service|mcp|mcp[_-]?auth|oauth|github|gitlab|slack|npm|pypi|personal[_-]?access|id)[_-]?token)$/i;

// Sound O(n) pre-filter: every branch of SECRET_ASSIGNMENT_KEY_RE contains one of these substrings.
const SECRET_ASSIGNMENT_KEY_HINT_RE = /(?:pass|pwd|key|secret|token)/i;

const ASSIGNMENT_KEY_OP_RE =
  /(?:^|[\s{(,."'`\[])([A-Za-z_][A-Za-z0-9_-]{2,63})["'`]?\]?[ \t]*([:=])[ \t]*/g;

const URI_CANDIDATE_RE =
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|https?|ftps?|smtps?|ldaps?):\/\/[^\s'"`<>)\]}]+/gi;

const BEARER_TOKEN_RE =
  /\b(Bearer[ \t]+)([A-Za-z0-9._~+/=-]{16,})(?=$|[\s"'`,;)}\]])/gi;
const BEARER_TOKEN_TEST_RE =
  /\bBearer[ \t]+[A-Za-z0-9._~+/=-]{16,}(?=$|[\s"'`,;)}\]])/i;
const BEARER_PREFIX_RE = /\bBearer[ \t]/i;
const BEARER_WORD_RE = /\bBearer\b/i;

// Sound O(n) pre-filter covering every prefix required by the 11 SPECIFIC_TOKEN_RULES.
const SPECIFIC_TOKEN_PREFIX_RE =
  /(?:sk-|gh[pousr]_|github_pat_|glpat-|A(?:KIA|SIA|Iza)|xox[baprs]-|[sr]k_live_|npm_|pypi-|eyJ|-----BEGIN )/;

const NON_ASCII_RE = /[^\x00-\x7F]/;

/**
 * Matches any UTF-16 code unit outside the union of:
 * - Tier 1 (strictly NFKC-invariant, non-invisible, non-combining):
 *   ASCII (0000-007F), typographic dashes/quotes/bullet (2013-2015, 2018-201F, 2022),
 *   CJK core punctuation (3001-301F), Hiragana (3041-3096), Katakana (30A1-30FA),
 *   CJK Ext A (3400-4DBF), CJK Unified Ideographs (4E00-9FFF), Hangul Syllables (AC00-D7A3).
 * - Tier 2 (common CJK prose punctuation whose NFKC forms are strictly `, : ( ) ! ? ; ... ' '`):
 *   U+2026 (…), U+3000 (　), U+FF01 (！), U+FF08 (（), U+FF09 (）),
 *   U+FF0C (，), U+FF1A (：), U+FF1B (；), U+FF1F (？).
 * Any invisible/bidi control, combining mark, fullwidth ASCII letter/digit/operator,
 * mathematical alphanumeric, astral surrogate, or other confusable hits this regex.
 */
export const SECURITY_RELEVANT_NON_ASCII_RE =
  /[^\u0000-\u007F\u2013-\u2015\u2018-\u201F\u2022\u2026\u3000-\u301F\u3041-\u3096\u30A1-\u30FA\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7A3\uFF01\uFF08\uFF09\uFF0C\uFF1A\uFF1B\uFF1F]/;

const CJK_PROSE_NFKC_PUNCT_RE = /[\u2026\u3000\uFF01\uFF08\uFF09\uFF0C\uFF1A\uFF1B\uFF1F]/;

// Characters that can compose with adjacent code points under full-string NFKC differently from per-codepoint NFKC.
const COMBINING_OR_JAMO_RE = /[\p{M}\u1100-\u11FF]/u;

/**
 * Comprehensive invisible, zero-width, bidi, soft-hyphen, variation-selector,
 * filler, and Unicode tag control characters stripped before security scanning.
 */
export const ALL_INVISIBLE_AND_BIDI_RE =
  /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]+/gu;

const SINGLE_INVISIBLE_OR_BIDI_RE = new RegExp(
  `^(?:${ALL_INVISIBLE_AND_BIDI_RE.source})$`,
  'u',
);

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function shannonEntropy(value: string): number {
  if (!value) return 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = value.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function countCaseTransitions(value: string): number {
  let transitions = 0;
  let prevCase = 0; // 1 = lower, 2 = upper
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    let cur = 0;
    if (code >= 97 && code <= 122) cur = 1;
    else if (code >= 65 && code <= 90) cur = 2;
    if (cur !== 0) {
      if (prevCase !== 0 && cur !== prevCase) {
        transitions += 1;
      }
      prevCase = cur;
    }
  }
  return transitions;
}

function looksLikeHighEntropySegment(segment: string): boolean {
  if (segment.length < 8) return false;
  const hasLower = /[a-z]/.test(segment);
  const hasUpper = /[A-Z]/.test(segment);
  const hasDigit = /\d/.test(segment);

  // Hex-like token segment of length >= 12 containing digits
  if (segment.length >= 12 && hasDigit && /^[0-9a-fA-F]+$/.test(segment)) {
    return true;
  }
  // Mixed upper + lower + digits (typical base62/JWT/API token chunk)
  if (hasLower && hasUpper && hasDigit && segment.length >= 8) {
    return true;
  }
  // Digits + letters with >= 4 digits (e.g. tok_91a8b7c6d5)
  const digitCount = (segment.match(/\d/g) ?? []).length;
  if (digitCount >= 4 && (hasLower || hasUpper)) {
    return true;
  }
  // High-entropy random mixed-case alpha segment (frequent case flips, unlike normal camelCase)
  if (
    segment.length >= 12 &&
    hasLower &&
    hasUpper &&
    countCaseTransitions(segment) >= 5 &&
    shannonEntropy(segment) >= 3.5
  ) {
    return true;
  }
  return false;
}

function isBenignMemberExpression(candidate: string): boolean {
  if (!MEMBER_EXPRESSION_RE.test(candidate)) return false;

  // Explicit environment variable references are always code, never hardcoded secrets
  if (
    /^(?:process\.env|import\.meta\.env|Bun\.env|Deno\.env)\.[A-Za-z_][A-Za-z0-9_]*$/.test(
      candidate,
    )
  ) {
    return true;
  }

  const segments = candidate.split('.').map((s) => (s.endsWith('?') ? s.slice(0, -1) : s));
  let totalDigits = 0;

  for (const seg of segments) {
    if (!seg) return false;
    if (seg.startsWith('eyJ') && seg.length >= 10) return false;
    if (looksLikeHighEntropySegment(seg)) return false;
    totalDigits += (seg.match(/\d/g) ?? []).length;
  }

  // Dotted tokens with many digits spread across segments (e.g. v1.a9b8.c7d6.e5f4)
  if (totalDigits >= 6) return false;

  // Multi-part dotted token with high overall entropy and long segments (e.g. sig tokens)
  const longSegments = segments.filter((s) => s.length >= 16);
  if (longSegments.length >= 2) return false;

  return true;
}

export function isPlaceholderSecretValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_VALUE_RE.test(trimmed) || ZH_PLACEHOLDER_VALUE_RE.test(trimmed);
}

function isBenignChineseProse(candidate: string): boolean {
  if (!CJK_CHAR_RE.test(candidate)) return false;
  if (ZH_PLACEHOLDER_VALUE_RE.test(candidate)) return true;
  const cjkCount = (candidate.match(/[\u4e00-\u9fff]/g) ?? []).length;
  // Reject prose exemptions if an ASCII secret-like token (6+ chars) is embedded
  const hasAsciiToken = /[A-Za-z0-9_+/=-]{6,}/.test(candidate);
  return cjkCount >= 2 && !hasAsciiToken;
}

export function isBenignUnquotedCodeOrProse(
  candidate: string,
  lineText: string,
  matchEnd: number,
): boolean {
  if (isBenignChineseProse(candidate)) return true;
  // Function call like password: validatePassword(input) — only when callee is a benign identifier/member
  if (
    lineText[matchEnd] === '(' &&
    ((SIMPLE_IDENTIFIER_RE.test(candidate) && !looksLikeHighEntropySegment(candidate)) ||
      isBenignMemberExpression(candidate))
  ) {
    return true;
  }
  // Member/property expression like api_key: ctx.config.apiKey (entropy-hardened against dotted tokens)
  if (isBenignMemberExpression(candidate)) return true;
  // Built-in JS/TS TypedArray type annotations (e.g. `secretKey: Uint8Array`)
  if (TYPED_ARRAY_TYPE_RE.test(candidate)) return true;
  // Pure PascalCase or camelCase TypeScript type/identifier with no digits or secret punctuation
  if (
    PASCAL_OR_TYPE_IDENTIFIER_RE.test(candidate) ||
    CAMEL_IDENTIFIER_NO_DIGITS_RE.test(candidate)
  ) {
    return true;
  }
  // Low-entropy snake_case or SCREAMING_SNAKE_CASE code identifiers (e.g. `env_api_key`, `DEFAULT_TOKEN`)
  if (
    (SNAKE_IDENTIFIER_NO_DIGITS_RE.test(candidate) ||
      SCREAMING_SNAKE_IDENTIFIER_NO_DIGITS_RE.test(candidate)) &&
    !looksLikeHighEntropySegment(candidate) &&
    candidate.length <= 48 &&
    candidate.split('_').every((seg) => seg.length >= 1 && seg.length <= 16)
  ) {
    return true;
  }
  return false;
}

function isPwdFilesystemPath(key: string, candidate: string): boolean {
  const lowerKey = key.toLowerCase();
  if (!lowerKey.endsWith('pwd')) return false;
  if (FILESYSTEM_PATH_VALUE_RE.test(candidate)) return true;
  // Bare `pwd` commonly represents print-working-directory (e.g. `pwd: "apps/server"`)
  if (lowerKey === 'pwd' && RELATIVE_SLASH_PATH_RE.test(candidate)) {
    return true;
  }
  return false;
}

function isDynamicTemplateExpression(templateBody: string): boolean {
  if (!templateBody.includes('${')) return false;
  // Strip `${...}` interpolations linearly (without nested regex backtracking)
  let staticChars = '';
  let i = 0;
  while (i < templateBody.length) {
    if (templateBody[i] === '$' && templateBody[i + 1] === '{') {
      const close = templateBody.indexOf('}', i + 2);
      if (close === -1) {
        staticChars += templateBody.slice(i);
        break;
      }
      i = close + 1;
      continue;
    }
    staticChars += templateBody[i]!;
    i += 1;
  }
  const stripped = staticChars.trim();
  return stripped.length < 4 || /^(?:bearer|basic|token|apikey)$/i.test(stripped);
}

interface TokenSecretRule {
  kind: 'token';
  ruleId: string;
  label: string;
  redactionTag: string;
  pattern: RegExp;
}

const SPECIFIC_TOKEN_RULES: ReadonlyArray<TokenSecretRule> = [
  {
    kind: 'token',
    ruleId: 'anthropic_api_key',
    label: 'Anthropic API Key',
    redactionTag: 'ANTHROPIC_KEY',
    pattern: /\bsk-ant-(?:api\d{2}-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    kind: 'token',
    ruleId: 'openai_api_key',
    label: 'OpenAI API Key',
    redactionTag: 'OPENAI_KEY',
    pattern: /\bsk-(?!ant-)(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    kind: 'token',
    ruleId: 'github_token',
    label: 'GitHub Personal / OAuth Access Token',
    redactionTag: 'GITHUB_TOKEN',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  },
  {
    kind: 'token',
    ruleId: 'gitlab_token',
    label: 'GitLab Personal Access Token',
    redactionTag: 'GITLAB_TOKEN',
    pattern: /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
  },
  {
    kind: 'token',
    ruleId: 'aws_access_key',
    label: 'AWS Access Key ID',
    redactionTag: 'AWS_ACCESS_KEY',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    kind: 'token',
    ruleId: 'google_api_key',
    label: 'Google API Key',
    redactionTag: 'GOOGLE_API_KEY',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    kind: 'token',
    ruleId: 'slack_token',
    label: 'Slack Token',
    redactionTag: 'SLACK_TOKEN',
    pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  },
  {
    kind: 'token',
    ruleId: 'stripe_live_key',
    label: 'Stripe Live Key',
    redactionTag: 'STRIPE_KEY',
    pattern: /\b[sr]k_live_[0-9A-Za-z]{16,}\b/g,
  },
  {
    kind: 'token',
    ruleId: 'package_registry_token',
    label: 'Package Registry Token',
    redactionTag: 'PACKAGE_TOKEN',
    pattern: /\b(?:npm_[A-Za-z0-9]{24,}|pypi-[A-Za-z0-9_-]{24,})\b/g,
  },
  {
    kind: 'token',
    ruleId: 'jwt_token',
    label: 'Hardcoded JWT Token',
    redactionTag: 'JWT',
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    kind: 'token',
    ruleId: 'pem_private_key',
    label: 'PEM Private Key',
    redactionTag: 'PRIVATE_KEY',
    pattern: PEM_PRIVATE_KEY_HEADER_RE,
  },
];

interface CredentialUrlMatch {
  ruleId: 'remote_db_credential_url' | 'url_basic_auth';
  label: string;
  redactionTag: 'CREDENTIAL';
  matchStart: number;
  matchEnd: number;
  secretStart: number;
  secretEnd: number;
  secretValue: string;
}

function extractHostFromHostPort(hostPort: string): string {
  if (!hostPort) return '';
  if (hostPort.startsWith('[')) {
    const closeBracket = hostPort.indexOf(']');
    if (closeBracket === -1) return '';
    return hostPort.slice(0, closeBracket + 1).toLowerCase();
  }
  const colon = hostPort.indexOf(':');
  return (colon === -1 ? hostPort : hostPort.slice(0, colon)).toLowerCase();
}

function scanCredentialUrlsInLine(line: string): CredentialUrlMatch[] {
  if (!line.includes('://') || !line.includes('@')) return [];
  const matches: CredentialUrlMatch[] = [];
  URI_CANDIDATE_RE.lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = URI_CANDIDATE_RE.exec(line)) !== null) {
    let raw = m[0];
    while (raw.length > 0 && '.,;:!?'.includes(raw[raw.length - 1]!)) {
      raw = raw.slice(0, -1);
    }
    const schemeEnd = raw.indexOf('://');
    if (schemeEnd <= 0) continue;

    const scheme = raw.slice(0, schemeEnd).toLowerCase();
    const authorityStart = schemeEnd + 3;
    let authorityEnd = raw.length;
    for (let i = authorityStart; i < raw.length; i += 1) {
      const ch = raw[i]!;
      if (ch === '/' || ch === '?' || ch === '#') {
        authorityEnd = i;
        break;
      }
    }

    const authority = raw.slice(authorityStart, authorityEnd);
    const atIdx = authority.lastIndexOf('@');
    if (atIdx <= 0) continue;

    const userinfo = authority.slice(0, atIdx);
    const hostPort = authority.slice(atIdx + 1);
    const hostname = extractHostFromHostPort(hostPort);
    if (!hostname || LOOPBACK_HOSTS.has(hostname)) continue;

    const isHttp = scheme === 'http' || scheme === 'https';
    const ruleId = isHttp ? 'url_basic_auth' : 'remote_db_credential_url';
    const label = isHttp
      ? 'URL with Embedded Basic-Auth Credentials'
      : 'Database URL with Embedded Credentials';

    const colonIdx = userinfo.indexOf(':');
    if (colonIdx !== -1) {
      // Supports BOTH `user:pass@host` AND empty-user `:pass@host` (e.g. `redis://:pass@host`)
      const password = userinfo.slice(colonIdx + 1);
      const minLen = isHttp ? 3 : 4;
      if (
        password.length < minLen ||
        password.includes('[REDACTED:') ||
        isPlaceholderSecretValue(password)
      ) {
        continue;
      }
      const secretStart = m.index + authorityStart + colonIdx + 1;
      const secretEnd = m.index + authorityStart + atIdx;
      matches.push({
        ruleId,
        label,
        redactionTag: 'CREDENTIAL',
        matchStart: m.index,
        matchEnd: m.index + raw.length,
        secretStart,
        secretEnd,
        secretValue: password,
      });
    } else if (
      userinfo.length >= 16 &&
      !userinfo.includes('[REDACTED:') &&
      !isPlaceholderSecretValue(userinfo) &&
      looksLikeHighEntropySegment(userinfo)
    ) {
      // Token-only userinfo like `https://<token>@host/path`
      const secretStart = m.index + authorityStart;
      const secretEnd = m.index + authorityStart + atIdx;
      matches.push({
        ruleId,
        label,
        redactionTag: 'CREDENTIAL',
        matchStart: m.index,
        matchEnd: m.index + raw.length,
        secretStart,
        secretEnd,
        secretValue: userinfo,
      });
    }
  }

  return matches;
}

interface AssignmentSecretMatch {
  key: string;
  value: string;
  matchStart: number;
  matchEnd: number;
  secretStart: number;
  secretEnd: number;
}

function scanSecretAssignmentsInLine(line: string): AssignmentSecretMatch[] {
  if ((!line.includes('=') && !line.includes(':')) || !SECRET_ASSIGNMENT_KEY_HINT_RE.test(line)) {
    return [];
  }
  const results: AssignmentSecretMatch[] = [];
  ASSIGNMENT_KEY_OP_RE.lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = ASSIGNMENT_KEY_OP_RE.exec(line)) !== null) {
    const key = m[1]!;
    const op = m[2]!;
    if (!SECRET_ASSIGNMENT_KEY_RE.test(key)) continue;

    let valStart = m.index + m[0].length;
    if (op === ':' && line[valStart] === '/' && line[valStart + 1] === '/') {
      continue;
    }
    // Support comparison literals like `jwtSecret === "hardcoded_secret_123"`
    if (op === '=' && line[valStart] === '=') {
      while (valStart < line.length && line[valStart] === '=') {
        valStart += 1;
      }
      while (valStart < line.length && (line[valStart] === ' ' || line[valStart] === '\t')) {
        valStart += 1;
      }
    }
    if (valStart >= line.length) continue;

    const firstChar = line[valStart]!;
    if (firstChar === '"' || firstChar === "'" || firstChar === '`') {
      // Structured delimited scan supporting spaces & escaped quotes inside `"..."`, `'...'`, `` `...` ``
      let j = valStart + 1;
      let closed = false;
      while (j < line.length) {
        const ch = line[j]!;
        if (ch === '\\' && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (ch === firstChar) {
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) continue;

      const value = line.slice(valStart + 1, j);
      const trimmed = value.trim();
      ASSIGNMENT_KEY_OP_RE.lastIndex = j + 1;

      if (trimmed.length < 8) continue;
      if (value.includes('[REDACTED:')) continue;
      if (isPlaceholderSecretValue(trimmed)) continue;
      if (isPwdFilesystemPath(key, trimmed)) continue;
      if (isBenignChineseProse(trimmed)) continue;
      if (firstChar === '`' && isDynamicTemplateExpression(value)) continue;

      results.push({
        key,
        value,
        matchStart: m.index,
        matchEnd: j + 1,
        secretStart: valStart + 1,
        secretEnd: j,
      });
      continue;
    }

    // Unquoted value scan
    let j = valStart;
    while (j < line.length && !/[\s'"`#,;{}()[\]<>|&]/.test(line[j]!)) {
      j += 1;
    }
    const rawValue = line.slice(valStart, j);
    if (!rawValue) continue;
    ASSIGNMENT_KEY_OP_RE.lastIndex = j;

    const trailingMatch = /([.,;:!?)]+)$/.exec(rawValue);
    const trailingLen = trailingMatch ? trailingMatch[1]!.length : 0;
    const candidate = trailingLen > 0 ? rawValue.slice(0, -trailingLen) : rawValue;
    if (candidate.length < 8) continue;
    if (candidate.includes('[REDACTED:')) continue;
    if (isPlaceholderSecretValue(candidate)) continue;
    if (isPwdFilesystemPath(key, candidate)) continue;
    if (isBenignUnquotedCodeOrProse(candidate, line, j)) continue;

    results.push({
      key,
      value: candidate,
      matchStart: m.index,
      matchEnd: valStart + candidate.length,
      secretStart: valStart,
      secretEnd: valStart + candidate.length,
    });
  }

  return results;
}

const SPECIFIC_TOKEN_TEST_PATTERNS: ReadonlyArray<RegExp> = SPECIFIC_TOKEN_RULES.map(
  (rule) => new RegExp(rule.pattern.source, rule.pattern.flags.replace(/g/g, '')),
);

function hasSpecificTokenMatch(candidate: string): boolean {
  if (!SPECIFIC_TOKEN_PREFIX_RE.test(candidate)) return false;
  for (const pattern of SPECIFIC_TOKEN_TEST_PATTERNS) {
    if (pattern.test(candidate)) {
      return true;
    }
  }
  return false;
}

function hasSpecificCredentialMatch(candidate: string): boolean {
  if (hasSpecificTokenMatch(candidate)) {
    return true;
  }
  if (BEARER_TOKEN_TEST_RE.test(candidate)) {
    return true;
  }
  if (scanCredentialUrlsInLine(candidate).length > 0) {
    return true;
  }
  return false;
}

function findPemPrivateKeySpans(text: string): Array<{ start: number; end: number }> {
  if (!text.includes('PRIVATE KEY')) return [];

  const begins: Array<{ start: number; end: number }> = [];
  PEM_PRIVATE_KEY_HEADER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PEM_PRIVATE_KEY_HEADER_RE.exec(text)) !== null) {
    begins.push({ start: m.index, end: m.index + m[0].length });
  }
  if (begins.length === 0) return [];

  const ends: Array<{ start: number; end: number }> = [];
  PEM_PRIVATE_KEY_FOOTER_RE.lastIndex = 0;
  while ((m = PEM_PRIVATE_KEY_FOOTER_RE.exec(text)) !== null) {
    ends.push({ start: m.index, end: m.index + m[0].length });
  }
  if (ends.length === 0) return [];

  const spans: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  let ei = 0;

  for (let bi = 0; bi < begins.length; bi += 1) {
    const b = begins[bi]!;
    if (b.start < cursor) continue;
    while (ei < ends.length && ends[ei]!.start < b.end) {
      ei += 1;
    }
    if (ei >= ends.length) break;
    const e = ends[ei]!;
    ei += 1;
    spans.push({ start: b.start, end: e.end });
    cursor = e.end;
  }

  return spans;
}

/**
 * Redacts complete multi-line PEM private key blocks in strictly O(n) worst-case time
 * (immune to quadratic backtracking on repeated unclosed BEGIN headers).
 */
function redactPemPrivateKeyBlocks(text: string): string {
  const spans = findPemPrivateKeySpans(text);
  if (spans.length === 0) return text;
  return applySpanReplacements(
    text,
    spans.map((s) => ({ start: s.start, end: s.end, replacement: '[REDACTED:PRIVATE_KEY]' })),
  );
}

/**
 * Produces an opaque, non-leaking redaction marker for scan reports.
 * Never exposes any raw prefix or suffix characters of a matched secret.
 */
export function redactSecretSnippet(_raw: string, tag?: string): string {
  if (tag) {
    const safeTag = tag.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (safeTag) {
      return `[REDACTED:${safeTag}]`;
    }
  }
  return '[REDACTED:SECRET]';
}

function normalizeForShadowSecretScan(text: string): string {
  return text
    .replace(ALL_INVISIBLE_AND_BIDI_RE, '')
    .normalize('NFKC')
    .replace(ALL_INVISIBLE_AND_BIDI_RE, '');
}

interface NormalizedScanView {
  normalized: string;
  origStarts: number[];
  origEnds: number[];
}

function hasAsciiSecretContextForCjkPunct(text: string): boolean {
  return (
    SECRET_ASSIGNMENT_KEY_HINT_RE.test(text) ||
    BEARER_WORD_RE.test(text) ||
    (text.includes('//') && text.includes('@')) ||
    text.includes('-----')
  );
}

/**
 * Sound O(n) pre-check deciding whether invisible-char stripping + NFKC normalization
 * could possibly expose any secret match not already caught on the raw string.
 * Ordinary CJK prose with standard Chinese punctuation (`，：（）！？；…`) stays on
 * the zero-allocation fast path unless paired with an ASCII secret context (e.g.
 * `api_key：...`, `（password=...`, `Bearer ...，`).
 */
function needsNormalizedSecretRedaction(text: string): boolean {
  if (!NON_ASCII_RE.test(text)) return false;
  if (SECURITY_RELEVANT_NON_ASCII_RE.test(text)) return true;
  return hasAsciiSecretContextForCjkPunct(text) && CJK_PROSE_NFKC_PUNCT_RE.test(text);
}

function hasLineSecretCandidate(text: string): boolean {
  return (
    SPECIFIC_TOKEN_PREFIX_RE.test(text) ||
    BEARER_PREFIX_RE.test(text) ||
    (text.includes('://') && text.includes('@')) ||
    ((text.includes('=') || text.includes(':')) && SECRET_ASSIGNMENT_KEY_HINT_RE.test(text))
  );
}

function hasPemBlockCandidate(text: string): boolean {
  return text.includes('PRIVATE KEY') && text.includes('-----');
}

function buildNormalizedScanView(text: string): NormalizedScanView {
  const chunks: string[] = [];
  const origStarts: number[] = [];
  const origEnds: number[] = [];

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const origStart = i;
    const origEnd = i + step;
    const rawChar = text.slice(origStart, origEnd);
    i = origEnd;

    if (SINGLE_INVISIBLE_OR_BIDI_RE.test(rawChar)) {
      continue;
    }
    const normChar = rawChar.normalize('NFKC').replace(ALL_INVISIBLE_AND_BIDI_RE, '');
    if (!normChar) continue;
    chunks.push(normChar);
    for (let k = 0; k < normChar.length; k += 1) {
      origStarts.push(origStart);
      origEnds.push(origEnd);
    }
  }

  return {
    normalized: chunks.join(''),
    origStarts,
    origEnds,
  };
}

function collectSecretReplacementSpansInLine(
  line: string,
): Array<{ start: number; end: number; replacement: string }> {
  const replacements: Array<{ start: number; end: number; replacement: string }> = [];

  // 1. Specific token rules (guarded by single combined prefix check)
  if (SPECIFIC_TOKEN_PREFIX_RE.test(line)) {
    for (const rule of SPECIFIC_TOKEN_RULES) {
      rule.pattern.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.pattern.exec(line)) !== null) {
        if (m[0].length === 0) {
          rule.pattern.lastIndex += 1;
          continue;
        }
        replacements.push({
          start: m.index,
          end: m.index + m[0].length,
          replacement: `[REDACTED:${rule.redactionTag}]`,
        });
      }
    }
  }

  // 2. Case-insensitive Bearer tokens
  if (BEARER_PREFIX_RE.test(line)) {
    BEARER_TOKEN_RE.lastIndex = 0;
    let bearerMatch: RegExpExecArray | null;
    while ((bearerMatch = BEARER_TOKEN_RE.exec(line)) !== null) {
      const prefix = bearerMatch[1] ?? '';
      const token = bearerMatch[2] ?? '';
      if (token.includes('[REDACTED:') || isPlaceholderSecretValue(token)) continue;
      if (hasSpecificTokenMatch(token)) continue;
      replacements.push({
        start: bearerMatch.index + prefix.length,
        end: bearerMatch.index + bearerMatch[0].length,
        replacement: '[REDACTED:BEARER_TOKEN]',
      });
    }
  }

  // 3. Structured URI credential redaction
  for (const urlMatch of scanCredentialUrlsInLine(line)) {
    replacements.push({
      start: urlMatch.secretStart,
      end: urlMatch.secretEnd,
      replacement: `[REDACTED:${urlMatch.redactionTag}]`,
    });
  }

  // 4. Structured secret assignment redaction
  for (const assignMatch of scanSecretAssignmentsInLine(line)) {
    if (hasSpecificCredentialMatch(assignMatch.value)) continue;
    replacements.push({
      start: assignMatch.secretStart,
      end: assignMatch.secretEnd,
      replacement: '[REDACTED:SECRET]',
    });
  }

  return replacements;
}

function scanSecretsPass(
  text: string,
  findings: SecretFinding[],
  seenRuleLines: Set<string>,
  dedupeByRuleLineOnly: boolean,
): void {
  const hasTokenPrefix = SPECIFIC_TOKEN_PREFIX_RE.test(text);
  const hasBearerPrefix = BEARER_PREFIX_RE.test(text);
  const hasUrlCandidate = text.includes('://') && text.includes('@');
  const hasAssignCandidate =
    (text.includes('=') || text.includes(':')) && SECRET_ASSIGNMENT_KEY_HINT_RE.test(text);
  if (!hasTokenPrefix && !hasBearerPrefix && !hasUrlCandidate && !hasAssignCandidate) {
    return;
  }

  const lines = text.split(/\r?\n/);

  const pushFinding = (
    ruleId: string,
    label: string,
    redactionTag: string,
    line: number,
    spanStart: number,
    spanEnd: number,
  ) => {
    const ruleLineKey = `${ruleId}:${line}`;
    if (dedupeByRuleLineOnly && seenRuleLines.has(ruleLineKey)) return;
    const spanKey = `${ruleLineKey}:${spanStart}:${spanEnd}`;
    if (seenRuleLines.has(spanKey)) return;
    seenRuleLines.add(ruleLineKey);
    seenRuleLines.add(spanKey);
    findings.push({
      ruleId,
      label,
      line,
      snippet: redactSecretSnippet('', redactionTag),
    });
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const lineText = lines[lineIdx]!;
    if (!lineText) continue;
    const lineNum = lineIdx + 1;

    // 1. Specific token rules (API keys, JWTs, PEM headers)
    if (hasTokenPrefix && SPECIFIC_TOKEN_PREFIX_RE.test(lineText)) {
      for (const rule of SPECIFIC_TOKEN_RULES) {
        rule.pattern.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = rule.pattern.exec(lineText)) !== null) {
          pushFinding(
            rule.ruleId,
            rule.label,
            rule.redactionTag,
            lineNum,
            match.index,
            match.index + match[0].length,
          );
        }
      }
    }

    // 2. Case-insensitive Bearer tokens
    if (hasBearerPrefix && BEARER_PREFIX_RE.test(lineText)) {
      BEARER_TOKEN_RE.lastIndex = 0;
      let bearerMatch: RegExpExecArray | null;
      while ((bearerMatch = BEARER_TOKEN_RE.exec(lineText)) !== null) {
        const token = bearerMatch[2] ?? '';
        if (token.includes('[REDACTED:') || isPlaceholderSecretValue(token)) continue;
        if (hasSpecificTokenMatch(token)) continue;
        pushFinding(
          'bearer_token',
          'Hardcoded Bearer Token',
          'BEARER_TOKEN',
          lineNum,
          bearerMatch.index,
          bearerMatch.index + bearerMatch[0].length,
        );
      }
    }

    // 3. Structured URI credential scanning (supports empty-user `redis://:pass@host`)
    if (hasUrlCandidate) {
      for (const urlMatch of scanCredentialUrlsInLine(lineText)) {
        pushFinding(
          urlMatch.ruleId,
          urlMatch.label,
          urlMatch.redactionTag,
          lineNum,
          urlMatch.matchStart,
          urlMatch.matchEnd,
        );
      }
    }

    // 4. Structured secret assignment scanning (quoted with spaces, backticks, unquoted, camelCase keys)
    if (hasAssignCandidate) {
      for (const assign of scanSecretAssignmentsInLine(lineText)) {
        if (hasSpecificCredentialMatch(assign.value)) continue;
        pushFinding(
          'password_assignment',
          'Hardcoded Password or Secret Assignment',
          'SECRET',
          lineNum,
          assign.matchStart,
          assign.matchEnd,
        );
      }
    }
  }
}

/**
 * Internal helper allowing callers that already computed `normalizeForSecurityScan(text)`
 * (such as `knowledge-sanitizer.ts`) to avoid duplicating full-text NFKC normalization.
 */
export function scanForSecretsWithNormalized(
  text: string,
  preNormalized?: string,
): SecretFinding[] {
  if (!text) return [];
  const findings: SecretFinding[] = [];
  const seen = new Set<string>();

  scanSecretsPass(text, findings, seen, false);

  if (preNormalized !== undefined) {
    if (preNormalized !== text) {
      scanSecretsPass(preNormalized, findings, seen, true);
    }
    return findings;
  }

  // Shadow pass after NFKC normalization & invisible-char stripping prevents Unicode smuggling bypasses
  if (needsNormalizedSecretRedaction(text)) {
    const normalized = normalizeForShadowSecretScan(text);
    if (normalized !== text) {
      scanSecretsPass(normalized, findings, seen, true);
    }
  }

  return findings;
}

/**
 * Single source of truth for scanning hardcoded credentials, API keys, tokens,
 * PEM private keys, credential URLs, and secret assignments across IIPark.
 */
export function scanForSecrets(text: string): SecretFinding[] {
  return scanForSecretsWithNormalized(text);
}

function applySpanReplacements(
  line: string,
  replacements: Array<{ start: number; end: number; replacement: string }>,
): string {
  if (replacements.length === 0) return line;
  const sorted = [...replacements].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: string[] = [];
  let cursor = 0;
  for (const rep of sorted) {
    if (rep.start < cursor || rep.end <= rep.start) continue;
    out.push(line.slice(cursor, rep.start), rep.replacement);
    cursor = rep.end;
  }
  out.push(line.slice(cursor));
  return out.join('');
}

function redactSecretsRaw(text: string): string {
  // Redact complete multi-line PEM private key blocks first in O(n)
  const withPemRedacted = redactPemPrivateKeyBlocks(text);

  const hasTokenPrefix = SPECIFIC_TOKEN_PREFIX_RE.test(withPemRedacted);
  const hasBearerPrefix = BEARER_PREFIX_RE.test(withPemRedacted);
  const hasUrlCandidate = withPemRedacted.includes('://') && withPemRedacted.includes('@');
  const hasAssignCandidate =
    (withPemRedacted.includes('=') || withPemRedacted.includes(':')) &&
    SECRET_ASSIGNMENT_KEY_HINT_RE.test(withPemRedacted);
  if (!hasTokenPrefix && !hasBearerPrefix && !hasUrlCandidate && !hasAssignCandidate) {
    return withPemRedacted;
  }

  const segments = withPemRedacted.split(/(\r?\n)/);
  let changed = false;

  for (let i = 0; i < segments.length; i += 2) {
    const originalLine = segments[i]!;
    if (!originalLine) continue;
    let line = originalLine;

    // 1. Specific token rules (guarded by combined prefix check)
    if (hasTokenPrefix && SPECIFIC_TOKEN_PREFIX_RE.test(line)) {
      for (const rule of SPECIFIC_TOKEN_RULES) {
        rule.pattern.lastIndex = 0;
        line = line.replace(rule.pattern, `[REDACTED:${rule.redactionTag}]`);
      }
    }

    // 2. Case-insensitive Bearer tokens
    if (hasBearerPrefix && BEARER_PREFIX_RE.test(line)) {
      BEARER_TOKEN_RE.lastIndex = 0;
      line = line.replace(BEARER_TOKEN_RE, (full, prefix: string, token: string) =>
        token.includes('[REDACTED:') || isPlaceholderSecretValue(token)
          ? full
          : `${prefix}[REDACTED:BEARER_TOKEN]`,
      );
    }

    // 3. Structured URI credential redaction
    if (hasUrlCandidate) {
      const urlMatches = scanCredentialUrlsInLine(line);
      if (urlMatches.length > 0) {
        line = applySpanReplacements(
          line,
          urlMatches.map((m) => ({
            start: m.secretStart,
            end: m.secretEnd,
            replacement: `[REDACTED:${m.redactionTag}]`,
          })),
        );
      }
    }

    // 4. Structured secret assignment redaction
    if (hasAssignCandidate) {
      const assignMatches = scanSecretAssignmentsInLine(line);
      if (assignMatches.length > 0) {
        line = applySpanReplacements(
          line,
          assignMatches.map((m) => ({
            start: m.secretStart,
            end: m.secretEnd,
            replacement: '[REDACTED:SECRET]',
          })),
        );
      }
    }

    if (line !== originalLine) {
      segments[i] = line;
      changed = true;
    }
  }

  return changed ? segments.join('') : withPemRedacted;
}

/**
 * Redacts all hardcoded secrets matched by the unified secret rule table,
 * reusing the exact same placeholder, path, and benign-code exemptions as `scanForSecrets`.
 * Also catches secrets smuggled via invisible/zero-width/bidi characters or NFKC
 * compatibility characters by mapping normalized secret spans back to original offsets
 * without mutating non-secret Unicode text (e.g. CJK punctuation or compound emoji).
 */
export function redactSecretsInText(text: string): string {
  if (!text) return text;

  let current = redactSecretsRaw(text);
  if (!needsNormalizedSecretRedaction(current)) {
    return current;
  }

  let fullNormalized = normalizeForShadowSecretScan(current);
  if (fullNormalized === current) {
    return current;
  }

  // Mapped PEM pass: only build the per-codepoint view when a normalized PEM block actually matches
  if (hasPemBlockCandidate(fullNormalized) && findPemPrivateKeySpans(fullNormalized).length > 0) {
    const fullView = buildNormalizedScanView(current);
    if (fullView.normalized !== current) {
      const pemSpans = findPemPrivateKeySpans(fullView.normalized);
      if (pemSpans.length > 0) {
        const mappedPem = pemSpans
          .filter((s) => s.end > s.start && s.end <= fullView.origEnds.length)
          .map((s) => ({
            start: fullView.origStarts[s.start]!,
            end: fullView.origEnds[s.end - 1]!,
            replacement: '[REDACTED:PRIVATE_KEY]',
          }));
        const next = applySpanReplacements(current, mappedPem);
        if (next !== current) {
          current = next;
          if (!needsNormalizedSecretRedaction(current)) {
            return current;
          }
          fullNormalized = normalizeForShadowSecretScan(current);
          if (fullNormalized === current) {
            return current;
          }
        }
      }
    }
  }

  // Skip line splitting and per-codepoint view construction entirely when normalized text has no secret candidates
  if (!hasLineSecretCandidate(fullNormalized)) {
    return current;
  }

  // Per-line mapped pass for invisible/NFKC-smuggled tokens, URLs, and assignments
  const segments = current.split(/(\r?\n)/);
  let changed = false;
  for (let i = 0; i < segments.length; i += 2) {
    const line = segments[i]!;
    if (!line || !needsNormalizedSecretRedaction(line)) continue;
    const normLine = normalizeForShadowSecretScan(line);
    if (normLine === line || !hasLineSecretCandidate(normLine)) continue;

    const quickSpans = collectSecretReplacementSpansInLine(normLine);
    if (quickSpans.length === 0 && !COMBINING_OR_JAMO_RE.test(line)) continue;

    const view = buildNormalizedScanView(line);
    if (view.normalized === line) continue;
    const normSpans =
      view.normalized === normLine
        ? quickSpans
        : collectSecretReplacementSpansInLine(view.normalized);
    if (normSpans.length === 0) continue;

    const mapped = normSpans
      .filter((s) => s.end > s.start && s.end <= view.origEnds.length)
      .map((s) => ({
        start: view.origStarts[s.start]!,
        end: view.origEnds[s.end - 1]!,
        replacement: s.replacement,
      }));
    if (mapped.length > 0) {
      segments[i] = applySpanReplacements(line, mapped);
      changed = true;
    }
  }

  return changed ? segments.join('') : current;
}
