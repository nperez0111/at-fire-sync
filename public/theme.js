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
    const choice = document.querySelector(`#theme input[value="${root.dataset.theme}"]`)
    if (choice) choice.checked = true
  }

  restore()
  document.addEventListener('DOMContentLoaded', () => {
    restore()
    document.getElementById('theme')?.addEventListener('change', (event) => {
      root.dataset.theme = event.target.value
      try {
        localStorage.setItem(key, root.dataset.theme)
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
