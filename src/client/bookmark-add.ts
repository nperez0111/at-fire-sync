import type { BookmarkWrites } from '../../packages/client/index.ts'

// Firefox can advance the account revision while the editor is open.
// Only an append can be replayed against the latest folder by ID, and
// only after a definite rejection. A lost receipt may mean it already exists.
export async function addBookmark(
  current: BookmarkWrites,
  open: () => Promise<BookmarkWrites>,
  input: { parentId: string; title: string; url?: string },
) {
  const append = (api: BookmarkWrites) =>
    input.url === undefined ? api.createFolder(input) : api.create({ ...input, url: input.url })
  const result = await append(current)
  return result.status === 'conflict' ? append(await open()) : result
}
