import { uiError } from '../ui-error.js'
import { CompanyServiceBase } from './service-base.js'
import type { CompanyCommandResult, EditionCommand } from '../../shared/company.js'

export class CompanyService extends CompanyServiceBase {
  protected async editionCommand(input: EditionCommand & { spaceKey: string }): Promise<CompanyCommandResult> {
    switch (input.action) {
      case 'update_employee':
        await this.people.updateEmployee(input.botId, input)
        this.emitRosterUpdate()
        return { ok: true, botId: input.botId }
      default: throw uiError('companyAction', new Error('Unsupported company command.'))
    }
  }
}
