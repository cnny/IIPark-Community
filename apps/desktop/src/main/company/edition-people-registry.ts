import { uiError } from '../ui-error.js'
import { PeopleRegistryBase } from './people-registry-base.js'
import type { EmployeeWorkPatch } from '../../shared/company.js'
import { applyEmployeeWorkPatch, workProfileError } from './tools-base.js'

export class PeopleRegistry extends PeopleRegistryBase {
  public updateEmployee(botId: string, patch: EmployeeWorkPatch) {
    return this.withBotLifecycleLock(botId, () =>
      this.editEmployee(botId, draft => {
        if (draft.retired) throw uiError('retired', new Error(this.msg('员工已离任。', 'Employee has retired.')))
        const result = applyEmployeeWorkPatch(draft, patch, this.deps.validateConfig)
        if (!result.ok) throw workProfileError(result.error)
        return draft
      })
    )
  }
}
