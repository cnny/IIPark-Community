import { uiError } from '../../ui-error.js'
// Orca 1.4.321 managed-data-accounts/credential-capture.ts (MIT).
// Validate only the newly created profile. No source user database is imported.
import type { DatabaseSync } from 'node:sqlite'
import { assertProfile, checkDatabase, unsafeAccount } from './private-path.js'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'

function tableExists(database: DatabaseSync, name: string) {
  return Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
}

const credential = (
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('key'), key: z.string().min(1) }),
    z.object({ type: z.literal('api'), key: z.string().min(1) }),
    z.object({
      type: z.literal('oauth'),
      access: z.string().min(1),
      refresh: z.string(),
      expires: z.number().nonnegative()
    }),
    z.object({ type: z.literal('wellknown'), key: z.string().min(1), token: z.string().min(1) })
  ])
)

function managedDatabase(file: string) {
  const home = dirname(dirname(dirname(dirname(file))))
  assertProfile(basename(home))
  if (basename(dirname(home)) !== 'opencode' || basename(dirname(dirname(home))) !== 'managed-accounts' ||
      file !== join(home, '.local', 'share', 'opencode', 'opencode.db')) throw uiError('accountOwnership', new Error(unsafeAccount))
  return checkDatabase(file)
}

function requireRegularFile(path: string): void {
  const stat = managedDatabase(path)
  if (!stat || stat.size > 16 * 1024 * 1024) {
    throw uiError('loginFileLimit', new Error('Credential capture requires a regular file smaller than 16 MiB.'))
  }
}

function auditOpenCodeCredentials(database: DatabaseSync): string[] {
  database.exec('PRAGMA query_only = ON')
  const sessionTables = ['session', 'session_v2'].filter((name) => tableExists(database, name))
  if (sessionTables.length === 0) {
    throw uiError('openDatabase', new Error('Unsupported OpenCode credential database.'))
  }
  // Deleted sessions may leave orphan content outside the session tables.
  const conversationTables = [
    ...sessionTables,
    'message',
    'part',
    'todo',
    'session_message',
    'session_pending',
    'session_inbox',
    'session_input',
    'session_context_epoch',
    'instruction_blob',
    'instruction_entry',
    'instruction_state',
    'event'
  ]
  for (const table of conversationTables) {
    if (!tableExists(database, table)) {
      continue
    }
    if (database.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()) {
      throw uiError('openIsolated', new Error(
        'Use an isolated OpenCode login directory; importing conversation databases is not supported.'
      ))
    }
  }
  const rows = database.prepare('SELECT integration_id, value FROM credential LIMIT 65').all()
  if (rows.length !== 1) {
    throw uiError('openUnsupported', new Error('OpenCode login did not save a supported credential.'))
  }
  return rows.map((row) => {
    if (typeof row.integration_id !== 'string' || typeof row.value !== 'string') {
      throw uiError('openDatabase', new Error('Unsupported OpenCode credential database.'))
    }
    let value: unknown
    try {
      value = JSON.parse(row.value)
    } catch {
      throw uiError('openFormat', new Error('Unsupported OpenCode credential format.'))
    }
    if (!credential.safeParse(value).success) {
      throw uiError('openFormat', new Error('Unsupported OpenCode credential format.'))
    }
    return row.integration_id
  })
}

export async function verifyOpenCodeLogin(dataHome: string): Promise<string> {
  const file = join(dataHome, 'opencode', 'opencode.db')
  const { DatabaseSync } = await import('node:sqlite')
  requireRegularFile(file)
  const database = new DatabaseSync(file, { readOnly: true })
  try {
    return auditOpenCodeCredentials(database)[0]!
  } finally {
    database.close()
  }
}

// The provider stores conversations and login credentials in the SAME database.
// Never replace or remove it. Operate only on the integration registered at login.
export async function editOpenCodeLogin(file: string, integration: string, stagedFile?: string) {
  if (!managedDatabase(file) && !stagedFile) return
  const { DatabaseSync } = await import('node:sqlite')
  let value: string | undefined
  if (stagedFile) {
    requireRegularFile(stagedFile)
    const staging = new DatabaseSync(stagedFile, { readOnly: true })
    try {
      if (auditOpenCodeCredentials(staging)[0] !== integration) throw uiError('openMismatch', new Error('OpenCode 登录服务不匹配。'))
      const row = staging.prepare('SELECT value FROM credential WHERE integration_id = ?').get(integration)
      if (typeof row?.value !== 'string') throw uiError('openMissing', new Error('OpenCode 未保存授权。'))
      value = row.value
    } finally {
      staging.close()
    }
  }
  // An existing profile can be larger than a new, empty sign-in database.
  if (!managedDatabase(file)) throw uiError('openDirectory', new Error('无法确认 OpenCode 账号目录。'))
  const database = new DatabaseSync(file)
  try {
    if (value !== undefined) {
      const changed = database.prepare('UPDATE credential SET value = ? WHERE integration_id = ?').run(value, integration)
      if (changed.changes !== 1) throw uiError('openOriginal', new Error('未找到原 OpenCode 账号授权。'))
    } else {
      database.prepare('DELETE FROM credential WHERE integration_id = ?').run(integration)
    }
  } finally {
    database.close()
  }
}
