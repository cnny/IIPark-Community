import { uiError } from '../ui-error.js'
import { randomBytes } from 'node:crypto'
import { linkSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { readPrivate } from '../agents/orca-accounts/private-path.js'
import { prepareDataRoot } from '../data-root.js'
import path from 'node:path'
import { AGENT_KINDS, isCustomAgentKind, matchLocale } from '@iipark/protocol'
import { z } from 'zod'
import { EFFORT_ORDER, agentEnabled, configuredAgents, isCliBinaryReference } from '../../shared/agents.js'
import { defaultShortcuts, readShortcuts } from '../../shared/shortcuts.js'
import { DEFAULT_SKIN, resolvePermissionMode, SKIN_OPTIONS } from '../../shared/types.js'
import type {
  AppSettings,
  ChatWidthPreference,
  CodeFontPreference,
  FontSizePreference,
  LanguagePreference,
  NotificationSoundPreference,
  QuotaDisplayMode,
  ReasoningEffort,
  SendKeyPreference,
  ServiceTier,
  SkinPreference,
  SubagentWorkspaceMode,
  TerminalCursorStyle,
  TerminalThemePreference,
  ThemePreference,
  UiDensityPreference,
  UpdateAppSettingsPatch
} from '../../shared/types.js'

const VALID_THEMES = new Set<ThemePreference>(['light', 'dark', 'system'])
const VALID_SKINS = new Set<SkinPreference>(SKIN_OPTIONS)
const VALID_FONTS = new Set<FontSizePreference>(['sm', 'md', 'lg'])
const VALID_DENSITIES = new Set<UiDensityPreference>(['compact', 'comfortable', 'spacious'])
const VALID_CODE_FONTS = new Set<CodeFontPreference>([
  'system',
  'sf-mono',
  'jetbrains',
  'menlo',
  'fira'
])
const VALID_CHAT_WIDTHS = new Set<ChatWidthPreference>(['standard', 'wide', 'full'])
const VALID_SEND_KEYS = new Set<SendKeyPreference>(['enter', 'cmd_enter'])
const VALID_NOTIFICATION_SOUNDS = new Set<NotificationSoundPreference>(['none', 'subtle', 'glass'])
const VALID_TERMINAL_CURSORS = new Set<TerminalCursorStyle>(['block', 'bar', 'underline'])
const VALID_TERMINAL_THEMES = new Set<TerminalThemePreference>([
  'obsidian',
  'midnight',
  'solarized-dark'
])
const VALID_QUOTA_DISPLAY_MODES = new Set<QuotaDisplayMode>(['used', 'remaining'])
const VALID_SUBAGENT_WORKSPACES = new Set<SubagentWorkspaceMode>(['shared', 'worktree'])
const acpArg = z.string().refine(arg => !arg.includes('\0'))
const customAgent = z.object({
  command: z.string().trim().min(1).refine(isCliBinaryReference),
  args: z.array(acpArg),
  authCheckArgs: z.array(acpArg).min(1).optional()
})
const VALID_TIERS = new Set<ServiceTier>(['default', 'priority'])
const VALID_EFFORTS = new Set<ReasoningEffort>(EFFORT_ORDER)
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Bumped when the default appearance changes; persisted alongside settings.json. */
const APPEARANCE_REVISION = 2

export const DEFAULT_APP_SETTINGS: AppSettings = {
  // General
  language: 'system',
  defaultOpenInAppId: 'auto',
  closeToTray: true,
  showTrayIcon: true,
  uiZoomPercent: 100,
  restoreLastSession: true,
  shortcuts: defaultShortcuts(process.platform === 'darwin'),

  // Appearance
  theme: 'light',
  skin: DEFAULT_SKIN,
  fontSize: 'md',
  density: 'comfortable',
  codeFontFamily: 'system',
  chatWidth: 'standard',

  // Notifications
  notificationsEnabled: true,
  notifyOnComplete: true,
  notifyOnApproval: true,
  notifyOnError: true,
  notifyOnlyWhenUnfocused: true,
  notifyOnGroupMention: true,
  strongMentionAlertWhenFocused: true,
  notificationSound: 'subtle',
  showDockBadge: true,

  // Chat
  sendKey: 'enter',
  autoTitleSessions: true,
  autoTriageRequirementMentions: true,
  aiWorkflowBroadcastPolicy: 'confirm',
  expandThinkingByDefault: false,
  expandToolsByDefault: false,
  showUsageMetrics: true,
  autoScrollToBottom: true,
  autoCompactEnabled: true,
  autoCompactThresholdPercent: 85,
  globalInstructions: '',

  // Agents
  autoUpdateCodex: false,
  enabledAgents: { codex: true, antigravity: true },
  defaultAgentType: 'codex',
  defaultModelByAgent: {},
  defaultEffortByAgent: {},
  defaultPermissionMode: 'accept_edits',
  defaultServiceTier: 'default',
  agentBinaryOverrides: {},
  agentExtraEnv: {},

  // Computer Use
  computerUseEnabled: process.platform === 'darwin',
  computerUseOverlayEnabled: true,

  // Subagents
  subagentMaxDepth: 1,
  subagentMaxConcurrent: 4,
  subagentMaxTotalSpawns: 20,
  subagentDefaultWorkspace: 'shared',
  subagentAllowCoordinatorApproveOnce: false,

  // Quota
  quotaDisplayMode: 'used',
  showQuotaInStatusBar: true,

  // Terminal
  terminalShell: '',
  terminalFontSize: 12,
  terminalFontFamily: 'sf-mono',
  terminalCursorStyle: 'block',
  terminalCursorBlink: true,
  terminalScrollback: 2000,
  terminalCopyOnSelect: false,
  terminalTheme: 'obsidian',

  // Static Update Checker
  updateCheckEnabled: true,
  updateManifestUrl: ''
}

function cloneSettings(src: AppSettings): AppSettings {
  return {
    ...src,
    shortcuts: { ...src.shortcuts },
    enabledAgents: { ...src.enabledAgents },
    customAcpAgents: structuredClone(src.customAcpAgents ?? {}),
    defaultModelByAgent: { ...src.defaultModelByAgent },
    defaultEffortByAgent: { ...src.defaultEffortByAgent },
    agentBinaryOverrides: { ...src.agentBinaryOverrides },
    agentExtraEnv: { ...src.agentExtraEnv }
  }
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback
  return Math.max(min, Math.min(max, Math.round(val)))
}

function sanitizeOptionalHttpsUrl(raw: string): string {
  const trimmed = raw.trim().slice(0, 512)
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
      return parsed.href
    }
  } catch {
    // Reject non-URL / plaintext http / credentialed URLs safely by falling back to empty
  }
  return ''
}

