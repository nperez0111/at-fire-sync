import { handler } from '../http/handler.ts'
import { render } from '../http/protocol.ts'
import { login } from '../ui/site.tsx'
import { connectAccount } from '../ui/setup.tsx'

export default handler(({ db, did }) => {
  if (!did) return render(login())
  return render(connectAccount(!!db.get('link:' + did) || !!db.get('existing:' + did)), '')
})
