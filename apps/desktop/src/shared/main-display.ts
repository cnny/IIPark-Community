import { formatTemplate, SUPPORTED_LOCALE_CODES, type Locale } from '@iipark/protocol'
import { IIPARK_IPC } from './iipark-api.js'
import { mainMessages, type MainNotice } from './messages/main.js'

// Some services also run on behalf of tools. Leave their errors (including class,
// cause, message and identity) untouched until they cross the desktop UI boundary.
const notices = new WeakMap<Error, { key: MainNotice, value?: string | number }>()

export function uiError<E extends Error>(key: MainNotice, error: E, value?: string | number): E {
  notices.set(error, { key, value })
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
  return formatTemplate(mainMessages[`main.${key}`][locale], { value })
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
  if (!match || !Object.hasOwn(mainMessages, 'main.' + match[1])) return
  const source = locales.get(match[2])
  if (!source) return
  const key = match[1] as MainNotice
  const template = mainMessages[`main.${key}`][source]
  const body = text.slice(match[0].length)
  // Exactly one optional trailing slot. It may contain newlines or literal template delimiters.
  const prefix = template.endsWith('{{value}}') ? template.slice(0, -9) : undefined
  if (prefix === undefined) return body === template ? { key, body, value: undefined } : undefined
  if (body.startsWith(prefix)) return { key, body, value: body.slice(prefix.length) }
}

export function displayMainMessage(locale: Locale, text: string): string {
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

type MeetingNotice = Pick<import('./company.js').MeetingMessage, 'senderId' | 'senderRole' | 'text' | 'previousConclusion'>

// Read-only projection of the system entries written by company/meeting.ts.
// Names, reply text, setup errors and the previous meeting record are opaque.
export function displayMeetingNotice(locale: Locale, msg: MeetingNotice): string {
  const { text } = msg
  if (msg.senderId !== 'system' || msg.senderRole !== 'system') return text
  const label = (key: MainNotice, value?: string) => mainNoticeText(locale, key, value)
  if (msg.previousConclusion) {
    const heading = /^(?:上轮会议结论|Previous meeting summary)(?=\n)/.exec(text)
    return heading ? label('previousMeeting') + text.slice(heading[0].length) : text
  }
  const count = /^已生成会议结论（(\d+) 项待派发行动项）。$/.exec(text)
    ?? /^Meeting concluded \((\d+) action item\(s\)\)\.$/.exec(text)
  if (count) return label('meetingConclusion', count[1])
  const rounds = /^已自动讨论 (\d+) 轮并暂停，点击「继续讨论」或直接发言继续。$/.exec(text)
    ?? /^Auto-paused after (\d+) rounds\. Click Resume or post a message to continue\.$/.exec(text)
  if (rounds) return label('meetingPaused', rounds[1]) + '\n' + label('resumePost')

  // A name may itself contain punctuation. Leave ambiguous records alone.
  if (text.includes('；')) {
    const pair = /^邀请了 ([^；\n]+) 加入讨论；([^；\n]+) 已退出会议$/.exec(text)
      ?? /^Invited ([^；\n]+)；Removed ([^；\n]+)$/.exec(text)
    if (pair) return label('meetingInvited', pair[1]) + '\n' + label('meetingRemoved', pair[2])
  }
  const setup = /^(.+)未能发言，会议已暂停。([\s\S]+)完成后点击「继续讨论」。$/.exec(text)
    ?? /^(.+) could not respond\. Meeting paused\. ([\s\S]+) Then resume the discussion\.$/.exec(text)
  if (setup) return [label('speakerFailed', setup[1]), setup[2], label('resumeAfter')].join('\n')
  if (text.includes('；')) return text
  const paused = /^(.+) 暂时未能发言，已暂停等待继续或重试。$/.exec(text)
    ?? /^(.+) could not respond\. Paused until resumed\.$/.exec(text)
  if (paused) return label('speakerFailed', paused[1]) + '\n' + label('resumeAfter')
  const retired = /^(.+) 已离职，自动移出本场会议。$/.exec(text)
    ?? /^(.+) retired and was removed from this meeting\.$/.exec(text)
  if (retired) return label('meetingRetired', retired[1])
  const invited = /^邀请了 (.+) 加入讨论$/.exec(text) ?? /^Invited (.+)$/.exec(text)
  if (invited) return label('meetingInvited', invited[1])
  const removed = /^(.+) 已退出会议$/.exec(text) ?? /^Removed (.+)$/.exec(text)
  return removed ? label('meetingRemoved', removed[1]) : text
}

// These system records share their raw text with tool validation and history.
// Restrict matching to the two UUID forms generated by SecretaryService.
type SecretaryNotice = Pick<import('./company.js').SecretaryMessage,
  'id' | 'role' | 'text' | 'response' | 'attachments' | 'cardId' | 'questions'>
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
  return reason ? headline + '\n' + reason : headline
}
