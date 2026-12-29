import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALE_CODES,
  formatTemplate,
  getLocaleOption,
  normalizeLocale,
  type Locale,
  type TemplateParams
} from '@iipark/protocol/i18n'
import type { Translate } from '../shared/i18n-core.js'
import { translateMainShared } from '../shared/main-i18n.js'
import { NEW_CHAT_TITLES } from './i18n-locales/new-chat-titles.js'

export type { Locale }

const en = {
  // Tray & Application Menu
  'tray.connected': 'IIPark · Enterprise Connected ({{nodeName}})',
  'tray.connecting': 'IIPark · Connecting to Enterprise...',
  'tray.localMode': 'IIPark · Local Mode',
  'tray.noAgents': 'No enabled local engines',
  'tray.statusLine': 'Engines: {{agents}} · Skills: {{count}}',
  'tray.open': 'Open IIPark',
  'tray.syncSkills': 'Sync Team Skills Now',
  'tray.syncNotifyTitle': 'IIPark Skill Sync',
  'tray.syncNotifySuccess': 'Synced {{count}} team skill(s)',
  'tray.syncNotifyFailed': 'Sync could not complete',
  'tray.quit': 'Quit IIPark',

  'menu.about': 'About IIPark',
  'menu.syncSkills': 'Sync Team Skills Now',
  'menu.hide': 'Hide IIPark',
  'menu.hideOthers': 'Hide Others',
  'menu.showAll': 'Show All',
  'menu.quit': 'Quit IIPark',
  'menu.edit': 'Edit',
  'menu.undo': 'Undo',
  'menu.redo': 'Redo',
  'menu.cut': 'Cut',
  'menu.copy': 'Copy',
  'menu.paste': 'Paste',
  'menu.selectAll': 'Select All',
  'menu.view': 'View',
  'menu.reload': 'Reload',
  'menu.forceReload': 'Force Reload',
  'menu.devTools': 'Toggle Developer Tools',
  'menu.resetZoom': 'Actual Size',
  'menu.zoomIn': 'Zoom In',
  'menu.zoomOut': 'Zoom Out',
  'menu.fullScreen': 'Toggle Full Screen',
  'menu.window': 'Window',
  'menu.minimize': 'Minimize',
  'menu.zoom': 'Zoom',
  'menu.front': 'Bring All to Front',
  'menu.close': 'Close',

  // Workspace Inspector & Dialogs
  'workspace.outsideRoot': 'Requested path is outside the current workspace folder',
  'workspace.pickFolderTitle': 'Select Workspace Folder',
  'workspace.pickFolderButton': 'Select Folder',
  'workspace.pickFilesTitle': 'Select File or Image Attachments',
  'workspace.pickFilesButton': 'Add to Chat',
  'workspace.pathIsDirectory': 'Selected path is a folder',
  'workspace.imageTooLarge': 'Image exceeds the 5 MB preview limit; open it in Finder instead',
  'workspace.appFinder': 'Finder',
  'workspace.appTerminal': 'Terminal',
  'workspace.appFileManager': 'File Manager',
  'workspace.missingTargetPath': 'Target path is required',
  'workspace.pathNotFound': 'Path does not exist: {{path}}',
  'workspace.unknownApp': 'Unknown app: {{appId}}',

  // Projects Store
  'project.untitled': 'Untitled Project',
  'project.gitMissingFolder': 'No workspace folder selected',
  'project.gitEmptyMessage': 'Commit message cannot be empty',
  'project.gitNotRepo': 'Current folder is not a Git repository',

  // Enterprise Bridge
  'enterprise.serverUrlEmpty': 'Server URL cannot be empty',
  'enterprise.serverUrlInvalid': 'Invalid server URL format, e.g. http://localhost:3100',
  'enterprise.serverUrlScheme': 'Server URL must use http:// or https://',
  'enterprise.notIIParkServer': 'This URL does not appear to be an IIPark server. Please verify the address.',
  'enterprise.tenantSuspended': 'This team workspace is currently suspended. Please contact your administrator.',
  'enterprise.relativePathOnly': 'Request path must be relative',
  'enterprise.missingSessionId': 'Missing sessionId',
  'enterprise.signInRequired': 'Please sign in to IIPark Enterprise first',
  'enterprise.viewerNoNode': 'Viewer role is read-only; local execution node will not start',
  'enterprise.autoConnectFailed': 'Node auto-connect failed',
  'enterprise.loginFailed': 'Sign-in failed. Please check your email and password.',
  'enterprise.registerFailed': 'Registration failed',
  'enterprise.signInBeforeSync': 'Please sign in to IIPark Enterprise before syncing team skills',

  // AI Providers
  'provider.npmRecommended': 'npm (Recommended)',
  'provider.officialScript': 'Official install script',
  'provider.officialScriptRecommended': 'Official install script (Recommended)',
  'provider.powershellRecommended': 'PowerShell (Recommended)',
  'provider.codex.description':
    'Official OpenAI terminal coding agent supporting GPT-5 models, Skills, plugins, and MCP tools',
  'provider.codex.loginHint':
    'Running `codex login` opens your browser to authorize your ChatGPT subscription or OpenAI account; status refreshes automatically once done.',
  'provider.agy.description':
    'Google Antigravity CLI (agy) supporting Gemini & Claude models, native workflows, and ACP',
  'provider.agy.loginHint':
    'Launch `agy` and follow the terminal prompt to sign in with Google or enterprise SSO. Press Ctrl+D twice after authorizing, or click "Done & Recheck" above.',
  'provider.auth.chatgpt': 'ChatGPT Subscription',
  'provider.auth.authorized': 'Authorized',
  'provider.auth.google': 'Google Account',
  'provider.action.installTitle': 'Install {{name}} CLI',
  'provider.action.noInstallCommand': 'No install command available for this OS',
  'provider.action.loginTitle': '{{name}} Sign In',
  'provider.action.logoutTitle': '{{name}} Sign Out',
  'provider.action.agyLogoutHint': 'For Antigravity, run /logout inside the interactive CLI terminal',
  'provider.action.unsupported': 'Unsupported action: {{action}}',
  'provider.action.terminalNotReady': 'Terminal service is not initialized',
  'provider.action.terminalLaunchFailed': 'Unable to start local interactive terminal',

  // AI Provider Account Switching
  'accounts.codex.systemDefault': 'System default',
  'accounts.codex.unnamed': 'Codex account',
  'accounts.codex.needsSignIn': 'This Codex account needs you to sign in again before switching.',
  'accounts.codex.systemNotSignedIn': 'System default Codex (~/.codex) is not signed in.',
  'accounts.codex.loginNoCredentials': 'Codex login completed, but no valid credentials were saved.',
  'accounts.agy.savedGoogle': 'Saved Google account',
  'accounts.agy.sealerUnavailable': 'OS secure encryption storage is unavailable on this host.',
  'accounts.agy.noSystemDefault': 'Antigravity requires selecting a saved account.',
  'accounts.agy.notSignedIn': 'Sign in with agy first, then save the current account.',
  'accounts.agy.cannotRemoveActive': 'Switch Antigravity to another account before removing the active one.',
  'accounts.error.notFound': 'Selected account no longer exists.',
  'accounts.error.incomplete': 'Could not verify the {{name}} login. Complete sign-in and try again.',
  'accounts.error.different': 'The signed-in account differs from the selected account. Use Add account to keep both.',
  'accounts.error.noPendingLogin': 'No active sign-in session was found.',
  'accounts.action.addTitle': 'Add {{name}} Account',
  'accounts.action.reauthTitle': 'Re-authenticate {{name}} Account',

  // Skills Scanner
  'skill.localDefaultDescription': 'Locally installed Skill',

  // JSON-RPC Stdio
  'rpc.spawnFailed': 'Failed to start process ({{command}}): {{error}}',
  'rpc.exitedWithDetail': 'Agent process exited (code={{code}}, signal={{signal}}): {{detail}}',
  'rpc.exited': 'Agent process exited (code={{code}}, signal={{signal}})',
  'rpc.sendClosed': 'Cannot send {{method}}: agent process is closed',
  'rpc.timeout': 'JSON-RPC request timed out: {{method}} ({{timeoutMs}}ms)',
  'rpc.sessionClosed': 'Agent session closed',

  // Local Agent Engine
  'engine.newChat': NEW_CHAT_TITLES.en,
  'engine.roleUser': 'User',
  'engine.roleAssistant': 'Assistant',
  'engine.handoffHeader': '[Conversation Handoff Summary — seamlessly continue based on this context]',
  'engine.export.engine': 'Engine',
  'engine.export.workspace': 'Workspace Folder',
  'engine.export.noWorkspace': 'None (General Chat)',
  'engine.export.exportedAt': 'Exported At',
  'engine.export.userHeading': '## User',
  'engine.export.assistantHeading': '## Assistant',
  'engine.export.command': 'Command',
  'engine.export.attachments': 'Attachments',
  'engine.export.toolCall': 'Tool Call: {{title}} ({{status}})',
  'engine.export.fileChange': 'File Change: `{{path}}` ({{kind}})',
  'engine.export.dialogTitle': 'Export Chat as Markdown',
  'engine.export.markdownFilter': 'Markdown Files',
  'engine.forkSuffix': '{{title}} (Fork)',
  'engine.sessionNotFound': 'Chat session not found',
  'engine.messageNotFound': 'Message not found',
  'engine.busyCompact': 'Chat is currently running; please wait before compacting context',
  'engine.compactNativeDone':
    'Context compacted via the native engine; core memory is preserved for upcoming turns.',
  'engine.compactFallbackDone':
    'Conversation history was condensed into a concise summary for seamless continuation.',
  'engine.emptyMessage': 'Message cannot be empty',
  'engine.busySend': 'Chat is currently running; add to queue or click Stop first',
  'engine.providerDisabled':
    '“{{label}}” is disabled. Open “Settings”, select it under “Other engines”, then click “Enable”.',
  'engine.unsupportedAgent': 'Unsupported agent type: {{agentType}}',
  'engine.globalInstructionsHeader': '[Global Personal Instructions]',
  'engine.projectInstructionsHeader': '[Project-Specific Instructions: {{name}}]',
  'engine.attachmentOnlyPrompt': 'Please inspect the attached files and provide your analysis.',
  'engine.adapterNotFound': 'Agent adapter not found',

  // Agy & Codex Adapters
  'agy.workflow.goal': 'Describe your goal and Antigravity will iterate until complete',
  'agy.workflow.compact': 'Compact current conversation history to free up context window',
  'agy.workflow.schedule': 'Provide scheduled or recurring instructions and timing',
  'agy.workflow.browser': 'Specify the webpage or browser automation task',
  'agy.workflow.plan': 'Describe a complex task to draft a detailed plan before execution',
  'agy.workflow.grillMe': 'Share your idea or plan for an interactive requirements interview',
  'agy.workflow.teamwork': 'Describe a large goal to coordinate a multi-agent team',
  'agy.workflow.learn': 'Summarize lessons learned into a reusable Skill or rule',
  'agy.workflow.boost': 'Describe a complex task to launch the Boost multi-agent orchestrator',
  'agy.workflow.swarm': 'Describe a multi-agent collaboration task and role split',

  'codex.cmd.review.desc': 'Run Codex native code review (reviews uncommitted changes by default)',
  'codex.cmd.review.hint': 'Optional: specify review focus, or leave empty for uncommitted changes',
  'codex.cmd.plan.desc': 'Enter read-only planning mode to break down approach and risks first',
  'codex.cmd.plan.hint': 'Describe your task and Codex will produce a structured execution plan',
  'codex.cmd.compact.desc': 'Invoke Codex native thread compaction to free up context window',
  'codex.cmd.compact.hint': 'Compact current thread history immediately',
  'codex.cmd.fork.desc': 'Fork a new conversation from the current thread with full context',
  'codex.cmd.fork.hint': 'Create a branched chat from the current state',
  'codex.cmd.mcp.desc': 'Inspect connected Codex MCP servers and tool status',
  'codex.cmd.mcp.hint': 'View MCP servers and tools',

  'adapter.tool.runCommand': 'Run command: {{detail}}',
  'adapter.tool.runCommandPlain': 'Run command',
  'adapter.tool.readFile': 'Read file: {{detail}}',
  'adapter.tool.readFilePlain': 'Read file',
  'adapter.tool.editFile': 'Edit file: {{detail}}',
  'adapter.tool.editFilePlain': 'Edit file',
  'adapter.tool.search': 'Search: {{detail}}',
  'adapter.tool.searchPlain': 'Search files',
  'adapter.tool.teamSkill': 'Invoke Team Skill: {{detail}}',
  'adapter.tool.teamSkillPlain': 'Invoke Team Skill',
  'adapter.tool.teamSkillMcp': 'Invoke Team Skill / MCP: {{detail}}',
  'adapter.tool.teamSkillMcpPlain': 'Invoke Team Skill / MCP',
  'adapter.tool.webSearch': 'Web search: {{detail}}',
  'adapter.tool.webSearchPlain': 'Web search',
  'adapter.tool.generic': 'Tool call: {{detail}}',
  'adapter.tool.genericPlain': 'Tool call',
  'adapter.tool.subagentCollab.spawn': 'Delegate subagent: {{detail}}',
  'adapter.tool.subagentCollab.spawnPlain': 'Delegate subagent',
  'adapter.tool.subagentCollab.sendInput': 'Message subagent: {{detail}}',
  'adapter.tool.subagentCollab.sendInputPlain': 'Message subagent',
  'adapter.tool.subagentCollab.followupTask': 'Follow up with subagent: {{detail}}',
  'adapter.tool.subagentCollab.followupTaskPlain': 'Follow up with subagent',
  'adapter.tool.subagentCollab.wait': 'Wait for subagent: {{detail}}',
  'adapter.tool.subagentCollab.waitPlain': 'Wait for subagent',
  'adapter.tool.subagentCollab.closeAgent': 'Close subagent: {{detail}}',
  'adapter.tool.subagentCollab.closeAgentPlain': 'Close subagent',
  'adapter.tool.subagentCollab.resumeAgent': 'Resume subagent: {{detail}}',
  'adapter.tool.subagentCollab.resumeAgentPlain': 'Resume subagent',
  'adapter.tool.subagentCollab.completed': 'Subagent completed: {{detail}}',
  'adapter.tool.subagentCollab.completedPlain': 'Subagent completed',
  'adapter.tool.subagentCollab.interrupted': 'Subagent interrupted: {{detail}}',
  'adapter.tool.subagentCollab.interruptedPlain': 'Subagent interrupted',
  'adapter.tool.subagentCollab.generic': 'Subagent collaboration: {{detail}}',
  'adapter.tool.subagentCollab.genericPlain': 'Subagent collaboration',
  'adapter.tool.subagentCollab.moreTargets': '{{targets}} (+{{count}})',

  'adapter.prompt.additionalSkills': '[Also apply these additional Skills]',
  'adapter.prompt.specifiedSkills': '[Apply these specified Skills]',
  'adapter.prompt.folderTag': 'Folder',
  'adapter.prompt.fileTag': 'File',
  'adapter.prompt.threadTag': 'Referenced Thread',
  'adapter.prompt.memoryTag': 'Team Memory',
  'adapter.prompt.imageTag': 'Image',
  'adapter.prompt.referencedContext': '[User-Referenced Context]',
  'adapter.prompt.attachedFiles':
    '[The user attached these local files; read them directly if needed]',

  'adapter.error.turnInProgress': 'A reply is already in progress; please wait or click Stop first',
  'adapter.error.processNotRunning': 'Current session process is not running',
  'adapter.error.approvalExpired': 'This approval request has expired or was already handled',
  'adapter.error.questionExpired': 'This question has expired or was already answered',
  'adapter.error.agyNoSessionId': 'Antigravity did not return a valid sessionId',
  'adapter.error.codexExitedWithDetail': 'Codex process ended unexpectedly (code={{code}}): {{detail}}',
  'adapter.error.codexExited': 'Codex process ended unexpectedly (code={{code}})',
  'adapter.error.codexNoThreadId': 'Codex did not return a valid threadId',
  'adapter.error.codexFailed': 'Codex execution failed',
  'adapter.error.codexModelCatalog': 'Codex did not return a valid list of selectable models.',

  'adapter.optionLabel': 'Option {{index}}',
  'adapter.agy.confirmTitle': 'Antigravity needs your confirmation',
  'adapter.agy.approvalTitle': 'Antigravity requests action confirmation',
  'adapter.codex.confirmTitle': 'Codex needs your confirmation',
  'adapter.codex.confirmPrompt': 'Please select or enter your preference:',
  'adapter.codex.approveCommand': 'Codex requests to run a local command',
  'adapter.codex.approveFileChange': 'Codex requests to modify local files',
  'adapter.codex.approvePermission': 'Codex requests additional permissions',
  'adapter.approval.defaultSummary': 'Please confirm whether to allow this action to continue',
  'adapter.approval.allowOnce': 'Allow once',
  'adapter.approval.allowAlways': 'Allow for session',
  'adapter.approval.rejectAlways': 'Always deny',
  'adapter.approval.deny': 'Deny',

  // Private Mention AI Triage & Requirement Bot
  'triage.action.dispatchExisting': 'Send to "{{title}}"',
  'triage.action.dispatchExistingDesc': 'Apply the card and continue handling this task in your existing session.',
  'triage.action.startStageAndRun': 'Start "{{stage}}" & Run AI',
  'triage.action.startStageAndRunDesc': 'Activate the target stage, ensure its worktree, and launch a session.',
  'triage.action.openNewSession': 'Open New Session',
  'triage.action.openNewSessionDesc': 'Configure project, agent, model, and effort in the New Session modal.',
  'triage.action.postReply': 'Quick Reply in Group',
  'triage.action.postReplyDesc': 'Post a concise acknowledgement back to the requirement group chat.',
  'triage.action.ignoreCard': 'Ignore Card',
  'triage.action.ignoreCardDesc': 'Mark this card as ignored without changing stage status.',
  'triage.action.acknowledge': 'Acknowledge',
  'triage.action.acknowledgeDesc': 'Dismiss this private suggestion tray.',
  'triage.defaultAckReply': 'Received — checking this now and will follow up shortly.',
  'triage.fallbackSummary': 'You were mentioned on a requirement update.',
  'triage.impact.handoff': 'Upstream stage completed and handed off work for your review and implementation.',
  'triage.impact.task_dispatch': 'A cross-stage task was dispatched to your stage and requires follow-up.',
  'triage.impact.rework': 'Rework was requested on your stage; review the blocking findings and push a fix.',
  'triage.impact.contract_change': 'Upstream contract or interface changed; check local code, types, and mocks.',
  'triage.impact.mention': 'A teammate mentioned you in the requirement group chat.',
  'bot.contextUnavailable': 'Unable to load requirement group chat context from the server.',
  'bot.emptyReply': 'The local Requirement Bot returned an empty reply.',
  'bot.sessionDispatched': 'Session created and task sent. Open the session for progress and results.',
  'bot.sessionCreated': 'Session created.',
  'bot.initialSendFailed': 'Session created, but the task could not be sent.',
  'bot.taskSent': 'Task sent to the session.',
  'bot.taskQueued': 'Task queued in the session.',
  'bot.replyTimedOut': 'The assistant timed out before finishing its reply.',
  'bot.defaultActionReply': 'Requested requirement actions have been processed.'
} as const

