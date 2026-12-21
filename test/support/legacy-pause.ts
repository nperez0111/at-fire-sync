// Reproduce a committed row from a previous client without giving the
// current application a way to create new paused credentials.
export async function legacyPause(did: string) {
  const id = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(did))
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('at-fire-sync:library')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('accounts', 'readwrite')
      db.close()
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? Error('Missing saved credential'))
      const rows = tx.objectStore('accounts')
      const read = rows.get(id)
      read.onsuccess = () => {
        if (!read.result?.saved) return tx.abort()
        rows.delete(IDBKeyRange.bound([id], [id, []], false, true))
        rows.put({ revision: crypto.randomUUID(), saved: read.result.saved, paused: true }, id)
      }
    }
  })
}
