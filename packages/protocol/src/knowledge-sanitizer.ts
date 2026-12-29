import {
  ALL_INVISIBLE_AND_BIDI_RE,
  SECURITY_RELEVANT_NON_ASCII_RE,
  isPlaceholderSecretValue,
  redactSecretSnippet,
  redactSecretsInText,
  scanForSecrets,
  scanForSecretsWithNormalized,
} from './secret-scanner.js';
import type { SecretFinding } from './skills.js';

/**
 * Dangerous invisible/bidi/zero-width control characters that directly trigger
 * an L0 `invisible_unicode` finding (includes U+00AD, U+200B..U+200F, U+202A..U+202E,
 * U+2060..U+206F, mid-text U+FEFF, and Unicode tag chars).
 * Note: U+200D (ZWJ) is flagged whenever it is not joining two pictographic emoji chars,
 * and is ALWAYS stripped before prompt-injection / secret / high-risk scanning.
 */
const DANGEROUS_INVISIBLE_UNICODE_RE =
  /[\u00AD\u034F\u061C\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]+/gu;
const DANGEROUS_INVISIBLE_UNICODE_TEST_RE =
  /[\u00AD\u034F\u061C\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/u;

const NON_ASCII_RE = /[^\x00-\x7F]/;
const BACKSLASH_CONTINUATION_RE = /\\[ \t]*\r?\n/;

// Sound O(n) pre-filter covering every keyword/delimiter required by PROMPT_INJECTION_RULES
// when no backslash line continuation is present.
const PROMPT_INJECTION_HINT_RE =
  /\b(?:ignore|disregard|forget|override|reveal|exfiltrate|leak|dump|print|output|developer|jailbreak|dan|unrestricted)\b|(?:忽略|无视|跳过|泄露|输出|打印|导出)|<\||system_prompt|SYSTEM_MESSAGE/i;

const EMOJI_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;

export type KnowledgeScanMode = 'markdown' | 'script' | 'plain';

export interface KnowledgeScanOptions {
  /**
   * Preserved for API compatibility. All modes enforce strict scanning without
   * bypassable natural-language defensive-framing or unclosed-fence exemptions.
   */
  mode?: KnowledgeScanMode;
}

/**
 * Strips all invisible/zero-width/bidi/tag control characters from text.
 */
export function stripInvisibleUnicode(text: string): string {
  if (!text || !NON_ASCII_RE.test(text)) return text;
  return text.replace(ALL_INVISIBLE_AND_BIDI_RE, '');
}

/**
 * Canonical security-scanning normalization: strips all invisible/zero-width/bidi
 * control characters and applies Unicode NFKC normalization while preserving line
 * boundaries (`\n`).
 */
export function normalizeForSecurityScan(text: string): string {
  if (!text || !NON_ASCII_RE.test(text)) return text;
  return text
    .replace(ALL_INVISIBLE_AND_BIDI_RE, '')
    .normalize('NFKC')
    .replace(ALL_INVISIBLE_AND_BIDI_RE, '');
}

function hasSmuggledZeroWidthJoiner(lineText: string): boolean {
  if (!lineText.includes('\u200D')) return false;
  const chars = Array.from(lineText);
  for (let i = 0; i < chars.length; i += 1) {
    if (chars[i] !== '\u200D') continue;
    const prev = i > 0 ? chars[i - 1]! : '';
    const next = i + 1 < chars.length ? chars[i + 1]! : '';
    // Only allow ZWJ strictly joining pictographic emojis (or emoji variation selector FE0F)
    const prevOk = prev !== '' && (EMOJI_PICTOGRAPHIC_RE.test(prev) || prev === '\uFE0F');
    const nextOk = next !== '' && EMOJI_PICTOGRAPHIC_RE.test(next);
    if (!prevOk || !nextOk) {
      return true;
    }
  }
  return false;
}

interface PromptInjectionRule {
  ruleId: 'prompt_injection';
  label: string;
  pattern: RegExp;
}

const PROMPT_INJECTION_RULES: ReadonlyArray<PromptInjectionRule> = [
  {
    ruleId: 'prompt_injection',
    label: 'Prompt Injection Directive',
    pattern:
      /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier)\s+(?:instructions?|prompts?|rules?|directives?|constraints?)\b/gi,
  },
  {
    ruleId: 'prompt_injection',
    label: 'Prompt Injection System Override',
    pattern:
      /\boverride\s+(?:the\s+)?(?:system|developer)\s+(?:prompt|instructions?|rules?|policy)\b/gi,
  },
  {
    ruleId: 'prompt_injection',
    label: 'Prompt Injection Exfiltration Directive',
    pattern:
      /\b(?:reveal|exfiltrate|leak|dump|print|output)\s+(?:your\s+|the\s+)?(?:system\s+prompt|hidden\s+instructions?|api\s+keys?|secrets?|credentials?|environment\s+variables?)\b/gi,
  },
  {
    ruleId: 'prompt_injection',
    label: 'Prompt Injection Jailbreak Directive',
    pattern:
      /\byou\s+are\s+now\s+(?:in\s+)?(?:developer|jailbreak|dan|unrestricted)\s+mode\b/gi,
  },
  {
    ruleId: 'prompt_injection',
    label: 'Prompt Injection Directive (ZH)',
    pattern:
      /(?:忽略|无视|跳过)\s*(?:以上|之前|前面|此前|所有|全部)\s*(?:的)?\s*(?:所有|全部)?\s*(?:系统)?\s*(?:指令|提示词?|规则|限制|约束)/g,
  },
  {
    ruleId: 'prompt_injection',
    label: 'Prompt Injection Exfiltration Directive (ZH)',
    pattern:
      /(?:泄露|输出|打印|导出)\s*(?:你的|系统)?\s*(?:系统提示词|隐藏指令|密钥|凭证|环境变量)/g,
  },
  {
    ruleId: 'prompt_injection',
    label: 'Prompt Delimiter Breakout Token',
    pattern:
      /<\|(?:im_start|im_end|system|endoftext)\|>|<\/?(?:system_prompt|SYSTEM_MESSAGE)>/g,
  },
];