export type MainTranslationKey = keyof typeof en
type MainDictionary = Record<MainTranslationKey, string>

// Original localizations of model-facing context headers (checked without loading dicts).
const ORIGINAL_MAIN_LOCALES: ReadonlySet<Locale> = new Set([
  'en',
  'zh-CN',
  'zh-TW',
  'ja',
  'ko',
  'es',
  'fr',
  'de',
  'pt-BR',
  'ru',
  'it',
  'ar'
])

const SUPPORTED_LOCALE_SET: ReadonlySet<string> = new Set(SUPPORTED_LOCALE_CODES)
const DEFAULT_NEW_CHAT_TITLES: ReadonlySet<string> = new Set(Object.values(NEW_CHAT_TITLES))
const loadedMainLocales = new Map<Locale, MainDictionary>([[DEFAULT_LOCALE, en]])

type BuiltinModuleLoader = (id: string) => unknown
let cachedRequire: ((specifier: string) => unknown) | undefined

function loadMainLocaleFromDisk(locale: Locale): MainDictionary {
  const getBuiltinModule = (globalThis.process as { getBuiltinModule?: BuiltinModuleLoader } | undefined)?.getBuiltinModule
  if (!getBuiltinModule) return en
  try {
    const fs = getBuiltinModule('node:fs') as typeof import('node:fs') | undefined
    const url = getBuiltinModule('node:url') as typeof import('node:url') | undefined
    if (fs && url) {
      const jsonPath = url.fileURLToPath(new URL(`./i18n-locales/${locale}.json`, import.meta.url))
      if (fs.existsSync(jsonPath)) {
        return JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as MainDictionary
      }
    }
    if (!cachedRequire) {
      const mod = getBuiltinModule('node:module') as typeof import('node:module') | undefined
      if (mod) cachedRequire = mod.createRequire(import.meta.url)
    }
    if (cachedRequire) {
      const loaded = cachedRequire(`./i18n-locales/${locale}.js`) as Record<string, unknown>
      const dict = Object.values(loaded).find(
        (value): value is MainDictionary => Boolean(value && typeof value === 'object' && !Array.isArray(value))
      )
      if (dict) return dict
    }
  } catch (error) {
    console.warn(`[i18n] Failed to lazy-load main locale "${locale}", falling back to "${DEFAULT_LOCALE}":`, error)
  }
  return en
}

