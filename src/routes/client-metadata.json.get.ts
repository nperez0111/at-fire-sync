import { handler } from '../http/handler.ts'

export default handler(({ oauth }) => oauth.clientMetadata)
