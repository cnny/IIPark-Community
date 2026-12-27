export interface FileLinkTarget {
  path: string
  line?: number
  workspacePath?: string
}

export type FileLinkAction = 'preview' | 'external' | 'copy'
export type FileLinkHandler = (target: FileLinkTarget, action?: FileLinkAction) => void

// Only file references are eligible for local actions. Never treat a URL scheme as a path.
const FILE_PATH = /^(?:[a-z]:\/)?[\w\p{L} .@()/-]+\.(?:md|mdx|markdown|txt|ts|tsx|js|jsx|mjs|cjs|vue|json|yaml|yml|toml|py|go|rs|java|kt|swift|c|cpp|h|rb|php|css|scss|html?|sql|sh|zsh|csv|tsv|log|ini|conf|xml|svg|png|jpg|jpeg|webp|gif|bmp|mp3|wav|ogg|m4a|flac|aac|weba|opus|mp4|webm|mov|ogv|pdf|doc|docx|xls|xlsx)$/iu

export function isFileLinkPath(path: string): boolean {
  return !path.startsWith('//') && FILE_PATH.test(path)
}

export function parseFileLink(value: string): FileLinkTarget | undefined {
  const text = value.trim().replace(/^file:\/\/(?=\/)/i, '').replace(/\\/g, '/')
  const suffix = /(?:#L|:)(\d+)(?:-L?\d+|:\d+)?$/i.exec(text)
  const path = suffix ? text.slice(0, suffix.index) : text
  if (!isFileLinkPath(path)) return
  return { path, line: suffix ? Number(suffix[1]) : undefined }
}
