import path from 'node:path'
import type { CustomScheme } from 'electron'

export const productName = 'IIPark Community'
export const profileDirectory = '.iipark-community'
export const profileVariable = 'IIPARK_COMMUNITY_DATA_DIR'

export function editionPrivilegedSchemes(): CustomScheme[] {
  return []
}

export function selectProfile(home: string, env: NodeJS.ProcessEnv,
  within: (file: string, root: string) => boolean, unsafe: string) {
  const configured = env[profileVariable]?.trim()
  const root = configured ? path.resolve(configured) : path.join(home, profileDirectory)
  const fullProfiles = [path.join(home, '.iipark'), path.join(home, '.prism-campus')]
  if (env.IIPARK_DATA_DIR?.trim()) fullProfiles.push(path.resolve(env.IIPARK_DATA_DIR.trim()))
  if (fullProfiles.some(dir => within(root, dir) || within(dir, root))) throw new Error(unsafe)
  return root
}
