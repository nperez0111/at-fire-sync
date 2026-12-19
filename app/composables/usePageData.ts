import { createError, useAsyncData, useRequestEvent } from '#app'

// Page middleware dispatches the API once and handles redirects before rendering.
// Hydration reuses the SSR payload without consuming one-time state a second time.
export async function usePageData<T>(path: string): Promise<T> {
  const event = useRequestEvent()
  const { data, error } = await useAsyncData(`page:${path}`, async () => {
    const model = event?.context.pageData as
      | { path: string; status: number; data?: unknown }
      | undefined
    if (!import.meta.server || model?.path !== path) throw createError({ status: 500 })
    if (!model.data || typeof model.data !== 'object')
      throw createError({ status: model.status >= 400 ? model.status : 502 })
    return model.data
  })
  if (error.value || !data.value) throw createError({ status: error.value?.status || 502 })
  return data.value as T
}