export function readAppSettings(file: string) {
  const source = readPrivate(file)
  if (source === null) return null
  try {
    const parsed: Partial<AppSettings> & { appearanceRevision?: number } = JSON.parse(source)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        !Object.keys(parsed).some(key => Object.hasOwn(DEFAULT_APP_SETTINGS, key))) throw new Error()
    return { source, parsed }
  } catch {
    throw uiError('settingsRead', new Error('无法识别园区设置，已保留原文件。请核对目录和备份。'))
  }
}

export type PreloadedAppSettings = ReturnType<typeof readAppSettings>

export interface SettingsStoreOptions {
  /** True when the caller already verified `userDataPath` via `prepareDataRoot` during boot. */
  rootPrepared?: boolean
  /** Pre-read result from `readAppSettings` during boot (consumed once during initial `init()`). */
  preloaded?: PreloadedAppSettings
  /** Must be true when `preloaded` (including `null` for first launch) should be used on initial load. */
  hasPreloaded?: boolean
}

export class SettingsStore {
  private readonly filePath: string
  private settings: AppSettings = cloneSettings(DEFAULT_APP_SETTINGS)
  private initializing?: Promise<void>
  private source: string | null = null
  private pendingWrite = Promise.resolve()
  private initialBoot?: SettingsStoreOptions

  private readonly languageListeners = new Set<(value: LanguagePreference) => void>()

  private readonly trayListeners = new Set<(visible: boolean) => void>()

  onTrayChange(listener: (visible: boolean) => void) {
    this.trayListeners.add(listener)
    return () => { this.trayListeners.delete(listener) }
  }

  onLanguageChange(listener: (value: LanguagePreference) => void) {
    this.languageListeners.add(listener)
    return () => { this.languageListeners.delete(listener) }
  }

