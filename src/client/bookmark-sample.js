import { bookmarkWrites, newId } from '../../packages/client/writes.ts'
import { bookmark } from '../../packages/client/views.ts'
import { zenLibrary } from './zen-source.ts'

export function sampleZen() {
  const records = new Map()
  function add(id, kind, data) {
    records.set(id, { id, kind, data })
  }
  add('work', 'space', { name: 'Studio', icon: '🎨', children: ['inspo', 'mdn', 'fonts'] })
  add('home', 'space', { name: 'Personal', icon: '🌿', children: ['maps'] })
  add('inspo', 'folder', { name: 'Inspiration', workspaceUuid: 'work', children: ['design'] })
  function tab(tabId, title, url, workspaceUuid, extra = {}) {
    add(tabId, 'tab', { tabId, title, url, workspaceUuid, ...extra })
  }
  tab('mail', 'Proton Mail', 'https://mail.proton.me/', null, { essential: true, pinned: true })
  tab('design', 'A List Apart', 'https://alistapart.com/', 'work', {
    folderId: 'inspo',
    pinned: true,
  })
  tab('mdn', 'CSS Grid · MDN', 'https://developer.mozilla.org/en-US/docs/Web/CSS/grid', 'work', {
    pinned: true,
  })
  tab('fonts', 'Google Fonts', 'https://fonts.google.com/', 'work', { pinned: false })
  tab('maps', 'OpenStreetMap', 'https://openstreetmap.org/', 'home', { pinned: false })
  return async () => ({
    ...zenLibrary(new Map(records)),
    async save(changes) {
      for (const row of changes) records.set(row.id, row)
      return { status: 'committed', id: changes[0].id }
    },
  })
}

// Exercise the same Firefox tree operations on disposable, in-memory sample records.
export function sample() {
  const rows = new Map()
  function add(parentid, title, bmkUri, id = newId()) {
    const data = bmkUri ? { type: 'bookmark', bmkUri } : { type: 'folder', children: [] }
    rows.set(id, { id, parentid, title, dateAdded: Date.now() - rows.size * 86400000, ...data })
    rows.get(parentid)?.children.push(id)
    return id
  }
  const toolbar = add('places', 'Bookmarks Toolbar', null, 'toolbar')
  const menu = add('places', 'Bookmarks Menu', null, 'menu')
  const other = add('places', 'Other Bookmarks', null, 'unfiled')
  const mobile = add('places', 'Mobile Bookmarks', null, 'mobile')
  const dev = add(toolbar, 'Development')
  const at = add(dev, 'AT Protocol')
  const design = add(toolbar, 'Design')
  const reading = add(menu, 'Reading list')
  add(at, 'AT Protocol specifications', 'https://atproto.com/specs')
  add(at, 'Lexicon Community', 'https://lexicon.community/')
  add(
    toolbar,
    'Save to Kipclip',
    "javascript:(function(){window.open('https://kipclip.com/save?url='+encodeURIComponent(location.href),'kipclip','width=600,height=700')})()",
  )
  add(design, 'Fonts in Use', 'https://fontsinuse.com/')
  add(dev, 'MDN Web Docs', 'https://developer.mozilla.org/')
  add(reading, 'The Creative Independent', 'https://thecreativeindependent.com/')
  add(toolbar, 'Semble', 'https://semble.so/')
  add(mobile, 'OpenStreetMap', 'https://www.openstreetmap.org/')
  add(other, 'Internet Archive', 'https://archive.org/')
  const writes = bookmarkWrites(
    {
      async getMany(_, ids) {
        return new Map(ids.filter((id) => rows.has(id)).map((id) => [id, rows.get(id)]))
      },
      async commit({ records, targetId }) {
        for (const row of records) rows.set(row.id, row)
        return { status: 'committed', id: targetId }
      },
    },
    {
      decrypt: (_, row) => row,
      encrypt: (_, row) => row,
    },
  )
  return async () => ({
    ...writes,
    *scan() {
      for (const row of rows.values()) yield { id: row.id, value: bookmark(row) }
    },
  })
}
