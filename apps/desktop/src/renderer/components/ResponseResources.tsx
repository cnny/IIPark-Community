import { useLanguage } from '../state/i18n.js'
import { noticeText } from '../state/useLocalizedError.js'
import { BookOpen, ChevronRight, FileText, Globe, Plug } from 'lucide-react'
import type { LocalMessageBlock, ResponseResource } from '../../shared/types.js'
import { parseFileLink } from '../../shared/file-link.js'
import { AgentText, CodePanel, Reference } from './AgentText.js'
import { MediaPreview, mediaMime, ToolApp, Visualization } from './ResponsePreview.js'
import { useWorkspacePanel } from './workspaceContext.js'

type Origin = { sessionId?: string; tool?: Extract<LocalMessageBlock, { type: 'tool_call' }> }

function Resource({ item, sessionId, tool }: { item: ResponseResource } & Origin) {
  const { t, locale } = useLanguage()
  const panel = useWorkspacePanel()
  const { kind, uri, description, text } = item
  const title = noticeText(locale, item.titleNotice) ?? item.title
  const [Icon, label] = kind === 'source' ? [Globe, t('people.sources')] as const : kind === 'memory' ? [BookOpen, t('people.memory')] as const :
    kind === 'app' ? [Plug, t('chat.toolApp')] as const : [FileText, t('chat.resource')] as const
  const remote = !!uri && /^https:\/\//i.test(uri)
  const local = uri && parseFileLink(uri)?.path
  const mime = item.mimeType?.split(';')[0]?.toLowerCase() || (uri && mediaMime(uri))
  const openHtml = !text && local && sessionId && /\.html?$/i.test(local)
  const media = uri && mime && /^(image|audio|video)\//.test(mime) && mime !== 'image/svg+xml' && (remote || local)
  const embedded = kind === 'app' && mime === 'text/html' ? text : undefined
  const displayApp = tool && sessionId && (embedded || item.app?.callId === tool.id)
  const body = !displayApp && text && (mime === 'text/markdown' ? <AgentText text={text} sessionId={sessionId} />
    : <CodePanel code={text} language={mime === 'text/html' ? 'html' : undefined} label={mime || t('chat.resourceBody')} />)
  return <div className="response-resource">
    <span><Icon size={14} />{label}</span>
    <div>
      {displayApp && tool && sessionId
        ? <ToolApp key={sessionId + tool.id} sessionId={sessionId} tool={tool} title={title} content={embedded} />
        : openHtml && !panel ? <Visualization sessionId={sessionId} path={local} title={title} />
        : media ? <>
          {panel && local && <Reference href={uri} sessionId={sessionId}>{title}</Reference>}
          <MediaPreview sessionId={sessionId} path={local || uri} remote={remote} mimeType={mime} label={title} />
        </>
        : <Reference href={uri} sessionId={sessionId}>{title}</Reference>}
      {kind === 'app' && !displayApp && uri?.startsWith('ui://') && <code dir="ltr">{uri}</code>}
      {description && description !== item.title && <small dir="auto">{description}</small>}
      {body}
    </div>
  </div>
}

export function ResponseResources({ resources, sessionId, tool }: { resources?: ResponseResource[] } & Origin) {
  const { t, intlLocale } = useLanguage()
  if (!resources?.length) return null
  const rows = resources.map((item, i) => <Resource key={i + ':' + (item.uri || item.title)} item={item} tool={tool} sessionId={sessionId} />)
  return <div className="response-resources">
    {rows.slice(0, 3)}
    {rows.length > 3 && <details><summary><ChevronRight size={14} />{t('chat.moreRefs')} · {(rows.length - 3).toLocaleString(intlLocale)}</summary>{rows.slice(3)}</details>}
  </div>
}
