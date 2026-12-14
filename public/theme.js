// Runs synchronously in the head so the first paint uses the saved scheme.
{
  const root = document.documentElement
  const key = 'theme'

  function restore() {
    try {
      const saved = localStorage.getItem(key)
      root.dataset.theme = saved === 'light' || saved === 'dark' ? saved : 'system'
    } catch {
      // Storage may be blocked. Keep any choice made on this page.
      root.dataset.theme ??= 'system'
    }
    const select = document.getElementById('theme')
    if (select) select.value = root.dataset.theme
  }

  restore()
  document.addEventListener('DOMContentLoaded', () => {
    const select = document.getElementById('theme')
    select.value = root.dataset.theme
    select.parentElement.hidden = false
    select.addEventListener('change', () => {
      root.dataset.theme = select.value
      try {
        localStorage.setItem(key, select.value)
      } catch {
        // The current page still reflects the selection.
      }
    })
  })
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) restore()
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) restore()
  })
}
