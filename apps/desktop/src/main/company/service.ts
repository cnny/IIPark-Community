import { CompanyService } from './edition-service.js'
import type { CompanyDeps } from './service-base.js'

export * from './service-base.js'
export { CompanyService }

export function createCompanyService(deps: CompanyDeps): CompanyService {
  return new CompanyService(deps)
}
