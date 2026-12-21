import { summaryBudgetMs, workspaceSummary } from '../../../account/settings.ts'
import { handler } from '../../../http/handler.ts'

export default handler(workspaceSummary, { readBudgetMs: summaryBudgetMs })
