import { formatTemplate, redactSecretsInText, SUPPORTED_LOCALE_CODES, type Locale } from '@iipark/protocol'
import { IIPARK_IPC } from './iipark-api.js'
import { formatComputerToolTitle, isCanonicalComputerToolName, type ComputerToolName } from './computer-tools.js'
import { legacyToolTitles, mainMessages, type MainNotice } from './messages/main.js'
import { editionMainNotices } from './edition-i18n.js'
import type { CompleteCatalog } from './i18n.js'

// Edition rows are references into existing catalogs. Do not register them
// a second time or import the translator while catalogs are initializing.
export function validateEditionMainNotices(rows: CompleteCatalog) {
  for (const [key, row] of Object.entries(rows)) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key) || Object.hasOwn(Object.prototype, key) ||
        Object.hasOwn(mainMessages, 'main.' + key)) throw new Error('Invalid or duplicate notice: ' + key)
    if (!row || Object.keys(row).length !== SUPPORTED_LOCALE_CODES.length) throw new Error('Incomplete notice: ' + key)
    for (const locale of SUPPORTED_LOCALE_CODES) {
      const text = row[locale]
      if (!Object.hasOwn(row, locale) || typeof text !== 'string' || !text.trim() ||
          /\{\{|\}\}/.test(text)) throw new Error('Invalid notice: ' + key + '/' + locale)
    }
  }
}
validateEditionMainNotices(editionMainNotices)

function noticeRow(key: string, value?: string | number) {
  if (typeof key !== 'string') return
  const shared = 'main.' + key
  if (Object.hasOwn(mainMessages, shared)) return mainMessages[shared as keyof typeof mainMessages]
  if (value === undefined && Object.hasOwn(editionMainNotices, key)) return (editionMainNotices as CompleteCatalog)[key]
}

// Some services also run on behalf of tools. Leave their errors (including class,
// cause, message and identity) untouched until they cross the desktop UI boundary.
type EditionKey = Extract<MainNotice, keyof typeof editionMainNotices>
type RegisteredNotice = Readonly<
  { key: Exclude<MainNotice, EditionKey>; value?: string | number } | { key: EditionKey; value?: never }
>
const notices = new WeakMap<Error, RegisteredNotice>()

function isEditionKey(key: MainNotice): key is EditionKey {
  return Object.hasOwn(editionMainNotices, key)
}

export function uiError<E extends Error, K extends MainNotice = MainNotice>(
  key: K, error: E, value?: K extends EditionKey ? never : string | number
): E
export function uiError<E extends Error>(key: MainNotice, error: E, value?: string | number): E {
  if (!noticeRow(key, value)) notices.delete(error)
  else if (isEditionKey(key)) notices.set(error, Object.freeze({ key }))
  else notices.set(error, Object.freeze({ key, value }))
  return error
}

export function getNotice(error: unknown) {
  return error instanceof Error ? notices.get(error) : undefined
}

const channels = new Set<string>(Object.values(IIPARK_IPC))
const locales = new Map(SUPPORTED_LOCALE_CODES.map(code => [code.replace('-', '_'), code]))

// Error.name survives Electron's conversion to a string. Never encode user data in the name.
export function mainErrorName(key: MainNotice, locale: Locale) {
  return 'IIPark_' + key + '_' + locale.replace('-', '_') + 'Error'
}

export function mainNoticeText(locale: Locale, key: MainNotice, value?: string | number): string {
  const row = noticeRow(key, value)
  return row ? formatTemplate(row[locale], { value }) : 'main.' + key
}

// Keep this original string in state. Do not try to identify a message by its translated wording.
export function captureMainMessage(input: unknown): string | undefined {
  const raw = input instanceof Error ? input.message : input
  if (typeof raw !== 'string') return
  const ipc = /^Error invoking remote method '([^']+)': /.exec(raw)
  if (ipc && !channels.has(ipc[1])) return
  const text = ipc ? raw.slice(ipc[0].length) : raw
  return parse(text) ? text : undefined
}

