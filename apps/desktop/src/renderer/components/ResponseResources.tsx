import { BookOpen, ChevronRight, FileText, Globe, Plug } from 'lucide-react'
import type { LocalMessageBlock, ResponseResource } from '../../shared/types.js'
import { parseFileLink } from '../../shared/file-link.js'
import { AgentText, CodePanel, Reference } from './AgentText.js'
import { MediaPreview, mediaMime, ToolApp, Visualization } from './ResponsePreview.js'
import { useWorkspacePanel } from './workspaceContext.js'

type Origin = { sessionId?: string; tool?: Extract<LocalMessageBlock, { type: 'tool_call' }> }

function Resource({ item, sessionId, tool }: { item: ResponseResource } & Origin) {
  const panel = useWorkspacePanel()
  const { kind, title, uri, description, text } = item
  const [Icon, label] = kind === 'source' ? [Globe, '来源'] as const : kind === 'memory' ? [BookOpen, '记忆'] as const :
    kind === 'app' ? [Plug, '工具应用'] as const : [FileText, '资源'] as const
  const remote = !!uri && /^https:\/\//i.test(uri)
  const local = uri && parseFileLink(uri)?.path
  const mime = item.mimeType?.split(';')[0]?.toLowerCase() || (uri && mediaMime(uri))
  const openHtml = !text && local && sessionId && /\.html?$/i.test(local)
  const media = uri && mime && /^(image|audio|video)\//.test(mime) && mime !== 'image/svg+xml' && (remote || local)
  const embedded = kind === 'app' && mime === 'text/html' ? text : undefined
  const displayApp = tool && sessionId && (embedded || item.app?.callId === tool.id)
  const body = !displayApp && text && (mime === 'text/markdown' ? <AgentText text={text} sessionId={sessionId} />
    : <CodePanel code={text} language={mime === 'text/html' ? 'html' : undefined} label={mime || '资源内容'} />)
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
      {kind === 'app' && !displayApp && uri?.startsWith('ui://') && <code>{uri}</code>}
      {description && description !== title && <small>{description}</small>}
      {body}
    </div>
  </div>
}

export function ResponseResources({ resources, sessionId, tool }: { resources?: ResponseResource[] } & Origin) {
  if (!resources?.length) return null
  const rows = resources.map((item, i) => <Resource key={i + ':' + (item.uri || item.title)} item={item} tool={tool} sessionId={sessionId} />)
  return <div className="response-resources">
    {rows.slice(0, 3)}
    {rows.length > 3 && <details><summary><ChevronRight size={14} />其余 {rows.length - 3} 项引用</summary>{rows.slice(3)}</details>}
  </div>
}
