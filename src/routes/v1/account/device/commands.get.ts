import { handler } from '../../../../http/handler.ts'
import { pollCommands } from '../../../../firefox/commands.ts'

export default handler(pollCommands)
