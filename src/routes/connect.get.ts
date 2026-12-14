import { handler } from '../http/handler.ts'
import { render } from '../http/protocol.ts'
import { login } from '../ui/site.tsx'
import { connectAccount } from '../ui/setup.tsx'

import { syncUsername } from '../account/settings.ts'

export default handler(async (context) => {
  const { db, did, browser } = context
  if (!did) return render(login())
  if (db.get('reset-pending:' + did))
    return new Response(null, { status: 303, headers: { location: '/reset' } })
  const linked = !!db.get('link:' + did) || !!db.get('existing:' + did)
  return render(
    connectAccount(
      await syncUsername(context, did),
      linked,
      !linked && !!db.get('reset-complete:' + browser),
    ),
  )
})