function parse(text: string) {
  const match = /^IIPark_([A-Za-z][A-Za-z0-9]*)_([a-z]{2,3}(?:_[A-Z]{2})?)Error: /.exec(text)
  if (!match) return
  const row = noticeRow(match[1])
  if (!row) return
  const source = locales.get(match[2])
  if (!source) return
  const key = match[1] as MainNotice
  const template = row[source]
  const body = text.slice(match[0].length)
  // One slot in a shared template. Match both literal ends, including
  // instructions after a provider name. Never parse the value itself.
  const slot = isEditionKey(key) ? -1 : template.indexOf('{{value}}')
  if (slot === -1) return body === template ? { key, body, value: undefined } : undefined
  const suffix = template.slice(slot + '{{value}}'.length)
  const end = body.length - suffix.length
  if (end >= slot && body.startsWith(template.slice(0, slot)) && body.endsWith(suffix)) {
    return { key, body, value: body.slice(slot, end) }
  }
}

export function displayMainMessage(locale: Locale, text: string): string {
  if (text.startsWith(promptPrefix)) {
    try {
      const notice: ToolTitleNotice = JSON.parse(text.slice(promptPrefix.length))
      if (promptNotice(notice) === text) return renderToolTitle(locale, notice.parts)
    } catch { /* Keep unknown metadata opaque. */ }
    return text
  }
  const original = text.startsWith('Error invoking remote method ') ? captureMainMessage(text) : text
  const data = original && parse(original)
  return data ? mainNoticeText(locale, data.key, data.value) : text
}

// A failed send may be rethrown before a meeting records its receipt. Only
// restore a typed notice from the separate field, never from an error string.
export function errorFromMainResult(message: string, mainNotice?: string): Error {
  const error = new Error(message)
  const data = typeof mainNotice === 'string' && parse(mainNotice)
  if (!data || data.body !== message) return error
  return uiError(data.key, error, data.value)
}

// Only the display adapters use this map. Never use translated labels as tool identifiers.
const browserActions: Readonly<Record<string, MainNotice>> = {
  list_tabs: 'tabs', tabs: 'tabs', open_url: 'open', open: 'open', navigate: 'go', goto: 'go',
  back: 'back', go_back: 'back', forward: 'forward', go_forward: 'forward', reload: 'reload',
  snapshot: 'snapshot', screenshot: 'screenshot', click: 'click', fill: 'fill', type: 'type',
  press: 'press', select: 'option', hover: 'hover', scroll: 'scroll', wait: 'waiting',
  eval: 'eval', evaluate: 'eval', get_text: 'readText', text: 'readText', console: 'console',
  console_logs: 'console', network: 'networkLogs', network_logs: 'networkLogs',
  close_tab: 'closeTab', activate_tab: 'switchTab', create_tab: 'newTab'
}

export function browserActionLabel(locale: Locale, action: string) {
  return Object.hasOwn(browserActions, action) ? mainNoticeText(locale, browserActions[action]) : action
}

// Only include the short detail already present in the public title, never tool arguments or outputs.
export type ToolTitlePart =
  | string
  | { template: keyof typeof legacyToolTitles; detail?: string; more?: number }
  | { label: MainNotice; value?: string | number }
  | { browser: string }
  | { computer: ComputerToolName | null; app?: string }

export type ToolTitleNotice = { source: Locale; parts: ToolTitlePart[]; limit?: 40 | 80 }

// Approval text may mix a built-in heading with a URL or visible permission
// targets. This representation is only consumed from dedicated display fields,
// never accepted as an IPC exception or interpreted as a decision.
const promptPrefix = 'IIPark_Prompt: '
export function promptNotice(notice: ToolTitleNotice): string | undefined {
  const { source, parts } = notice
  if (!SUPPORTED_LOCALE_CODES.includes(source) || !Array.isArray(parts) ||
      !parts.some(part => typeof part !== 'string') || !parts.every(part => visibleToolPart(part, source))) return
  const title = renderToolTitle(source, parts)
  if (redactSecretsInText(title) !== title) return
  return promptPrefix + JSON.stringify({ source, parts })
}