  constructor(userDataPath: string, options?: SettingsStoreOptions) {
    this.filePath = path.join(userDataPath, 'settings.json')
    if (options) {
      this.initialBoot = { ...options }
    }
  }

  public init(): Promise<void> {
    return this.initializing ??= this.load().catch(error => {
      this.initializing = undefined
      throw error
    })
  }

  private async load(): Promise<void> {
    const boot = this.initialBoot
    this.initialBoot = undefined
    if (!boot?.rootPrepared) {
      prepareDataRoot(path.dirname(this.filePath))
    }
    const existing = boot?.hasPreloaded ? (boot.preloaded ?? null) : readAppSettings(this.filePath)
    if (!existing) return this.writeSettings(this.settings)
    this.source = existing.source
    const { parsed } = existing
    let loaded: AppSettings
    try {
      if (parsed.appearanceRevision !== APPEARANCE_REVISION && (!parsed.skin || parsed.skin === 'harbor')) {
        parsed.skin = DEFAULT_SKIN
      }
      loaded = this.mergeSanitized(DEFAULT_APP_SETTINGS, parsed)
    } catch {
      throw uiError('settingsRead', new Error('无法识别园区设置，已保留原文件。请核对目录和备份。'))
    }
    if (parsed.appearanceRevision !== APPEARANCE_REVISION) {
      // Upgrade only appearance fields. Keep legacy and newer-version keys intact.
      this.writeSettings({ ...parsed, skin: loaded.skin })
    }
    this.settings = loaded
  }

  public getSync(): AppSettings {
    return cloneSettings(this.settings)
  }

  public async get(): Promise<AppSettings> {
    await this.init()
    return this.getSync()
  }

  public async update(patch: UpdateAppSettingsPatch): Promise<AppSettings> {
    const changes = structuredClone(patch)
    return this.persist(current => this.mergeSanitized(current, changes))
  }

  public async reset(): Promise<AppSettings> {
    return this.persist(() => cloneSettings(DEFAULT_APP_SETTINGS))
  }