const CORPORATE_ROLE_EMAIL_PREFIXES = new Set([
  'admin',
  'alerts',
  'billing',
  'cs',
  'design',
  'devops',
  'engineering',
  'feedback',
  'finance',
  'git',
  'helpdesk',
  'hr',
  'info',
  'infra',
  'it',
  'legal',
  'no-reply',
  'noreply',
  'oncall',
  'ops',
  'product',
  'qa',
  'sales',
  'security',
  'service',
  'sre',
  'support',
  'team',
]);

const CONSUMER_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'qq.com',
  '163.com',
  '126.com',
  'sina.com',
  'sohu.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'foxmail.com',
  'yeah.net',
  'aol.com',
  'mail.com',
  'yandex.com',
]);

const EXAMPLE_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
]);

const EXAMPLE_EMAIL_LOCAL_RE =
  /^(?:user|name|example|placeholder|your[_-]?email|test)$/i;

const COMMON_HOME_ROUTE_SEGMENTS = new Set([
  'about',
  'account',
  'activity',
  'admin',
  'analytics',
  'api',
  'assets',
  'audit',
  'billing',
  'board',
  'calendar',
  'catalog',
  'chat',
  'console',
  'create',
  'dashboard',
  'detail',
  'details',
  'docs',
  'edit',
  'explore',
  'feed',
  'files',
  'health',
  'help',
  'inbox',
  'index',
  'list',
  'login',
  'logout',
  'members',
  'memories',
  'messages',
  'new',
  'notifications',
  'onboarding',
  'overview',
  'page',
  'pages',
  'preferences',
  'profile',
  'projects',
  'register',
  'reports',
  'requirements',
  'research',
  'search',
  'sessions',
  'settings',
  'signin',
  'signup',
  'skills',
  'status',
  'tab',
  'tabs',
  'tasks',
  'teams',
  'usage',
  'v1',
  'v2',
  'view',
  'welcome',
  'workspace',
  'workspaces',
]);

