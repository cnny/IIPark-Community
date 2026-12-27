import type { SkillLibraryItem } from '../../shared/skill-library.js'
import { t } from '../state/i18n.js'
import { ipcError } from '../state/useLocalizedError.js'
import type { Translate } from '../../shared/i18n.js'

// Only the built-in has an app-owned name and description. Imported metadata,
// filesystem paths and the identifier used for grouping stay untouched.
export function skillDisplay(item: SkillLibraryItem) {
  return item.scope === 'builtin' && item.id === 'orchestration'
    ? { name: t('people.orchestrate'), description: t('people.orchestrateHelp') }
    : item
}

export function providerSource(provider: string) {
  return provider.replace(/ · (本机|园区账号)$/, (_, scope) => ' · ' +
    (scope === '本机' ? t('people.device') : t('app.campus') + ' · ' + t('common.accounts')))
}

// These legacy skill IPC errors do not have identifiers. Match whole messages
// only at this boundary. Unknown and already tagged IPC errors pass through.
const errors = new Map<string, string[]>([
  ['工作空间不可用。', ['main.space']],
  ['员工标识无效。', ['main.employee']],
  ['找不到在职员工。', ['main.employeeMissing']],
  ['只能移除图书馆中的本地副本。', ['common.remove', 'app.library', 'people.localCopy']],
  ['请选择单独的技能文件夹。', ['people.otherFolder']],
  ['请选择另一个来源文件夹。', ['people.otherFolder']],
  ['请选择有 SKILL.md 的技能文件夹，文件头需要有效的 name 和 description。', ['people.chooseFolder', 'people.required', 'name / description']],
  ['该名称由园区的内置编排技能使用。', ['people.builtin', 'people.orchestrate', 'people.exists']],
  ['请使用相同名称的技能更新此副本。', ['people.sameName']],
  ['此处已有同名技能，请使用更新操作。', ['people.exists', 'people.update']],
  ['技能包包含链接或特殊文件，无法安全导入。', ['people.linksUnsafe']],
  ['技能文件已变化，请重新选择。', ['people.changed']],
  ['目标文件夹已存在，未覆盖。', ['people.folder', 'people.exists']],
  ['来源已更名。', ['people.sources', 'people.sameName']],
  ['技能已在预览后发生变化，请刷新后重新检查。', ['people.changed']],
  ['请先选择此空间中的项目技能。', ['people.project', 'campus.skills', 'people.required']],
  ['请先选择此空间中的本地项目。', ['people.project', 'people.folder', 'people.required']],
  ['无法打开技能文件夹。', ['campus.skills', 'main.folder']],
  ['待更新的技能已不存在。', ['people.update', 'main.skillMissing']],
  ['未找到可以操作的本地技能。', ['main.skillMissing']],
  ['无法定位技能。', ['people.reveal', 'common.failed']],
  ['此技能不支持该操作。', ['campus.skills', 'common.unavailable']],
  ['无法安全读取技能文件。', ['people.readFailed', 'campus.skills']],
  ['未找到有效的 SKILL.md。', ['people.chooseFolder']],
  ['技能中存在链接或特殊文件，无法检查文件。', ['people.linksUnsafe']]
])

export function skillFailure(err: unknown) {
  const source = ipcError(err)
  return typeof source === 'function' ? source : (translate: Translate) => skillError(source, translate)
}

export function skillError(text: string, translate: Translate = t) {
  return errors.get(text)?.map(key => key === 'name / description' ? key : translate(key)).join(' · ') ?? text
}

export function installNotice(text: string) {
  if (text === '已移除失效的安装记录。') return t('people.installs') + ' · ' + t('common.removed')
  if (text === '已移出并保留归档。') return t('common.removed') + ' · ' + t('people.archived')
  const version = /^(已恢复版本 |已更新至版本 )(\d+)。$/.exec(text)
  return version ? t(version[1] === '已恢复版本 ' ? 'people.rollback' : 'people.updated') + ' · v' + version[2] : text
}