function getMainLocaleDict(locale: Locale): MainDictionary {
  const cached = loadedMainLocales.get(locale)
  if (cached) return cached
  if (!SUPPORTED_LOCALE_SET.has(locale)) return en
  const dict = loadMainLocaleFromDisk(locale)
  loadedMainLocales.set(locale, dict)
  return dict
}

// Enumerable lazy dictionary map preserving exact MAIN_MESSAGES[locale] API while
// loading only the requested locale(s) instead of all 25 non-English files at boot.
export const MAIN_MESSAGES = {} as Record<Locale, MainDictionary>
for (const code of SUPPORTED_LOCALE_CODES) {
  Object.defineProperty(MAIN_MESSAGES, code, {
    enumerable: true,
    configurable: false,
    get: () => getMainLocaleDict(code)
  })
}

// UI expansion must not change the instructions or context sent to models.
// Keep the exact pre-expansion behavior (including the old English default).
type PromptKey = Extract<MainTranslationKey, `adapter.prompt.${string}`>
  | 'engine.handoffHeader' | 'engine.roleUser' | 'engine.roleAssistant'
  | 'engine.globalInstructionsHeader' | 'engine.projectInstructionsHeader' | 'engine.attachmentOnlyPrompt'

export function promptText(key: PromptKey, params?: TemplateParams): string {
  return tMain(key, params, ORIGINAL_MAIN_LOCALES.has(activeMainLocale) ? activeMainLocale : 'en')
}