  private mergeSanitized(base: AppSettings, patch: UpdateAppSettingsPatch): AppSettings {
    const customAcpAgents: AppSettings['customAcpAgents'] = {}
    const enabledAgents = { ...base.enabledAgents }
    for (const [id, input] of Object.entries(patch.customAcpAgents ?? base.customAcpAgents ?? {})) {
      if (!isCustomAgentKind(id)) continue
      const config = customAgent.safeParse(input)
      if (!config.success) continue
      customAcpAgents[id] = config.data
      // Newly added custom ACP agents stay disabled until explicitly enabled via PROVIDERS_TOGGLE.
      enabledAgents[id] ??= false
    }
    const removed = Object.keys(enabledAgents).filter(isCustomAgentKind).filter(id => !customAcpAgents[id])
    for (const id of removed) delete enabledAgents[id]
    const kinds = configuredAgents(enabledAgents)
    const next: AppSettings = {
      // General
      language: patch.language === 'system' ? 'system' : matchLocale(patch.language) ?? base.language,
      defaultOpenInAppId:
        typeof patch.defaultOpenInAppId === 'string' && patch.defaultOpenInAppId.trim()
          ? patch.defaultOpenInAppId.trim().slice(0, 64)
          : base.defaultOpenInAppId,
      closeToTray: typeof patch.closeToTray === 'boolean' ? patch.closeToTray : base.closeToTray,
      showTrayIcon: typeof patch.showTrayIcon === 'boolean' ? patch.showTrayIcon : base.showTrayIcon,
      uiZoomPercent: clampInt(patch.uiZoomPercent, 85, 130, base.uiZoomPercent),
      shortcuts: readShortcuts(patch.shortcuts, base.shortcuts),
      restoreLastSession:
        typeof patch.restoreLastSession === 'boolean'
          ? patch.restoreLastSession
          : base.restoreLastSession,

      // Appearance
      theme: patch.theme && VALID_THEMES.has(patch.theme) ? patch.theme : base.theme,
      skin: patch.skin && VALID_SKINS.has(patch.skin) ? patch.skin : (base.skin ?? DEFAULT_SKIN),
      fontSize: patch.fontSize && VALID_FONTS.has(patch.fontSize) ? patch.fontSize : base.fontSize,
      density: patch.density && VALID_DENSITIES.has(patch.density) ? patch.density : base.density,
      codeFontFamily:
        patch.codeFontFamily && VALID_CODE_FONTS.has(patch.codeFontFamily)
          ? patch.codeFontFamily
          : base.codeFontFamily,
      chatWidth:
        patch.chatWidth && VALID_CHAT_WIDTHS.has(patch.chatWidth)
          ? patch.chatWidth
          : base.chatWidth,

      // Notifications
      notificationsEnabled:
        typeof patch.notificationsEnabled === 'boolean'
          ? patch.notificationsEnabled
          : base.notificationsEnabled,
      notifyOnComplete:
        typeof patch.notifyOnComplete === 'boolean'
          ? patch.notifyOnComplete
          : base.notifyOnComplete,
      notifyOnApproval:
        typeof patch.notifyOnApproval === 'boolean'
          ? patch.notifyOnApproval
          : base.notifyOnApproval,
      notifyOnError:
        typeof patch.notifyOnError === 'boolean' ? patch.notifyOnError : base.notifyOnError,
      notifyOnlyWhenUnfocused:
        typeof patch.notifyOnlyWhenUnfocused === 'boolean'
          ? patch.notifyOnlyWhenUnfocused
          : base.notifyOnlyWhenUnfocused,
      notifyOnGroupMention:
        typeof patch.notifyOnGroupMention === 'boolean'
          ? patch.notifyOnGroupMention
          : base.notifyOnGroupMention,
      strongMentionAlertWhenFocused:
        typeof patch.strongMentionAlertWhenFocused === 'boolean'
          ? patch.strongMentionAlertWhenFocused
          : base.strongMentionAlertWhenFocused,
      notificationSound:
        patch.notificationSound && VALID_NOTIFICATION_SOUNDS.has(patch.notificationSound)
          ? patch.notificationSound
          : base.notificationSound,
      showDockBadge:
        typeof patch.showDockBadge === 'boolean' ? patch.showDockBadge : base.showDockBadge,

      // Chat
      sendKey: patch.sendKey && VALID_SEND_KEYS.has(patch.sendKey) ? patch.sendKey : base.sendKey,
      autoTitleSessions:
        typeof patch.autoTitleSessions === 'boolean'
          ? patch.autoTitleSessions
          : base.autoTitleSessions,
      autoTriageRequirementMentions:
        typeof patch.autoTriageRequirementMentions === 'boolean'
          ? patch.autoTriageRequirementMentions
          : base.autoTriageRequirementMentions,
      aiWorkflowBroadcastPolicy:
        patch.aiWorkflowBroadcastPolicy === 'confirm' || patch.aiWorkflowBroadcastPolicy === 'auto'
          ? patch.aiWorkflowBroadcastPolicy
          : (base.aiWorkflowBroadcastPolicy ?? 'confirm'),
      expandThinkingByDefault:
        typeof patch.expandThinkingByDefault === 'boolean'
          ? patch.expandThinkingByDefault
          : base.expandThinkingByDefault,
      expandToolsByDefault:
        typeof patch.expandToolsByDefault === 'boolean'
          ? patch.expandToolsByDefault
          : base.expandToolsByDefault,
      showUsageMetrics:
        typeof patch.showUsageMetrics === 'boolean'
          ? patch.showUsageMetrics
          : base.showUsageMetrics,
      autoScrollToBottom:
        typeof patch.autoScrollToBottom === 'boolean'
          ? patch.autoScrollToBottom
          : base.autoScrollToBottom,
      autoCompactEnabled:
        typeof patch.autoCompactEnabled === 'boolean'
          ? patch.autoCompactEnabled
          : base.autoCompactEnabled,
      autoCompactThresholdPercent: clampInt(
        patch.autoCompactThresholdPercent,
        50,
        95,
        base.autoCompactThresholdPercent
      ),
      globalInstructions:
        typeof patch.globalInstructions === 'string'
          ? patch.globalInstructions.trim().slice(0, 8000)
          : base.globalInstructions,

      // Agents
      autoUpdateCodex:
        typeof patch.autoUpdateCodex === 'boolean' ? patch.autoUpdateCodex : base.autoUpdateCodex,
      enabledAgents,
      customAcpAgents,
      defaultAgentType:
        patch.defaultAgentType && kinds.includes(patch.defaultAgentType)
          ? patch.defaultAgentType
          : base.defaultAgentType,
      defaultModelByAgent: { ...base.defaultModelByAgent },
      defaultEffortByAgent: { ...base.defaultEffortByAgent },
      defaultPermissionMode: resolvePermissionMode(patch.defaultPermissionMode) ?? base.defaultPermissionMode,
      defaultServiceTier:
        patch.defaultServiceTier && VALID_TIERS.has(patch.defaultServiceTier)
          ? patch.defaultServiceTier
          : base.defaultServiceTier,
      agentBinaryOverrides: { ...base.agentBinaryOverrides },
      agentExtraEnv: { ...base.agentExtraEnv },

      // Computer Use
      computerUseEnabled:
        typeof patch.computerUseEnabled === 'boolean'
          ? patch.computerUseEnabled
          : base.computerUseEnabled,
      computerUseOverlayEnabled:
        typeof patch.computerUseOverlayEnabled === 'boolean'
          ? patch.computerUseOverlayEnabled
          : base.computerUseOverlayEnabled,

      // Subagents
      subagentMaxDepth: clampInt(patch.subagentMaxDepth, 1, 2, base.subagentMaxDepth),
      subagentMaxConcurrent: clampInt(patch.subagentMaxConcurrent, 1, 8, base.subagentMaxConcurrent),
      subagentMaxTotalSpawns: clampInt(patch.subagentMaxTotalSpawns, 1, 50, base.subagentMaxTotalSpawns),
      subagentDefaultWorkspace:
        patch.subagentDefaultWorkspace && VALID_SUBAGENT_WORKSPACES.has(patch.subagentDefaultWorkspace)
          ? patch.subagentDefaultWorkspace
          : base.subagentDefaultWorkspace,
      subagentAllowCoordinatorApproveOnce:
        typeof patch.subagentAllowCoordinatorApproveOnce === 'boolean'
          ? patch.subagentAllowCoordinatorApproveOnce
          : base.subagentAllowCoordinatorApproveOnce,

      // Quota
      quotaDisplayMode:
        patch.quotaDisplayMode && VALID_QUOTA_DISPLAY_MODES.has(patch.quotaDisplayMode)
          ? patch.quotaDisplayMode
          : base.quotaDisplayMode,
      showQuotaInStatusBar:
        typeof patch.showQuotaInStatusBar === 'boolean'
          ? patch.showQuotaInStatusBar
          : base.showQuotaInStatusBar,

      // Terminal
      terminalShell:
        typeof patch.terminalShell === 'string'
          ? patch.terminalShell.trim().slice(0, 512)
          : base.terminalShell,
      terminalFontSize: clampInt(patch.terminalFontSize, 11, 18, base.terminalFontSize),
      terminalFontFamily:
        patch.terminalFontFamily && VALID_CODE_FONTS.has(patch.terminalFontFamily)
          ? patch.terminalFontFamily
          : base.terminalFontFamily,
      terminalCursorStyle:
        patch.terminalCursorStyle && VALID_TERMINAL_CURSORS.has(patch.terminalCursorStyle)
          ? patch.terminalCursorStyle
          : base.terminalCursorStyle,
      terminalCursorBlink:
        typeof patch.terminalCursorBlink === 'boolean'
          ? patch.terminalCursorBlink
          : base.terminalCursorBlink,
      terminalScrollback: clampInt(patch.terminalScrollback, 500, 20000, base.terminalScrollback),
      terminalCopyOnSelect:
        typeof patch.terminalCopyOnSelect === 'boolean'
          ? patch.terminalCopyOnSelect
          : base.terminalCopyOnSelect,
      terminalTheme:
        patch.terminalTheme && VALID_TERMINAL_THEMES.has(patch.terminalTheme)
          ? patch.terminalTheme
          : base.terminalTheme,

      // Static Update Checker
      updateCheckEnabled:
        typeof patch.updateCheckEnabled === 'boolean'
          ? patch.updateCheckEnabled
          : base.updateCheckEnabled,
      updateManifestUrl:
        typeof patch.updateManifestUrl === 'string'
          ? sanitizeOptionalHttpsUrl(patch.updateManifestUrl)
          : base.updateManifestUrl
    }

    for (const id of removed) {
      delete next.defaultModelByAgent[id]
      delete next.defaultEffortByAgent[id]
    }
    if (patch.defaultModelByAgent && typeof patch.defaultModelByAgent === 'object') {
      for (const k of kinds) {
        const val = patch.defaultModelByAgent[k]
        if (val === undefined) continue
        if (val === '' || val === null) {
          delete next.defaultModelByAgent[k]
        } else if (typeof val === 'string') {
          next.defaultModelByAgent[k] = val
        }
      }
    }

    if (patch.defaultEffortByAgent && typeof patch.defaultEffortByAgent === 'object') {
      for (const k of kinds) {
        const val = patch.defaultEffortByAgent[k]
        if (val === undefined) continue
        if (!val) {
          delete next.defaultEffortByAgent[k]
        } else if (VALID_EFFORTS.has(val)) {
          next.defaultEffortByAgent[k] = val
        }
      }
    }

    if (patch.agentBinaryOverrides && typeof patch.agentBinaryOverrides === 'object') {
      for (const k of AGENT_KINDS) {
        const val = patch.agentBinaryOverrides[k]
        if (val === undefined) continue
        if (val === null || (typeof val === 'string' && val.trim() === '')) {
          delete next.agentBinaryOverrides[k]
        } else if (typeof val === 'string' && isCliBinaryReference(val)) {
          // Older versions saved whole install commands here. Ignore those
          // values on load so automatic detection and installation can run.
          next.agentBinaryOverrides[k] = val.trim().slice(0, 512)
        }
      }
    }

    if (patch.agentExtraEnv && typeof patch.agentExtraEnv === 'object' && !Array.isArray(patch.agentExtraEnv)) {
      const sanitizedEnv: Record<string, string> = {}
      for (const [rawKey, rawVal] of Object.entries(patch.agentExtraEnv)) {
        const key = rawKey.trim()
        if (!key || !ENV_KEY_RE.test(key)) continue
        if (typeof rawVal !== 'string') continue
        sanitizedEnv[key] = rawVal
      }
      next.agentExtraEnv = sanitizedEnv
    }

    if (patch.enabledAgents && typeof patch.enabledAgents === 'object') {
      for (const k of kinds) {
        const val = patch.enabledAgents[k]
        if (typeof val === 'boolean') {
          next.enabledAgents[k] = val
        }
      }
    }

    if (!agentEnabled(next.enabledAgents, next.defaultAgentType)) {
      const fallback = kinds.find((k) => agentEnabled(next.enabledAgents, k))
      if (fallback) {
        next.defaultAgentType = fallback
      }
    }

    return next
  }