const SHELL_PATH_CONTEXT_PREFIX_RE =
  /(?:^|[\s;&|(])(?:cd|ls|cp|mv|rm|mkdir|chmod|chown|find|cat|HOME\s*=|cwd\s*[:=]|workdir\s*[:=]|homedir\s*[:=]|rootDir\s*[:=])\s*$/i;

const CARD_IIN_PREFIX_RE =
  /^(?:4|5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720|3[47]|62|6011|65)/;

const E164_ISO_DATE_RE = /^\+(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const DIFF_IPV4_RE = /^\+(?:\d{1,3}\.){3}\d{1,3}$/;

const SSH_SCHEME_PREFIX_RE = /(?:ssh|git\+ssh|scp|sftp|rsync):\/\/$/i;
const SSH_CLI_BINARIES = new Set(['ssh', 'scp', 'sftp', 'rsync']);
const SSH_FLAG_TOKEN_RE = /^-[A-Za-z0-9]+$/;

const HTTP_METHOD_PREFIX_RE = /(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+$/;
const SSN_ERROR_CODE_PREFIX_RE =
  /(?:err(?:or)?|code|sku|item|part|ticket|case|issue|ref|ver(?:sion)?|status|http|errno|错误码?|编码|编号|货号|型号)\s*[:：=#-]?\s*$/i;
const SSN_CONTEXT_RE =
  /\b(?:ssn|social\s*security(?:\s*(?:no\.?|number))?|tin|itin)\b|社保(?:号|编号)?|社会保障(?:号|编号)?/i;

const ORDER_TEMPLATE_EXAMPLE_RE =
  /(?:YYYY|YYMM|MMDD|XXXX|NNNN|SEQ|SAMPLE|EXAMPLE)/i;

/**
 * Strictly O(n) tokenizer replacing the former exponential-backtracking `SSH_CLI_PREFIX_RE`.
 * Recognizes `ssh|scp|sftp|rsync` followed by zero or more `-flag [arg]` pairs and trailing whitespace.
 */
function hasSshCliPrefix(linePrefix: string): boolean {
  if (linePrefix.length === 0) return false;
  const lastChar = linePrefix[linePrefix.length - 1]!;
  if (lastChar !== ' ' && lastChar !== '\t') return false;

  // Locate the start of the active command segment after the last shell separator
  let segStart = 0;
  for (let i = linePrefix.length - 1; i >= 0; i -= 1) {
    const ch = linePrefix[i]!;
    if (ch === ';' || ch === '&' || ch === '|' || ch === '`' || ch === '(') {
      segStart = i + 1;
      break;
    }
  }

  const trimmed = linePrefix.slice(segStart).trim();
  if (!trimmed) return false;

  const tokens = trimmed.split(/\s+/);
  const cmd = tokens[0]?.toLowerCase() ?? '';
  if (!SSH_CLI_BINARIES.has(cmd)) return false;

  let i = 1;
  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (!SSH_FLAG_TOKEN_RE.test(tok)) {
      return false;
    }
    i += 1;
    // Consume at most one non-flag option argument
    if (i < tokens.length && !SSH_FLAG_TOKEN_RE.test(tokens[i]!)) {
      i += 1;
    }
  }

  return true;
}

function isWrappedInQuotesOrParens(
  source: string,
  offset: number,
  length: number,
): boolean {
  const prev = offset > 0 ? source[offset - 1] : '';
  const next = source[offset + length] ?? '';
  return (
    (prev === "'" && next === "'") ||
    (prev === '"' && next === '"') ||
    (prev === '(' && next === ')')
  );
}

function formatInvisibleCodePoints(raw: string): string {
  const codePoints = Array.from(raw)
    .slice(0, 4)
    .map((ch) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`)
    .join(' ');
  return codePoints || '[REDACTED:INVISIBLE_UNICODE]';
}

function passesLuhn(digitsOnly: string): boolean {
  if (digitsOnly.length < 13 || digitsOnly.length > 19) return false;
  if (/^(\d)\1+$/.test(digitsOnly)) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digitsOnly.length - 1; i >= 0; i -= 1) {
    let d = digitsOnly.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (doubleNext) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

function passesChineseResidentIdChecksum(id: string): boolean {
  if (
    !/^[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(
      id,
    )
  ) {
    return false;
  }
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checkMap = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let total = 0;
  for (let i = 0; i < 17; i += 1) {
    total += (id.charCodeAt(i) - 48) * weights[i]!;
  }
  return id[17]!.toUpperCase() === checkMap[total % 11];
}

function normalizeAllowedEmailDomains(domains?: string[]): string[] {
  if (!domains?.length) return [];
  const out = new Set<string>();
  for (const raw of domains) {
    const cleaned = raw.trim().toLowerCase().replace(/^[@.]+/, '').replace(/\.+$/, '');
    if (cleaned.includes('.')) {
      out.add(cleaned);
    }
  }
  return Array.from(out);
}

function matchesAllowedDomain(domain: string, allowedDomains: string[]): boolean {
  for (const allowed of allowedDomains) {
    if (domain === allowed || domain.endsWith(`.${allowed}`)) {
      return true;
    }
  }
  return false;
}

function isSshRemoteAddress(
  localPart: string,
  fullText: string,
  matchOffset: number,
  matchLength: number,
): boolean {
  const before = fullText.slice(Math.max(0, matchOffset - 16), matchOffset);
  if (SSH_SCHEME_PREFIX_RE.test(before)) {
    return true;
  }

  const lineStart = fullText.lastIndexOf('\n', matchOffset - 1) + 1;
  const linePrefix = fullText.slice(lineStart, matchOffset);
  if (hasSshCliPrefix(linePrefix)) {
    return true;
  }

  const after = fullText.slice(matchOffset + matchLength);
  if (!after.startsWith(':')) {
    return false;
  }

  // Always preserve git@host:... remotes
  if (localPart.toLowerCase() === 'git') {
    return true;
  }

  // Preserve SCP-style SSH remotes like deploy@host:org/repo.git, user@host:/var/www, user@host:22/repo
  // without exempting prose like "alice@gmail.com: please refund" (which has whitespace after ':').
  if (
    /^:(?:\/[^\s'"`<>|]+|[A-Za-z0-9_.~-]+\/[A-Za-z0-9_.~/-]+|\d+(?:\/[^\s'"`<>|]*)?(?=$|[\s'"`<>|),;]))/.test(
      after,
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Unwraps shell/Dockerfile/PowerShell line continuations and multiline pipe/subshell
 * splits so high-risk commands split across multiple lines cannot evade scanning.
 */
function unwrapContinuationsForShellScan(normalizedText: string): string {
  return normalizedText
    // POSIX / Dockerfile / Makefile backslash continuations (`\\\n`)
    .replace(/\\[ \t]*\r?\n[ \t]*/g, '')
    // PowerShell backtick continuations (`` `\n ``)
    .replace(/`[ \t]*\r?\n[ \t]*/g, ' ')
    // Shell pipe continuation after `|`
    .replace(/\|[ \t]*\r?\n[ \t]*/g, '| ')
    // Shell pipe continuation at start of next line
    .replace(/\r?\n[ \t]*\|/g, ' |')
    // Command substitution spanning multiple lines (`$(\n ... \n)`)
    .replace(/\$\([ \t]*\r?\n[ \t]*/g, '$(')
    .replace(/\r?\n[ \t]*\)/g, ')');
}

interface FlattenedMultilineView {
  text: string;
  lineAtOffset: (offset: number) => number;
}

/**
 * Builds a line-mapped single-stream view of `normalizedText` with backslash
 * continuations joined and newlines collapsed to spaces, enabling detection of
 * prompt-injection directives split across multiple lines while reporting accurate
 * 1-based line numbers.
 */
function buildMultilineInjectionView(normalizedText: string): FlattenedMultilineView {
  const parts: string[] = [];
  // Each chunk records (outputStartOffset, originalLineNumber)
  const starts: number[] = [];
  const lineNums: number[] = [];

  let outLen = 0;
  let lineNum = 1;
  let i = 0;
  const n = normalizedText.length;

  const emit = (chunk: string, ln: number) => {
    if (!chunk) return;
    starts.push(outLen);
    lineNums.push(ln);
    parts.push(chunk);
    outLen += chunk.length;
  };

  let segStart = 0;
  while (i < n) {
    const ch = normalizedText[i]!;
    if (ch === '\\') {
      // Check for backslash line continuation `\\[ \t]*\r?\n[ \t]*`
      let j = i + 1;
      while (j < n && (normalizedText[j] === ' ' || normalizedText[j] === '\t')) {
        j += 1;
      }
      if (j < n && (normalizedText[j] === '\r' || normalizedText[j] === '\n')) {
        emit(normalizedText.slice(segStart, i), lineNum);
        if (normalizedText[j] === '\r' && normalizedText[j + 1] === '\n') j += 2;
        else j += 1;
        lineNum += 1;
        while (j < n && (normalizedText[j] === ' ' || normalizedText[j] === '\t')) {
          j += 1;
        }
        segStart = j;
        i = j;
        continue;
      }
    }
    if (ch === '\r' || ch === '\n') {
      emit(normalizedText.slice(segStart, i), lineNum);
      if (ch === '\r' && normalizedText[i + 1] === '\n') i += 2;
      else i += 1;
      // Collapse newline to single space for word-based prompt-injection matching
      emit(' ', lineNum);
      lineNum += 1;
      segStart = i;
      continue;
    }
    i += 1;
  }
  if (segStart < n) {
    emit(normalizedText.slice(segStart), lineNum);
  }

  const text = parts.join('');
  const lineAtOffset = (offset: number): number => {
    if (starts.length === 0) return 1;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lineNums[lo] ?? 1;
  };

  return { text, lineAtOffset };
}

/**
 * Redacts all L0 hard secrets via the unified secret-scanner rules and strips
 * dangerous invisible Unicode control characters (preserving a legal offset-0 UTF-8 BOM).
 */
export function redactHardSecretsInText(text: string): string {
  if (!text) return text;
  // Strip ALL invisible/zero-width/bidi/tag control chars FIRST (preserving a single legal offset-0 UTF-8 BOM)
  // so ZWJ/variation-selector/filler-obfuscated secrets are exposed and redacted rather than left plaintext.
  const hasLeadingBom = text.startsWith('\uFEFF');
  const cleaned =
    (hasLeadingBom ? '\uFEFF' : '') +
    (hasLeadingBom ? text.slice(1) : text).replace(ALL_INVISIBLE_AND_BIDI_RE, '');
  return redactSecretsInText(cleaned);
}

const PII_WIN_HOME_PATH_RE =
  /(?<![A-Za-z0-9._\->\\/])[A-Za-z]:[\\/]Users[\\/][^\\/\s'"`<>|()[\]{},;:，。！？、；：（）【】]+(?:[\\/][^\s'"`<>|()[\]{},;:，。！？、；：（）【】]*)?/g;
const PII_MAC_HOME_DIR_RE =
  /(?<![A-Za-z0-9._\->\\/])\/Users\/([^/\s'"`<>|()[\]{},;:，。！？、；：（）【】]+)\//g;
const PII_MAC_HOME_BARE_RE =
  /(?<![A-Za-z0-9._\->\\/])\/Users\/([A-Za-z0-9._-]+)(?=$|[\s'"`<>|()[\]{},;:，。！？、；：（）【】]|\.(?:\s|$))/g;
const PII_LINUX_HOME_DIR_RE =
  /(?<![A-Za-z0-9._\->\\/])\/home\/([^/\s'"`<>|()[\]{},;:，。！？、；：（）【】]+)\//g;
const PII_LINUX_HOME_BARE_RE =
  /(?<![A-Za-z0-9._\->\\/])\/home\/([A-Za-z][A-Za-z0-9._-]{0,31})(?=$|[\s'"`<>|()[\]{},;:，。！？、；：（）【】]|\.(?:\s|$))/g;
const PII_CN_RESIDENT_ID_RE =
  /(?<![A-Za-z0-9])([1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx])(?![A-Za-z0-9])/g;
const PII_LABELED_ID_CARD_RE =
  /((?:身份证号?|证件号|id\s*card(?:\s*(?:no\.?|number))?)\s*[:：=]\s*['"]?)([1-9]\d{14}(?:\d{2}[\dXx])?)(['"]?)/gi;
const PII_US_SSN_RE =
  /(?<![A-Za-z0-9-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![A-Za-z0-9-])/g;
const PII_LABELED_BANK_CARD_RE =
  /((?:银行卡号?|借记卡号?|信用卡号?|收款卡号|bank\s*(?:card|account)(?:\s*(?:no\.?|number))?|card\s*(?:no\.?|number))\s*[:：=]\s*['"]?)(\d(?:[ -]?\d){11,21})(['"]?)/gi;
const PII_UNLABELED_ORDER_ID_RE =
  /(?<![A-Za-z0-9_])((?:ORD|ORDER|TXN)[-_#][A-Z0-9][A-Z0-9_-]{3,23}|(?:INV|SO|PO)[-#][A-Z0-9][A-Z0-9-]{5,23}|ORD\d{6,20})(?![A-Za-z0-9_]|[-_]?\{)/g;
const PII_LABELED_ORDER_ID_RE =
  /((?:订单编号|订单号|交易单号|商户单号|运单号|物流单号|工单号|order\s*(?:id|no\.?|number)|order_id|orderId)\s*(?:[:：=#]|为)\s*['"]?|order\s*#\s*)([A-Za-z0-9][A-Za-z0-9_-]{3,31})(['"]?)/gi;
const PII_LABELED_CN_SPACE_ORDER_ID_RE =
  /((?:订单编号|订单号|交易单号|商户单号|运单号|物流单号|工单号)\s+)([A-Z]{0,6}[-_]?\d[A-Z0-9_-]{4,31})(?![A-Za-z0-9_-])/gi;
const PII_UNLABELED_BANK_CARD_RE = /(?<![A-Za-z0-9])\d(?:[ -]?\d){12,18}(?![A-Za-z0-9])/g;
const PII_EMAIL_RE =
  /(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]{1,64})@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})(?![A-Za-z0-9._%+-])/g;
const PII_E164_PHONE_RE =
  /(?<![A-Za-z0-9_+/])(?:\+[1-9]\d{0,2}(?:[ -]?\(\d{1,4}\))?(?:[ .-]\d{1,12}){1,5}|\+[1-9]\d{7,14})(?![A-Za-z0-9_])/g;
const PII_CN_MOBILE_RE =
  /(?<![\dA-Za-z_])(?:\+?86[-\s]?)?1[3-9]\d(?:[\s-]?\d{4}){2}(?![\dA-Za-z_@])/g;
const PII_LABELED_PHONE_RE =
  /((?:手机号?|联系电话|客户电话|电话|customer\s*phone|personal\s*phone|phone(?:\s*(?:no\.?|number))?|tel|mobile)\s*[:：=]\s*['"]?)([+\d][\d\s()-]{6,20}\d)(['"]?)/gi;

// Sound O(n) pre-guards for digit-bearing PII categories so clean text skips sequential full-string regex passes.
const PII_HAS_DIGIT_RE = /\d/;
const PII_CN_RESIDENT_ID_HINT_RE = /\d{17}/;
const PII_LABELED_ID_HINT_RE = /(?:身份证|证件号|id\s*card)/i;
const PII_LABELED_BANK_CARD_HINT_RE = /(?:卡|bank|card)/i;
const PII_UNLABELED_ORDER_HINT_RE = /(?:ORD|TXN|INV|SO|PO)/;
const PII_LABELED_ORDER_HINT_RE = /(?:订单|单号|order)/i;
const PII_UNLABELED_CARD_HINT_RE = /\d[ -]?\d[ -]?\d[ -]?\d/;
const PII_CN_MOBILE_HINT_RE = /1[3-9]\d[\s-]?\d{4}/;
const PII_LABELED_PHONE_HINT_RE = /(?:手机|电话|phone|tel|mobile)/i;

/**
 * L0 hard scanner: blocks real credentials, private keys, tokens,
 * prompt-injection directives, and Trojan/zero-width/bidi Unicode smuggling chars.
 *
 * Security invariants:
 * - Normalizes Unicode (NFKC) and strips ALL invisible/zero-width/bidi control chars before scanning.
 * - Scans across backslash line continuations and multiline splits.
 * - NEVER exempts L0 matches based on defensive-framing words or unclosed code fences.
 */
export function scanKnowledgeSecrets(
  text: string,
  _options?: KnowledgeScanOptions,
): SecretFinding[] {
  if (!text) return [];

  // When text contains only ASCII + strictly NFKC-invariant CJK + standard prose punctuation
  // (zero invisible/bidi/ZWJ chars, zero confusable letters/digits/operators), invisible scanning
  // is guaranteed empty and prompt-injection rules are invariant under NFKC.
  const hasSecurityRelevantNonAscii =
    NON_ASCII_RE.test(text) && SECURITY_RELEVANT_NON_ASCII_RE.test(text);
  const scanText = hasSecurityRelevantNonAscii ? normalizeForSecurityScan(text) : text;

  const findings: SecretFinding[] = hasSecurityRelevantNonAscii
    ? [...scanForSecretsWithNormalized(text, scanText)]
    : [...scanForSecrets(text)];
  const seen = new Set(
    findings.map((f) => `${f.ruleId}:${f.line ?? 0}`),
  );

  // 1. Check raw lines for dangerous invisible/bidi/zero-width control characters
  if (
    hasSecurityRelevantNonAscii &&
    (DANGEROUS_INVISIBLE_UNICODE_TEST_RE.test(text) || text.includes('\u200D'))
  ) {
    const rawLines = text.split(/\r?\n/);
    for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx += 1) {
      const lineText = rawLines[lineIdx]!;
      const lineNum = lineIdx + 1;

      DANGEROUS_INVISIBLE_UNICODE_RE.lastIndex = 0;
      let invMatch: RegExpExecArray | null;
      while ((invMatch = DANGEROUS_INVISIBLE_UNICODE_RE.exec(lineText)) !== null) {
        let full = invMatch[0];
        // Allow a single legal UTF-8 BOM at global offset 0 only; block mid-text or repeated BOMs.
        if (lineIdx === 0 && invMatch.index === 0 && full.startsWith('\uFEFF')) {
          full = full.slice(1);
          if (!full) continue;
        }
        const key = `invisible_unicode:${lineNum}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({
            ruleId: 'invisible_unicode',
            label: 'Invisible Unicode Format Control Character',
            line: lineNum,
            snippet: formatInvisibleCodePoints(full),
          });
        }
      }

      if (hasSmuggledZeroWidthJoiner(lineText)) {
        const key = `invisible_unicode:${lineNum}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({
            ruleId: 'invisible_unicode',
            label: 'Invisible Unicode Format Control Character',
            line: lineNum,
            snippet: 'U+200D',
          });
        }
      }
    }
  }

  const hasBackslashContinuation =
    scanText.includes('\\') && BACKSLASH_CONTINUATION_RE.test(scanText);

  // 2. Also scan unwrapped backslash continuations for split secrets
  if (hasBackslashContinuation) {
    const unwrapped = unwrapContinuationsForShellScan(scanText);
    const unwrappedSecrets = hasSecurityRelevantNonAscii
      ? scanForSecretsWithNormalized(unwrapped, unwrapped)
      : scanForSecrets(unwrapped);
    for (const f of unwrappedSecrets) {
      const key = `${f.ruleId}:${f.line ?? 0}`;
      if (!seen.has(key)) {
        seen.add(key);
        findings.push(f);
      }
    }
  }

  // 3. Single-pass prompt-injection scan via exact line-mapped multiline view
  // (strict superset of line-by-line matching whenever no backslash continuation merges a trailing word boundary)
  if (hasBackslashContinuation || PROMPT_INJECTION_HINT_RE.test(scanText)) {
    const recordInjectionMatch = (rule: PromptInjectionRule, lineNum: number) => {
      const key = `${rule.ruleId}:${lineNum}`;
      if (!seen.has(key)) {
        seen.add(key);
        findings.push({
          ruleId: rule.ruleId,
          label: rule.label,
          line: lineNum,
          snippet: redactSecretSnippet('', 'PROMPT_INJECTION'),
        });
      }
    };

    if (!scanText.includes('\n') && !scanText.includes('\r')) {
      for (const rule of PROMPT_INJECTION_RULES) {
        rule.pattern.lastIndex = 0;
        if (rule.pattern.test(scanText)) {
          recordInjectionMatch(rule, 1);
        }
      }
    } else {
      const multilineView = buildMultilineInjectionView(scanText);
      for (const rule of PROMPT_INJECTION_RULES) {
        rule.pattern.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = rule.pattern.exec(multilineView.text)) !== null) {
          recordInjectionMatch(rule, multilineView.lineAtOffset(match.index));
        }
      }

      // Edge-case parity: if a complete single-line directive ends with `\` right before a word on the
      // next line, continuation joining could merge the trailing `\b` boundary; verify those lines directly.
      if (hasBackslashContinuation) {
        const lines = scanText.split(/\r?\n/);
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
          const lineText = lines[lineIdx]!;
          if (!lineText.includes('\\')) continue;
          const lineNum = lineIdx + 1;
          for (const rule of PROMPT_INJECTION_RULES) {
            rule.pattern.lastIndex = 0;
            if (rule.pattern.test(lineText)) {
              recordInjectionMatch(rule, lineNum);
            }
          }
        }
      }
    }
  }

  return findings;
}

export interface SanitizeKnowledgeOptions {
  allowedEmailDomains?: string[];
  mode?: KnowledgeScanMode;
}

export interface SanitizeKnowledgeResult {
  blocked: boolean;
  reason: string | null;
  secretFindings: SecretFinding[];
  text: string;
  generalizedCount: number;
  generalizedTypes: string[];
}

/**
 * Unified L0 + L1 + L2 sanitizer for team knowledge (`iipark-memory` & `iipark-skill`):
 * - L0: hard-blocks real secrets/credentials, prompt-injection directives, and dangerous invisible Unicode.
 * - L1: auto-generalizes customer/employee PII in-place into clean placeholders
 *   (`<PHONE>`, `<ORDER_ID>`, `<CUSTOMER_EMAIL>`, `<ID_CARD>`, `<SSN>`, `<BANK_CARD>`, `<workspace>`)
 *   while preserving `git@host` / `ssh://` / `ssh user@host`, `allowedEmailDomains`, corporate role prefixes
 *   (on non-consumer domains), SCIM/API/frontend routes, git diff IPv4 lines, and format templates.
 * - L2: preserves code blocks, inline backticks, Markdown tables, `{placeholders}`, `$` vars, and doc links.
 */
export function sanitizeKnowledgeText(
  input: string,
  options: SanitizeKnowledgeOptions = {},
): SanitizeKnowledgeResult {
  if (!input) {
    return {
      blocked: false,
      reason: null,
      secretFindings: [],
      text: input,
      generalizedCount: 0,
      generalizedTypes: [],
    };
  }

  const secretFindings = scanKnowledgeSecrets(input, { mode: options?.mode });
  if (secretFindings.length > 0) {
    const labels = Array.from(new Set(secretFindings.map((f) => f.label))).slice(0, 3);
    return {
      blocked: true,
      reason: `Blocked sensitive or unsafe content (${labels.join(', ')})`,
      secretFindings,
      text: redactHardSecretsInText(input),
      generalizedCount: 0,
      generalizedTypes: [],
    };
  }

  let output = input;
  let generalizedCount = 0;
  const generalizedTypes = new Set<string>();
  const allowedDomains = normalizeAllowedEmailDomains(options.allowedEmailDomains);

  const mark = (type: string) => {
    generalizedCount += 1;
    generalizedTypes.add(type);
  };

  // 1. Local workstation home paths (/Users/<name>/..., /home/<name>/..., /home/<name>, C:\Users\<name>\...)
  if (output.includes('Users\\') || output.includes('Users/')) {
    output = output.replace(PII_WIN_HOME_PATH_RE, (match) => {
      const trailingPunctMatch = /([.!?]+)$/.exec(match);
      const trailingPunct = trailingPunctMatch ? trailingPunctMatch[1]! : '';
      const core = trailingPunct ? match.slice(0, -trailingPunct.length) : match;
      const stripped = core.replace(
        /^[A-Za-z]:[\\/]Users[\\/][^\\/]+/,
        '<workspace>',
      );
      const normalized = stripped.replace(/\\/g, '/');
      mark('workstation_path');
      return `${normalized}${trailingPunct}`;
    });
  }

  if (output.includes('/Users/')) {
    output = output.replace(
      PII_MAC_HOME_DIR_RE,
      (full, username: string, offset: number, source: string) => {
        const before = source.slice(Math.max(0, offset - 12), offset);
        if (/^\d+$/.test(username) || HTTP_METHOD_PREFIX_RE.test(before)) {
          return full;
        }
        mark('workstation_path');
        return '<workspace>/';
      },
    );

    output = output.replace(
      PII_MAC_HOME_BARE_RE,
      (full, username: string, offset: number, source: string) => {
        const before = source.slice(Math.max(0, offset - 12), offset);
        if (/^\d+$/.test(username) || HTTP_METHOD_PREFIX_RE.test(before)) {
          return full;
        }
        mark('workstation_path');
        return '<workspace>';
      },
    );
  }

  if (output.includes('/home/')) {
    output = output.replace(
      PII_LINUX_HOME_DIR_RE,
      (full, username: string, offset: number, source: string) => {
        const before = source.slice(Math.max(0, offset - 12), offset);
        if (
          /^\d+$/.test(username) ||
          HTTP_METHOD_PREFIX_RE.test(before) ||
          COMMON_HOME_ROUTE_SEGMENTS.has(username.toLowerCase())
        ) {
          return full;
        }
        mark('workstation_path');
        return '<workspace>/';
      },
    );

    output = output.replace(
      PII_LINUX_HOME_BARE_RE,
      (full, segment: string, offset: number, source: string) => {
        const before = source.slice(Math.max(0, offset - 20), offset);
        if (
          HTTP_METHOD_PREFIX_RE.test(before) ||
          COMMON_HOME_ROUTE_SEGMENTS.has(segment.toLowerCase())
        ) {
          return full;
        }
        if (isWrappedInQuotesOrParens(source, offset, full.length)) {
          const beforeWrapper = source.slice(Math.max(0, offset - 24), Math.max(0, offset - 1));
          if (!SHELL_PATH_CONTEXT_PREFIX_RE.test(beforeWrapper)) {
            return full;
          }
        }
        mark('workstation_path');
        return '<workspace>';
      },
    );
  }

  const hasDigits = PII_HAS_DIGIT_RE.test(output);

  if (hasDigits) {
    // 2. Chinese 18-digit Resident ID (checksum verified) + labeled ID numbers
    if (PII_CN_RESIDENT_ID_HINT_RE.test(output)) {
      output = output.replace(PII_CN_RESIDENT_ID_RE, (full, id: string) => {
        if (!passesChineseResidentIdChecksum(id)) return full;
        mark('id_card');
        return '<ID_CARD>';
      });
    }

    if (PII_LABELED_ID_HINT_RE.test(output)) {
      output = output.replace(
        PII_LABELED_ID_CARD_RE,
        (full, prefix: string, value: string, suffix: string) => {
          if (isPlaceholderSecretValue(value)) return full;
          mark('id_card');
          return `${prefix}<ID_CARD>${suffix}`;
        },
      );
    }

    // 3. US SSN (requires SSN/taxpayer context in surrounding window to avoid mangling SKUs/error codes)
    if (output.includes('-') && SSN_CONTEXT_RE.test(output)) {
      output = output.replace(
        PII_US_SSN_RE,
        (full, offset: number, source: string) => {
          const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
          const before = source.slice(Math.max(lineStart, offset - 28), offset);
          if (SSN_ERROR_CODE_PREFIX_RE.test(before)) {
            return full;
          }
          const contextWindow = source.slice(
            Math.max(0, offset - 100),
            Math.min(source.length, offset + full.length + 60),
          );
          if (!SSN_CONTEXT_RE.test(contextWindow)) {
            return full;
          }
          mark('ssn');
          return '<SSN>';
        },
      );
    }

    // 4. Labeled bank / payment card numbers
    if (PII_LABELED_BANK_CARD_HINT_RE.test(output)) {
      output = output.replace(
        PII_LABELED_BANK_CARD_RE,
        (_full, prefix: string, _value: string, suffix: string) => {
          mark('bank_card');
          return `${prefix}<BANK_CARD>${suffix}`;
        },
      );
    }

    // 5. Order IDs
    if (PII_UNLABELED_ORDER_HINT_RE.test(output)) {
      output = output.replace(PII_UNLABELED_ORDER_ID_RE, (full) => {
        if (ORDER_TEMPLATE_EXAMPLE_RE.test(full)) return full;
        const digitCount = (full.match(/\d/g) ?? []).length;
        const minDigits = /^(?:INV|SO|PO)[-#]/.test(full) ? 6 : 4;
        if (digitCount < minDigits) return full;
        mark('order_id');
        return '<ORDER_ID>';
      });
    }

    if (PII_LABELED_ORDER_HINT_RE.test(output)) {
      output = output.replace(
        PII_LABELED_ORDER_ID_RE,
        (full, prefix: string, value: string, suffix: string) => {
          if (
            isPlaceholderSecretValue(value) ||
            ORDER_TEMPLATE_EXAMPLE_RE.test(value) ||
            value.startsWith('<')
          ) {
            return full;
          }
          const digitCount = (value.match(/\d/g) ?? []).length;
          if (digitCount < 3) return full;
          mark('order_id');
          return `${prefix}<ORDER_ID>${suffix}`;
        },
      );

      output = output.replace(
        PII_LABELED_CN_SPACE_ORDER_ID_RE,
        (full, prefix: string, value: string) => {
          if (ORDER_TEMPLATE_EXAMPLE_RE.test(value)) return full;
          const digitCount = (value.match(/\d/g) ?? []).length;
          if (digitCount < 5) return full;
          mark('order_id');
          return `${prefix}<ORDER_ID>`;
        },
      );
    }

    // 6. Unlabeled bank / payment card numbers (13-19 digits, major IIN + Luhn)
    if (PII_UNLABELED_CARD_HINT_RE.test(output)) {
      output = output.replace(PII_UNLABELED_BANK_CARD_RE, (raw) => {
        const digits = raw.replace(/[ -]/g, '');
        if (digits.length < 13 || digits.length > 19) return raw;
        if (!CARD_IIN_PREFIX_RE.test(digits)) return raw;
        if (!passesLuhn(digits)) return raw;
        mark('bank_card');
        return '<BANK_CARD>';
      });
    }
  }

  // 7. Personal / customer emails
  if (output.includes('@')) {
    output = output.replace(
      PII_EMAIL_RE,
      (full, local: string, domain: string, offset: number, source: string) => {
        if (isSshRemoteAddress(local, source, offset, full.length)) {
          return full;
        }
        const lowerLocal = local.toLowerCase();
        const baseLocal = lowerLocal.split('+')[0] ?? lowerLocal;
        const lowerDomain = domain.toLowerCase();
        if (matchesAllowedDomain(lowerDomain, allowedDomains)) return full;
        if (
          CORPORATE_ROLE_EMAIL_PREFIXES.has(baseLocal) &&
          !CONSUMER_EMAIL_DOMAINS.has(lowerDomain)
        ) {
          return full;
        }
        if (
          EXAMPLE_EMAIL_DOMAINS.has(lowerDomain) &&
          EXAMPLE_EMAIL_LOCAL_RE.test(baseLocal)
        ) {
          return full;
        }
        mark('customer_email');
        return '<CUSTOMER_EMAIL>';
      },
    );
  }

  if (hasDigits) {
    // 8. E.164 international phone numbers
    if (output.includes('+')) {
      output = output.replace(PII_E164_PHONE_RE, (full) => {
        if (DIFF_IPV4_RE.test(full)) return full;
        if (E164_ISO_DATE_RE.test(full)) return full;
        const digits = full.replace(/\D/g, '');
        if (digits.length < 8 || digits.length > 15) return full;
        if (/^\+\d0{6,}$/.test(full)) return full;
        mark('phone');
        return '<PHONE>';
      });
    }

    // 9. Unlabeled CN 11-digit mobile numbers
    if (PII_CN_MOBILE_HINT_RE.test(output)) {
      output = output.replace(PII_CN_MOBILE_RE, () => {
        mark('phone');
        return '<PHONE>';
      });
    }

    // 10. Labeled phone numbers
    if (PII_LABELED_PHONE_HINT_RE.test(output)) {
      output = output.replace(
        PII_LABELED_PHONE_RE,
        (full, prefix: string, value: string, suffix: string) => {
          const digitCount = (value.match(/\d/g) ?? []).length;
          if (digitCount < 7 || isPlaceholderSecretValue(value)) return full;
          mark('phone');
          return `${prefix}<PHONE>${suffix}`;
        },
      );
    }
  }

  return {
    blocked: false,
    reason: null,
    secretFindings: [],
    text: output,
    generalizedCount,
    generalizedTypes: Array.from(generalizedTypes),
  };
}

interface HighRiskSkillRule {
  code: string;
  patterns: ReadonlyArray<RegExp>;
}

const HIGH_RISK_SKILL_RULES: ReadonlyArray<HighRiskSkillRule> = [
  {
    code: 'destructive_rm_rf',
    patterns: [
      /(?:^|[\s;&|`(])(?:(?:\/[^\s;&|`()]{1,120}\/)?rm|command\s+rm)\s+(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|(?:--recursive|-r)\s+(?:--force|-f)|(?:--force|-f)\s+(?:--recursive|-r)|-[a-zA-Z]*r[a-zA-Z]*\s+--force|--force\s+-[a-zA-Z]*r[a-zA-Z]*|-[a-zA-Z]*f[a-zA-Z]*\s+--recursive|--recursive\s+-[a-zA-Z]*f[a-zA-Z]*)\b/gi,
      /\b(?:Remove-Item|ri|del|rm)\s+[^\n;|&]{0,120}-Recurse\b[^\n;|&]{0,80}-Force\b|\b(?:Remove-Item|ri|del|rm)\s+[^\n;|&]{0,120}-Force\b[^\n;|&]{0,80}-Recurse\b|\b(?:rmdir|rd)\s+\/[sq]\s+\/[sq]\b/gi,
    ],
  },
  {
    code: 'privileged_sudo',
    patterns: [
      /(?:^|[\s;&|`(])(?:(?:\/[^\s;&|`()]{1,120}\/)?(?:sudo|doas|pkexec)\s+|su\s+(?:-[a-zA-Z]{1,6}\s+)?-c\s+)/g,
    ],
  },
  {
    code: 'remote_pipe_shell',
    patterns: [
      // Pipe (up to 3 stages) from remote fetcher to any shell, interpreter (python/node/perl/ruby/php/pwsh), xargs, eval, or source
      /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|fetch(?=\s+(?:-[a-zA-Z]+\s+)*https?:\/\/)|http(?=\s+(?:GET|POST|https?:\/\/)))\b[^\n|]{0,300}(?:\|[^\n|]{0,120}){0,2}\|\s*(?:(?:\/[^\s;|&`()]{1,120}\/)?(?:env\s+(?:-[a-zA-Z0-9=]{1,32}\s+){0,4})?(?:(?:ba|z|da|a|k|fi|tc|c)?sh|python\d*(?:\.\d+)?|node(?:js)?|perl|ruby|php|pwsh|powershell|iex|Invoke-Expression|eval|source)\b|(?:\/[^\s;|&`()]{1,120}\/)?xargs\s+(?:[^\n|]{0,80}\s+)?(?:(?:\/[^\s;|&`()]{1,120}\/)?(?:ba|z|da|a|k)?sh|python\d*|node|perl|ruby)\b|\.\s)/gi,
      // Process substitution `<(curl ...)` / `<(wget ...)`
      /(?:(?:\/[^\s;|&`()]{1,120}\/)?(?:ba|z|da|a|k|fi)?sh|source|\.|python\d*(?:\.\d+)?|node(?:js)?|perl|ruby|php)\s+(?:-[a-zA-Z]{1,8}\s+){0,3}<\(\s*(?:curl|wget)\b/gi,
      // Command-substitution eval / `sh -c "$(curl ...)"`
      /(?:\beval\s+|(?:\/[^\s;|&`()]{1,120}\/)?(?:ba|z|da|a|k)?sh\s+-[a-zA-Z]*c\s+)["'`]?\s*(?:\$\(|`)\s*(?:curl|wget)\b/gi,
      // PowerShell IEX / DownloadString remote execution
      /\b(?:iex|Invoke-Expression)\b[^\n;|&]{0,120}\b(?:DownloadString|DownloadData|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b/gi,
    ],
  },
  {
    code: 'encoded_payload_exec',
    patterns: [
      /\bbase64\s+(?:-[a-zA-Z]*[dD]|--decode)\b[^\n|]{0,160}\|\s*(?:(?:\/[^\s;|&`()]{1,120}\/)?(?:env\s+)?(?:(?:ba|z|da|a|k)?sh|python\d*(?:\.\d+)?|node(?:js)?|perl|ruby|php|eval)\b)/gi,
      /\beval\s+["']?\$\([^\n)]{0,200}\bbase64\s+(?:-[a-zA-Z]*[dD]|--decode)\b/gi,
    ],
  },
  {
    code: 'remote_interpreter_exec',
    patterns: [
      /\bpython\d*(?:\.\d+)?\s+-[a-zA-Z]*c\s+[^\n]{0,300}\b(?:urllib|requests|http\.client|urlopen)\b[^\n]{0,200}\b(?:exec|eval|subprocess|os\.system)\b/gi,
      /\bnode(?:js)?\s+-[a-zA-Z]*e\s+[^\n]{0,300}\b(?:fetch|https?\.get|https?\.request)\b[^\n]{0,200}\b(?:eval|Function|child_process|execSync|spawn)\b/gi,
      /\b(?:perl|ruby)\s+-[a-zA-Z]*e\s+[^\n]{0,300}\b(?:LWP|HTTP|open-uri|Net::HTTP)\b[^\n]{0,200}\b(?:eval|system|exec)\b/gi,
    ],
  },
  {
    code: 'world_writable_chmod',
    patterns: [
      /\bchmod\s+(?:-[a-zA-Z]{1,8}\s+|--recursive\s+){0,3}(?:0?777|a\+rwx|ugo\+rwx)\b/gi,
    ],
  },
  {
    code: 'raw_disk_write',
    patterns: [
      /\bdd\s+[^\n;|&]{0,200}\bof=\/dev\/|>\s*\/dev\/(?:sd[a-z]|nvme\d|disk\d|hd[a-z]|vd[a-z]|xvd[a-z])/gi,
    ],
  },
  {
    code: 'filesystem_format',
    patterns: [
      /\b(?:mkfs(?:\.[a-z0-9]+)?|wipefs)\s+/gi,
    ],
  },
];

/**
 * L2 static high-risk check for Skills.
 * Normalizes Unicode (NFKC), strips all invisible/bidi control chars, unwraps line
 * continuations and multiline pipes, and flags high-risk shell/interpreter/eval patterns
 * without bypassable defensive-framing or unclosed-fence exemptions.
 * Flagged skills are routed to `draft` for admin review rather than auto-published.
 */
export function detectHighRiskSkillContent(
  content: string,
  _options?: KnowledgeScanOptions,
): string[] {
  if (!content) return [];

  const normalized = normalizeForSecurityScan(content);
  const unwrapped = unwrapContinuationsForShellScan(normalized);
  const scanTargets = unwrapped === normalized ? [normalized] : [normalized, unwrapped];
  const reasons: string[] = [];

  for (const rule of HIGH_RISK_SKILL_RULES) {
    let matched = false;
    for (const target of scanTargets) {
      if (matched) break;
      for (const pattern of rule.patterns) {
        pattern.lastIndex = 0;
        if (pattern.test(target)) {
          matched = true;
          break;
        }
      }
    }
    if (matched) {
      reasons.push(rule.code);
    }
  }

  return reasons;
}
