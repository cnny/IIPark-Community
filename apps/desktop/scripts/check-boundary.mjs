#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const repoRoot = path.resolve(import.meta.dirname, '../../..')
const selfRel = path.relative(repoRoot, path.resolve(import.meta.filename)).split(path.sep).join('/')

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target'])
const TEXT_EXT = /\.(?:ts|tsx|js|mjs|cjs|json|md|yml|yaml|html|css|plist)$/i

const FORBIDDEN_PATTERNS = [
  { id: 'closed-life-embedding', re: /\blife-embedding\.mjs\b/ },
  { id: 'closed-renovation-client', re: /\brenovation(?:ClientPreload|ClientWorker|GeneratorWorker)\b/ },
  { id: 'closed-private-engine', re: /\bprivate-engine\.(?:node|[cm]?js|ts)\b|native\/private-engine/ },
  { id: 'closed-campus-rules', re: /\bcampus-rules\.(?:[cm]?js|ts)\b|native\/campus-rules/ },
  { id: 'closed-legacy-arcade', re: /\blegacy-arcade\.(?:[cm]?js|ts)\b/ },
  { id: 'closed-bundle-id', re: /\bcom\.iipark\.desktop\b/ },
  { id: 'closed-boss-account-types', re: /\b(?:BossAccountApi|BossAccountStatus)\b/ },
  { id: 'removed-connector-pkg', re: /@iipark\/connector|\bpackages\/connector\b/ },
  { id: 'closed-release-binary-link', re: /\bIIPark-\d+\.\d+\.\d+-(?:mac|win|linux)-/ }
]

const CORE_SRC_FORBIDDEN_PATTERNS = [
  {
    id: 'closed-venue-domain-leak',
    re: /['"]venues['"]\s+in\b|\.venues\b|\bvenue(?:Modal|Rules|Seats|Session|Setup|Service|Id|Update)\b|(?:^|[\s/'("`])venues?(?:\s+(?:tools|invitations|support|list)\b|\/)|\/venue(?:-[a-z]+)?(?:\.[cm]?[jt]sx?)?['"`]/i
  },
  {
    id: 'closed-renovation-domain-leak',
    re: /\brenovation[A-Z]\w*|\bRenovation(?:Drawer|Preview|Service|State|Command|View|Document|Design|Client|Balance|Acceptance)\b|\brenovation_[a-z_]+\b|\/renovation(?:\.[cm]?[jt]sx?)?['"`]/
  },
  { id: 'closed-arcade-domain-leak', re: /\b(?:arcade|legacyArcade)\b/i },
  { id: 'closed-commercial-engine-symbol', re: /\b(?:privateEngine|venueRules|CampusProgram|WorldDraw)\b/ },
  {
    id: 'closed-makeup-life-domain-leak',
    re: /\b(?:MakeupDrawer|MakeupProof|MakeupService|LifeDialogue|LifeMemories|CampusLife|lifeEvents|lifePreferences|lifeJournalSeq)\b/
  }
]

const EDITION_SEAM_FILE = /^edition(?:[-.]|[A-Z])/

function isNonEditionCoreSource(rel) {
  const inCoreSrc = rel.startsWith('apps/desktop/src/') || /^packages\/[^/]+\/src\//.test(rel)
  if (!inCoreSrc || rel.includes('/messages/')) return false
  return !EDITION_SEAM_FILE.test(path.posix.basename(rel))
}

const RULE_GROUPS = [
  { applies: () => true, patterns: FORBIDDEN_PATTERNS },
  { applies: isNonEditionCoreSource, patterns: CORE_SRC_FORBIDDEN_PATTERNS }
]

const violations = []

if (existsSync(path.join(repoRoot, 'packages/connector'))) {
  violations.push('packages/connector: removed workspace directory still exists')
}
if (existsSync(path.join(repoRoot, 'apps/desktop/scripts/node_modules'))) {
  violations.push('apps/desktop/scripts/node_modules: shadowing node_modules directory must not exist')
}

function scan(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      scan(full)
      continue
    }
    if (!entry.isFile() || !TEXT_EXT.test(entry.name)) continue
    const rel = path.relative(repoRoot, full).split(path.sep).join('/')
    if (rel === selfRel || rel === 'package-lock.json') continue
    const activePatterns = RULE_GROUPS.flatMap(group => (group.applies(rel) ? group.patterns : []))
    if (activePatterns.length === 0) continue
    const text = readFileSync(full, 'utf8')
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      for (const { id, re } of activePatterns) {
        if (re.test(line)) {
          violations.push(`${rel}:${i + 1} [${id}] ${line.trim().slice(0, 120)}`)
        }
      }
    }
  }
}

scan(repoRoot)

if (violations.length > 0) {
  console.error('Open/closed boundary violations found in IIPark-Community:')
  for (const item of violations) console.error('  -', item)
  process.exit(1)
}
console.log('Boundary check passed: zero closed-source or removed-connector references found in IIPark-Community.')