  private persist(build: (current: AppSettings) => AppSettings): Promise<AppSettings> {
    // Merge only against committed settings. A failed write rejects its caller
    // without leaking the candidate into the next save or blocking the queue.
    const write = this.pendingWrite.then(async () => {
      await this.init()
      const next = build(this.settings)
      this.writeSettings(next)
      const changed = this.settings.language !== next.language
      const trayChanged = this.settings.showTrayIcon !== next.showTrayIcon
      this.settings = next
      if (changed) {
        for (const listen of this.languageListeners) listen(next.language)
      }
      if (trayChanged) {
        for (const listen of this.trayListeners) listen(next.showTrayIcon)
      }
      return this.getSync()
    })
    this.pendingWrite = write.then(() => undefined, () => undefined)
    return write
  }

  private writeSettings(settings: Partial<AppSettings>): void {
    const dir = prepareDataRoot(path.dirname(this.filePath))
    if (readPrivate(this.filePath) !== this.source) {
      throw uiError('settingsSave', new Error('园区设置已在外部更改，原文件已保留。请核对后重启。'))
    }
    const data = JSON.stringify({ ...settings, appearanceRevision: APPEARANCE_REVISION }, null, 2) + '\n'
    const tmp = path.join(dir, `.settings.tmp.${process.pid}.${randomBytes(12).toString('hex')}`)
    writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' })
    if (this.source === null) {
      // Never replace a file that appeared during first initialization.
      try { linkSync(tmp, this.filePath) } finally { unlinkSync(tmp) }
    } else {
      renameSync(tmp, this.filePath)
    }
    this.source = data
  }
}