export function renderToolTitle(locale: Locale, parts: ToolTitlePart[]): string {
  return parts.map(part => {
    if (typeof part === 'string') return part
    if ('label' in part) return Object.hasOwn(mainMessages, 'main.' + part.label) ? mainNoticeText(locale, part.label, part.value) : ''
    if ('browser' in part) return browserActionLabel(locale, part.browser)
    if ('computer' in part) {
      if (part.computer !== null && !isCanonicalComputerToolName(part.computer)) return ''
      return formatComputerToolTitle(part.computer, part.app, key => mainNoticeText(locale, key))
    }
    if (!Object.hasOwn(legacyToolTitles, part.template)) return ''
    const detail = part.more ? formatTemplate(legacyToolTitles['adapter.tool.subagentCollab.moreTargets'][locale],
      { targets: part.detail, count: part.more }) : part.detail
    return formatTemplate(legacyToolTitles[part.template][locale], { detail })
  }).join('')
}

// A tool can carry arguments that its template never renders. Check each part
// independently so an unused field cannot ride along with a public heading.
function visibleToolPart(part: ToolTitlePart, source: ToolTitleNotice['source']): boolean {
  const visible = renderToolTitle(source, [part])
  if (!visible || redactSecretsInText(visible) !== visible) return false
  if (typeof part === 'string') return true
  const only = (...keys: string[]) => Object.keys(part).every(key => keys.includes(key))
  const shown = (value?: string | number) => value === undefined ||
    ((typeof value === 'string' || typeof value === 'number') && visible.includes(String(value)))
  if ('template' in part) {
    return only('template', 'detail', 'more') && typeof part.template === 'string' && shown(part.detail) &&
      (part.more === undefined || (Number.isSafeInteger(part.more) && part.more > 0 && shown(part.more)))
  }
  if ('label' in part) return only('label', 'value') && typeof part.label === 'string' && !!noticeRow(part.label) && shown(part.value)
  if ('browser' in part) return only('browser') && typeof part.browser === 'string'
  return only('computer', 'app') && shown(part.app)
}

// Ellipsized sources can be re-rendered only from catalog identifiers.
// A literal part could be an argument, even when it matches a translated word.
function fixedToolTitle(parts: ToolTitlePart[]): boolean {
  const [part, separator, action] = parts
  if (!part || typeof part === 'string' || Object.keys(part).length !== 1) return false
  // Only these two built-in compositions use a fixed separator. Arbitrary
  // extra keys after the cutoff could otherwise become visible in translation.
  if (parts.length !== 1) {
    if (parts.length !== 3 || separator !== ' · ' || !('label' in part) ||
        !action || typeof action === 'string' || Object.keys(action).length !== 1) return false
    if (part.label === 'browser' && 'browser' in action) return Object.hasOwn(browserActions, action.browser)
    return part.label === 'subagent' && 'template' in action &&
      (action.template === 'adapter.approval.deny' || action.template === 'adapter.approval.allowOnce')
  }
  if ('template' in part) return Object.hasOwn(legacyToolTitles, part.template) &&
    !legacyToolTitles[part.template].en.includes('{{')
  if ('label' in part) {
    const row = noticeRow(part.label)
    return !!row && !row.en.includes('{{')
  }
  return 'computer' in part && (part.computer === null || isCanonicalComputerToolName(part.computer))
}

function previewTitle(title: string, limit: 40 | 80) {
  const clean = title.replace(/\s+/g, ' ').trim()
  return clean.length > limit ? clean.slice(0, limit - 1) + '…' : clean
}

