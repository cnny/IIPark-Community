import { useLanguage } from '../state/i18n.js'
import { actionError, sessionActionError, useLocalizedError } from '../state/useLocalizedError.js'
import { ItemFiles } from './WorkspacePanel.js'
import { ArrowDown, MessageSquareText } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { EscalationItem, RosterEntry } from '../../shared/company.js'
import type { LocalSession } from '../../shared/types.js'
import { PixelAvatar } from '../campus/pixels.js'
import { PersonSignal } from './PersonSignal.js'
import { useEmployeeSession } from '../state/employeeSession.js'
import { approvalSummary, approvalTitle, audienceTopic } from '../state/taskDetail.js'
import { shortTime } from '../state/logic.js'
import { hasWorkContent, SessionProgress, WorkMessage, WorkPrompt, type AnswerPrompt } from './WorkTrace.js'
import { AgentText, Reference } from './AgentText.js'
import { ChatComposer, type ChatDraft } from './ChatComposer.js'
import { deliveryReplyFor } from './DeliveryButton.js'
import '../styles/audience.css'

interface ThreadProps {
  entry: EscalationItem
  member?: RosterEntry
  submitting: boolean
  answered: boolean
  answer: AnswerPrompt
  onChat: () => void
  onFork: (session: LocalSession) => void
  warning: ReactNode
  draft: ChatDraft & { text?: string }
}

export function AudienceThread({
  entry, member, submitting, answered, answer, onChat, onFork, warning, draft
}: ThreadProps) {
  const name = member?.name ?? entry.botIds[0]
  const feed = useRef<HTMLDivElement>(null)
  // The same chat can contain later messages about a different delivery.
  // Open each report at its own heading, then follow replies once the owner joins in.
  const sticky = useRef(!entry.workItemId)
  const [unread, setUnread] = useState(false)
  const { t, locale } = useLanguage()
  const [operationError, setError] = useLocalizedError()
  const [text, setText] = useState(draft.text ?? '')
  const chatId = entry.chatSessionId ?? entry.sessionId
  const { native, reload, activity, sessionError, readError } = useEmployeeSession(chatId, entry.botIds[0])
  const error = operationError || readError
  const item = native?.workItems?.find(item => item.id === entry.workItemId)
  const anchor = native?.messages.findIndex(m => m.id === entry.anchorMessageId) ?? -1
  const replies = !native || entry.prompt ? [] : native.messages.filter((message, i) =>
    (anchor >= 0 ? i > anchor : message.createdAt > entry.updatedAt) && hasWorkContent(message))
  const responding = native?.status === 'running' && !native.backgroundTaskCount
  const bottom = () => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
    sticky.current = true
    setUnread(false)
  }
  useLayoutEffect(() => {
    if (!replies.length) return
    if (sticky.current) bottom()
    else if (feed.current && feed.current.scrollHeight > feed.current.clientHeight) setUnread(true)
  }, [native])

  return <>
    {item?.acceptedAt && item.delivery && item.delivery.at <= entry.updatedAt && entry.deliveryItemVersion !== undefined &&
      <div className="audience-receipt" role="status">{t('common.delivered') + ' · ' + t('common.done')}</div>}
    <div className="audience-feed">
      <div className="chat-feed" ref={feed} role="log" aria-label={t('common.report') + ' · ' + t('app.chat')} onScroll={e => {
        const el = e.currentTarget
        sticky.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56
        if (sticky.current) setUnread(false)
      }}>
        <article className="chat-bubble employee audience-report">
          <div className="audience-byline">
            <PixelAvatar avatar={member?.avatar} size={36} />
            <b>{name}</b>{member?.title && <small>{member.title}</small>}
            <time dateTime={entry.updatedAt}>{shortTime(entry.updatedAt)}</time>
          </div>
          {entry.workItemId && <div className="audience-headline"><AgentText text={approvalTitle(entry, locale)} /></div>}
          {entry.doneMeans && <div className="audience-quote">
            <small>{t('chat.standard')}</small><AgentText text={entry.doneMeans} />
          </div>}
          {entry.workItemId && <AgentText text={approvalSummary(entry, locale)} sessionId={chatId} />}
          {item?.links.map(url => <div key={url} className="agent-text"><Reference href={url}>{url}</Reference></div>)}
          {item && chatId && !entry.prompt && <ItemFiles sessionId={chatId} workItemId={item.id} version={item.version} />}
          {entry.prompt && (answered ? <AgentText text={audienceTopic(entry, locale)} sessionId={chatId} />
            : <WorkPrompt sessionId={entry.sessionId} key={entry.promptId} prompt={entry.prompt} answer={answer} busy={submitting}
              titled={!!entry.workItemId && entry.prompt.title === entry.title && entry.prompt.titleNotice === entry.titleNotice} />)}
        </article>
        {native && replies.map(m =>
          <WorkMessage key={m.id} message={m} sessionId={native.id} busy={submitting} employeeName={name} />)}
        {sessionError && !entry.prompt && <p className="work-warning">{sessionError}</p>}
        {native && <SessionProgress session={native} />}
        {responding && <div className="chat-typing" role="status">
          <PersonSignal activity={activity} />{name} {' · ' + t('people.replying') + '…'}
        </div>}
      </div>
      {unread && <button type="button" className="small accent audience-jump" onClick={bottom}>
        <ArrowDown size={14} />{entry.workItemId ? t('people.newMessages') : t('people.newMessages')}
      </button>}
    </div>
    <div className="audience-compose">
      {warning}
      {error && <div role="alert" className="inline-error">{error}</div>}
      {native && !entry.prompt ? <ChatComposer memory={draft} value={text} onChange={value => {
          draft.text = value
          setText(value)
        }}
        session={native} onFork={onFork} label={t('meetings.reply', { name })} placeholder={t('meetings.reply', { name }) + '…'}
        disabled={submitting || native.status === 'waiting_approval'}
        tools={<button type="button" onClick={onChat}><MessageSquareText size={15} />{t('chat.full')}</button>}
        commands={[{ name: 'chat', label: t('campus.chatWith', { name }), run: onChat }]}
        onSend={async (text, attachments, selection) => {
          if (entry.deliveryItemVersion !== undefined && item?.delivery && item.delivery.at > entry.updatedAt) {
            throw actionError(tr => tr('main.deliveryChanged'))
          }
          bottom()
          setError('')
          const result = await window.iipark.sessions.send({
            sessionId: native.id, text, attachments, ...selection, deliveryReply: deliveryReplyFor(item)
          })
          if (!result.ok) throw sessionActionError(tr => tr('people.sendError'), result)
          if (item?.status === 'needs_you' && item.noticeId === entry.id) {
            // Only progress notices are acknowledged by a reply.
            try {
              await window.iipark.sessions.readWorkItem(native.id, entry.id)
            } catch {
              setError(tr => tr('chat.readFailed'))
            }
          }
          reload.current()
          return true
        }} /> : <button type="button" className="ghost audience-chat" disabled={submitting} onClick={onChat}>
        <MessageSquareText size={15} />{t('campus.chatWith', { name })}
      </button>}
    </div>
  </>
}
