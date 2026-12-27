// Adapted from Orca 1.4.322 · src/shared/skills/discovery/skill-metadata.ts (MIT, ORCA-LICENSE).
// Parse only the metadata used by discovery. Missing fields are never inferred for agent grants.
type FrontmatterValue = string | string[]

// Captures the optional indentation indicator, which YAML allows before or after the chomping one.
const BLOCK_SCALAR_HEADER = /^[|>](?:([1-9])[+-]?|[+-]([1-9])?)?(?:\s+#.*)?$/
const NESTED_MAPPING_KEY = /^[A-Za-z0-9_-]+:(?:\s|$)/
const DOUBLE_QUOTED_SCALAR = /^"((?:[^"\\]|\\[\s\S])*)"(?:\s+#[\s\S]*)?$/
const SINGLE_QUOTED_SCALAR = /^'((?:[^']|'')*)'(?:\s+#[\s\S]*)?$/
// Match a quoted-scalar line up to its closing quote; a trailing `\` escapes the line break.
const DOUBLE_QUOTE_CLOSE = /^(?:[^"\\]|\\[\s\S])*"/
const SINGLE_QUOTE_CLOSE = /^(?:[^']|'')*'(?!')/

// YAML line folding over trimmed lines: a single break becomes a space, each blank line a newline.
const foldLines = (text: string): string =>
  text.replace(/\n(\n*)/g, (_, blankLines: string) => blankLines || ' ')

const unescapeMalformedDoubleQuoted = (inner: string): string =>
  foldLines(inner).replace(/\\(["\\])/g, '$1')

// YAML 1.2 double-quoted scalars. Unlike JSON strings, these can include
// escaped line breaks, \xNN, \UXXXXXXXX and YAML's single-letter escapes.
const escapes: Record<string, string> = {
  '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b',
  ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029', '\n': ''
}

function decodeDoubleQuoted(inner: string) {
  let invalid = false
  const decoded = inner.replace(/\\(x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8}|[\s\S])|\n(\n*)/g,
    (_, code: string, blanks: string) => {
      if (!code) return blanks || ' '
      if (code.length === 1 && Object.hasOwn(escapes, code)) return escapes[code]
      const point = Number.parseInt(code.slice(1), 16)
      if (point <= 0x10ffff) return String.fromCodePoint(point)
      invalid = true
      return ''
    })
  return invalid ? unescapeMalformedDoubleQuoted(inner) : decoded
}

const unescapeSingleQuoted = (inner: string): string => foldLines(inner).replace(/''/g, "'")

function stripQuotePair(value: string): string {
  const trimmed = value.trim()
  const doubleQuoted = DOUBLE_QUOTED_SCALAR.exec(trimmed)
  if (doubleQuoted) {
    return decodeDoubleQuoted(doubleQuoted[1])
  }
  const singleQuoted = SINGLE_QUOTED_SCALAR.exec(trimmed)
  if (singleQuoted) {
    return unescapeSingleQuoted(singleQuoted[1])
  }
  // Malformed quoting (e.g. 'Don't do this') keeps the lenient outer-quote strip.
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return unescapeMalformedDoubleQuoted(trimmed.slice(1, -1))
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return unescapeSingleQuoted(trimmed.slice(1, -1))
  }
  return foldLines(trimmed)
}

function parseYamlFrontmatter(raw: string): Record<string, FrontmatterValue> {
  const lines = raw.replace(/\r\n/g, '\n').replace(/\r$/, '').split('\n')
  const data: Record<string, FrontmatterValue> = Object.create(null)
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (!match) {
      index += 1
      continue
    }

    const key = match[1]
    let value = match[2].trim()
    if (value === '' || value.startsWith('#')) {
      const items: string[] = []
      index += 1
      // YAML allows blank and comment lines between a key and its next-line value.
      while (index < lines.length && /^\s*(?:#.*)?$/.test(lines[index])) {
        index += 1
      }
      while (index < lines.length) {
        // A sequence dash needs whitespace or end of line after it, so `--flag` stays a scalar.
        const itemMatch = /^\s*-(?:\s(.*))?$/.exec(lines[index])
        if (!itemMatch) {
          break
        }
        items.push(stripQuotePair(itemMatch[1] ?? ''))
        index += 1
      }
      if (items.length > 0) {
        data[key] = items
        continue
      }
      if (
        index >= lines.length ||
        !/^\s/.test(lines[index]) ||
        NESTED_MAPPING_KEY.test(lines[index].trim())
      ) {
        data[key] = ''
        continue
      }
      value = lines[index].trim()
    }

    const blockHeader = BLOCK_SCALAR_HEADER.exec(value)
    if (blockHeader) {
      const block: string[] = []
      // YAML takes the body indent from the indicator, else from the first non-blank line. The body
      // ends at a column-0 line or a less-indented comment; other less-indented lines are
      // invalid YAML and stay in the body so a mistyped indent never empties the description.
      let bodyIndent = Number(blockHeader[1] ?? blockHeader[2] ?? 0)
      index += 1
      while (index < lines.length) {
        const indent = lines[index].search(/\S/)
        if (indent !== -1) {
          bodyIndent ||= indent
          if (indent === 0 || (indent < bodyIndent && lines[index][indent] === '#')) {
            break
          }
        }
        block.push(lines[index])
        index += 1
      }
      data[key] = block.join(' ').replace(/\s+/g, ' ').trim()
      continue
    }

    const quote = value[0] === '"' || value[0] === "'" ? value[0] : null
    const quoteClose = quote === '"' ? DOUBLE_QUOTE_CLOSE : SINGLE_QUOTE_CLOSE
    let quoteOpen = quote !== null && !quoteClose.test(value.slice(1))
    const folded: string[] = []
    let segment: string | null = value
    // YAML folds a scalar's more-indented continuation lines and keeps inner blank lines; a plain
    // scalar ends at a ' #' comment, while an open quoted scalar takes '#'-leading lines too.
    // Breaks stay in so stripQuotePair can fold them and yaml can tell escaped ones apart.
    while (segment !== null) {
      const commentStart = quote === null ? segment.search(/\s#/) : -1
      folded.push(commentStart === -1 ? segment : segment.slice(0, commentStart))
      const blankStart = index + 1
      index = blankStart
      // A closed quoted scalar ends at a blank line; only plain and open quoted ones span it.
      while ((quote === null || quoteOpen) && index < lines.length && lines[index].trim() === '') {
        index += 1
      }
      const next = lines[index] ?? ''
      segment = null
      if (commentStart === -1 && (quoteOpen ? /^\s/ : /^\s+[^\s#]/).test(next)) {
        segment = '\n'.repeat(index - blankStart) + next.trim()
        quoteOpen &&= !quoteClose.test(next.trim())
      }
    }
    data[key] = stripQuotePair(folded.join('\n'))
  }
  return data
}

// Native catalogs also display older guides without declared fields. Skip
// code examples so their headings and instructions do not become metadata.
function summary(body: string) {
  let heading = ''
  let paragraph = ''
  let finished = false
  let fence = ''
  for (const line of body.split(/\r\n?|\n/)) {
    const marker = /^ {0,3}(```+|~~~+)(.*)$/.exec(line)
    if (marker || fence) {
      if (paragraph) finished = true
      if (marker) {
        if (!fence) fence = marker[1]
        else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = ''
      }
      continue
    }
    heading ||= /^#\s+(.+)$/.exec(line)?.[1].trim() ?? ''
    const text = line.trim()
    if (!finished) {
      if (!text || /^(#|```|~~~)/.test(text)) finished = !!paragraph
      else {
        paragraph = paragraph ? paragraph + ' ' + text : text
        finished = paragraph.length > 240
      }
    }
    if (heading && finished) break
  }
  return { heading, paragraph }
}

export function skillMetadata(markdown: string, nativeFolderName?: string) {
  const normalized = markdown.replace(/^\uFEFF/, '')
  const header = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(normalized)
  const fields = header ? parseYamlFrontmatter(header[1]) : {}
  const oneLine = (value: FrontmatterValue) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  const manualOnly = oneLine(fields['disable-model-invocation']).toLowerCase() === 'true'
  const name = oneLine(fields.name)
  const description = oneLine(fields.description)
  if (name && description && !/[\0-\x1f]/.test(name)) {
    return { name, description, ...(manualOnly && { manualOnly: true }) }
  }
  if (!nativeFolderName) return null
  const { heading, paragraph } = summary(normalized.slice(header?.[0].length ?? 0))
  return { name: name || heading || nativeFolderName, description: description || paragraph }
}