// Validate again on display: a cached or mismatched projection must never
// expand a hidden argument when the target language has a shorter prefix.
export function matchesToolPreview(title: string, notice: ToolTitleNotice): boolean {
  try {
    const { source, parts, limit } = notice
    if (!title || (limit !== 40 && limit !== 80) || !SUPPORTED_LOCALE_CODES.includes(source) ||
        Object.keys(notice).some(key => key !== 'source' && key !== 'parts' && key !== 'limit') ||
        !Array.isArray(parts) || !parts.some(part => typeof part !== 'string') ||
        !parts.every(part => visibleToolPart(part, source))) return false
    const original = renderToolTitle(source, parts)
    return redactSecretsInText(original) === original && previewTitle(original, limit) === title &&
      (original === title || fixedToolTitle(parts))
  } catch {
    return false
  }
}

export function displayToolTitle(locale: Locale, tool: { title: string; titleNotice?: ToolTitleNotice }) {
  const notice = tool.titleNotice
  if (!notice) return tool.title
  try {
    if (notice.limit !== undefined) {
      if (!matchesToolPreview(tool.title, notice)) return tool.title
      return previewTitle(renderToolTitle(locale, notice.parts), notice.limit) || tool.title
    }
    if (renderToolTitle(notice.source, notice.parts) !== tool.title) return tool.title
    return renderToolTitle(locale, notice.parts) || tool.title
  } catch {
    // Unknown or malformed metadata in older records must not hide the original title.
    return tool.title
  }
}

type MeetingNotice = Pick<import('./company.js').MeetingMessage, 'senderId' | 'senderRole' | 'text' | 'previousConclusion' | 'reasonNotice'>

// Never parse the original reason. The same diagnostic may come from a provider.
export function systemReason(notice?: string) {
  if (typeof notice !== 'string') return
  const parsed = parse(notice)
  if (!parsed) return
  const { key, value } = parsed
  if (key === 'utilityTimeout') {
    if (!value || !/^\d+ ms$/.test(value)) return
  } else if (key === 'accountRead' || key === 'signIn' || key === 'unknownEngine' || key === 'enableProvider') {
    if (!value || redactSecretsInText(value) !== value) return
  } else if (value !== undefined || (!Object.hasOwn(editionMainNotices, key) &&
      !['candidate', 'avatar', 'engineNeeded', 'utilityCancelled', 'utilityChanged', 'utilityTurn',
        'utilityTools', 'utilityFailed', 'utilityThread'].includes(key))) return
  return { key, ...(value !== undefined && { value }) }
}

// Read-only projection of the system entries written by company/meeting.ts.
// Names, reply text, setup errors and the previous meeting record are opaque.
export type MeetingNoticePart = string | { key: MainNotice; value?: string }

