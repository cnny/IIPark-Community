// Orca 1.4.321 · src/main/acp/turns/acp-file-mention-links.ts · MIT (ORCA-LICENSE)
// Orca acp/turns/acp-file-mention-links.ts. IIPark resolves selected references to
// absolute paths, so the host receives the selected path directly instead of parsing prose.
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'

const ACP_PROMPT_PER_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024

/** Directories and bounded files under a mounted root. Symlinks and .. cannot leave it. */
export async function fileInside(
  roots: readonly string[],
  path: string,
  kind: 'file' | 'folder'
): Promise<string | null> {
  const target = await realpath(path).catch(() => null)
  if (!target) return null
  for (const root of roots) {
    const realRoot = await realpath(root).catch(() => null)
    if (!realRoot) continue
    const inside = relative(realRoot, target)
    if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) continue
    return (await stat(target).then(
      info => kind === 'folder'
        ? info.isDirectory()
        : info.isFile() && info.size <= ACP_PROMPT_PER_ATTACHMENT_MAX_BYTES,
      () => false
    )) ? target : null
  }
  return null
}
