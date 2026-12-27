import type { CompanyService } from '../company/service.js'
import type { DialogueExtras } from './engine.js'

export async function employeeContext(company: CompanyService, botId: string, _query?: string, projectIds?: string[]):
    Promise<DialogueExtras> {
  return { notes: await company.soulText(botId, projectIds) }
}