function meetingNoticeParts(msg: MeetingNotice): MeetingNoticePart[] | undefined {
  const { text } = msg
  if (msg.senderId !== 'system' || msg.senderRole !== 'system') return
  const label = (key: MainNotice, value?: string) => ({ key, ...(value !== undefined && { value }) })
  if (msg.previousConclusion) {
    const heading = /^(?:上轮会议结论|Previous meeting summary)(?=\n)/.exec(text)
    return heading ? [label('previousMeeting'), text.slice(heading[0].length)] : undefined
  }
  const count = /^已生成会议结论（(\d+) 项待派发行动项）。$/.exec(text)
    ?? /^Meeting concluded \((\d+) action item\(s\)\)\.$/.exec(text)
  if (count) return [label('meetingConclusion', count[1])]
  const rounds = /^已自动讨论 (\d+) 轮并暂停，点击「继续讨论」或直接发言继续。$/.exec(text)
    ?? /^Auto-paused after (\d+) rounds\. Click Resume or post a message to continue\.$/.exec(text)
  if (rounds) return [label('meetingPaused', rounds[1]), '\n', label('resumePost')]

  // A name may itself contain punctuation. Leave ambiguous records alone.
  if (text.includes('；')) {
    const pair = /^邀请了 ([^；\n]+) 加入讨论；([^；\n]+) 已退出会议$/.exec(text)
      ?? /^Invited ([^；\n]+)；Removed ([^；\n]+)$/.exec(text)
    if (pair) return [label('meetingInvited', pair[1]), '\n', label('meetingRemoved', pair[2])]
  }
  const setup = /^(.+)未能发言，会议已暂停。([\s\S]+)完成后点击「继续讨论」。$/.exec(text)
    ?? /^(.+) could not respond\. Meeting paused\. ([\s\S]+) Then resume the discussion\.$/.exec(text)
  if (setup) return [label('speakerFailed', setup[1]), '\n', systemReason(msg.reasonNotice) ?? setup[2], '\n', label('resumeAfter')]
  if (text.includes('；')) return
  const paused = /^(.+) 暂时未能发言，已暂停等待继续或重试。$/.exec(text)
    ?? /^(.+) could not respond\. Paused until resumed\.$/.exec(text)
  if (paused) {
    const reason = systemReason(msg.reasonNotice)
    return [label('speakerFailed', paused[1]), '\n', ...(reason ? [reason, '\n'] : []), label('resumeAfter')]
  }
  const retired = /^(.+) 已离职，自动移出本场会议。$/.exec(text)
    ?? /^(.+) retired and was removed from this meeting\.$/.exec(text)
  if (retired) return [label('meetingRetired', retired[1])]
  const invited = /^邀请了 (.+) 加入讨论$/.exec(text) ?? /^Invited (.+)$/.exec(text)
  if (invited) return [label('meetingInvited', invited[1])]
  const removed = /^(.+) 已退出会议$/.exec(text) ?? /^Removed (.+)$/.exec(text)
  return removed ? [label('meetingRemoved', removed[1])] : undefined
}

function renderMeetingParts(locale: Locale, parts: MeetingNoticePart[]) {
  return parts.map(part => typeof part === 'string' ? part : mainNoticeText(locale, part.key, part.value)).join('')
}

export function displayMeetingNotice(locale: Locale, msg: MeetingNotice): string {
  const parts = meetingNoticeParts(msg)
  return parts ? renderMeetingParts(locale, parts) : msg.text
}

function meetingExcerpt(text: string) {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > 120 ? clean.slice(0, 119) + '…' : clean
}

// Derive the recipe from the actual system entry before clipping, never from a title or preview.
// Limit embedded names and quoted content to what the original preview already disclosed.
export function meetingLastText(msg?: MeetingNotice) {
  const lastText = msg ? meetingExcerpt(msg.text) : ''
  if (!msg) return { lastText }
  const parts = meetingNoticeParts(msg)
  if (!parts) return { lastText }
  const clean = msg.text.replace(/\s+/g, ' ').trim()
  if (clean.length <= 120) return { lastText, lastNotice: parts }
  const lastNotice: MeetingNoticePart[] = []
  let cursor = 0
  for (const part of parts) {
    const value = typeof part === 'string' ? part : part.value
    if (!value?.trim()) {
      lastNotice.push(part)
      continue
    }
    const raw = value.replace(/\s+/g, ' ')
    const index = clean.indexOf(raw.trim(), cursor)
    if (index < 0 || index >= 119) return { lastText }
    const remaining = 119 - index
    const clipped = raw.trim().length > remaining
    const visible = clipped ? raw.trim().slice(0, remaining) + '…' : raw.trim()
    lastNotice.push(typeof part === 'string' ? ' ' + visible : { ...part, value: visible })
    if (clipped) break
    cursor = index + visible.length
  }
  return { lastText, lastNotice }
}

export function displayMeetingLastText(locale: Locale, summary: Pick<import('./company.js').MeetingSummary, 'lastText' | 'lastNotice'>) {
  return summary.lastNotice?.length ? meetingExcerpt(renderMeetingParts(locale, summary.lastNotice)) : summary.lastText
}

