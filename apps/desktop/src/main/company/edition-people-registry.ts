import { PeopleRegistryBase } from './people-registry-base.js'
import type { EmployeeWorkPatch } from '../../shared/company.js'
import { applyEmployeeWorkPatch, workProfileError } from './tools-base.js'

export class PeopleRegistry extends PeopleRegistryBase {
  public updateEmployee(botId: string, patch: EmployeeWorkPatch) {
    return this.editEmployee(botId, draft => {
      const result = applyEmployeeWorkPatch(draft, patch, this.deps.validateConfig)
      if (!result.ok) throw workProfileError(result.error)
      return draft
    })
  }
}