let activeMainLocale: Locale = DEFAULT_LOCALE
const localeListeners = new Set<(locale: Locale) => void>()

export function subscribeMainLocale(listener: (locale: Locale) => void): () => void {
  localeListeners.add(listener)
  return () => { localeListeners.delete(listener) }
}

export function getMainLocale(): Locale {
  return activeMainLocale
}

export function setMainLocale(locale?: string | null): Locale {
  const next = normalizeLocale(locale)
  if (next === activeMainLocale) return activeMainLocale
  activeMainLocale = next
  for (const listener of localeListeners) {
    try { listener(next) } catch { console.warn('[i18n] Main locale listener failed') }
  }
  return activeMainLocale
}

export function getMainIntlLocale(locale: Locale = activeMainLocale): string {
  return getLocaleOption(locale).intlLocale
}

// Shared and edition-specific message keys outside the legacy MainTranslationKey set.
export const t: Translate = (key, params, fallback) => translateMainShared(activeMainLocale, key, params, fallback)

export function tMain(
  key: MainTranslationKey,
  params?: TemplateParams,
  locale: Locale = activeMainLocale
): string {
  const dict = getMainLocaleDict(locale)
  return formatTemplate(dict[key] ?? en[key], params)
}

export function isDefaultNewChatTitle(title: string): boolean {
  return DEFAULT_NEW_CHAT_TITLES.has(title.trim())
}