// These system records share their raw text with tool validation and history.
// Restrict matching to the two UUID forms generated by SecretaryService.
type SecretaryNotice = Pick<import('./company.js').SecretaryMessage,
  'id' | 'role' | 'text' | 'response' | 'attachments' | 'cardId' | 'questions' | 'reasonNotice'>
const secretaryLabels = new Map<string, MainNotice>()
function secretaryLabel(key: MainNotice, zh: string, en: string) {
  secretaryLabels.set(zh, key)
  secretaryLabels.set(en, key)
}
secretaryLabel('hiringEnded', '招聘已结束。', 'Recruitment ended.')
secretaryLabel('providerMissing', '所选代理当前不可用，请切换代理或模型后重试。',
  'Selected provider is unavailable. Switch provider/model and retry.')
secretaryLabel('ignoredTarget', '建议里的员工或项目无效，已忽略。', 'Suggested employee or project was invalid and ignored.')
secretaryLabel('ignoredMeeting', '会议建议包含敏感或无效信息，已忽略。',
  'Meeting proposal contained invalid or sensitive details and was ignored.')
secretaryLabel('ignoredMembers', '会议建议中未匹配到有效在职参会人，已忽略。',
  'Meeting proposal had no valid active participants and was ignored.')
secretaryLabel('hirePending', '当前对话已有待确认的招聘建议，请先处理。', 'A pending hire proposal already exists in this thread.')
secretaryLabel('ignoredHire', '招聘建议包含敏感或无效信息，已忽略。',
  'Hire proposal contained invalid or sensitive details and was ignored.')
secretaryLabel('ignoredTask', '招聘建议里的首单项目或内容无效，已忽略。',
  'Hire proposal first task or project was invalid and ignored.')

export function displaySecretaryNotice(locale: Locale, msg: SecretaryNotice): string {
  const { text } = msg
  if (msg.role !== 'system' || msg.response || msg.attachments || msg.cardId || msg.questions ||
      !/^smsg-[0-9a-f]{8}-[0-9a-f]{3}(?:[0-9a-f]-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})?$/.test(msg.id)) return text
  const label = (key: MainNotice, value?: string) => mainNoticeText(locale, key, value)
  // New turn failures may start with confirmed delivery receipts. Only translate
  // the final two lines when the saved reason matches the app's display marker.
  if (typeof msg.reasonNotice === 'string' && text.includes('\n')) {
    const reason = parse(msg.reasonNotice)
    const lines = text.split('\n')
    const detail = lines.pop()
    const headline = lines.pop()!
    const failed = /^(.+)暂时未能响应。$/.exec(headline) ?? /^(.+) could not finish replying\.$/.exec(headline)
    if (failed && reason && reason.body === detail) {
      return [...lines, label('secretaryReplyFailed', failed[1]), label(reason.key, reason.value)].join('\n')
    }
  }
  const key = secretaryLabels.get(text)
  if (key) return label(key)
  const limit = /^每场会议最多可邀请 (\d+) 人。$/.exec(text) ?? /^Meetings allow up to (\d+) participants\.$/.exec(text)
  if (limit) return label('participantLimit', limit[1])
  const unavailable = /^(.+)暂时未能响应。已有任务请先查看原员工会话。$/.exec(text)
    ?? /^(.+) is temporarily unavailable\. For existing work, check the original employee chat first\.$/.exec(text)
  if (unavailable) return label('secretaryAway', unavailable[1]) + '\n' + label('checkChat')
  const interview = /^(?:面试未完成。|Interview incomplete\. )/.exec(text)
  const relay = /^(.+?)未能处理这条消息。/.exec(text) ?? /^(.+?) could not handle the message\. /.exec(text)
  if (!interview && !relay) return text
  const reason = text.slice((interview ?? relay)![0].length)
  const headline = interview ? label('interviewFailed') : label('handleFailed', relay![1])
  const notice = interview && systemReason(msg.reasonNotice)
  if (notice) return headline + '\n' + label(notice.key, notice.value)
  return reason ? headline + '\n' + reason : headline
}
