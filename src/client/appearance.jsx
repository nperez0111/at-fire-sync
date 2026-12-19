/** @jsxImportSource hono/jsx/dom */
import { render, useEffect, useState } from 'hono/jsx/dom'

const themes = [
  [
    'System',
    'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 18v3m-4 0h8',
  ],
  ['Dark', 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z'],
  [
    'Light',
    'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  ],
]

function ThemeSwitcher() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'system')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  useEffect(() => {
    function restore(event) {
      if (event.type === 'storage' && event.key && event.key !== 'theme') return
      try {
        const saved = localStorage.getItem('theme')
        setTheme(saved === 'light' || saved === 'dark' ? saved : 'system')
      } catch {
        // Keep this tab's choice if storage is blocked.
      }
    }
    window.addEventListener('pageshow', restore)
    window.addEventListener('storage', restore)
    return () => {
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('storage', restore)
    }
  }, [])

  function choose(event) {
    const value = event.currentTarget.value
    setTheme(value)
    try {
      localStorage.setItem('theme', value)
    } catch {
      // The current page still reflects the selection.
    }
  }
  return (
    <>
      {themes.map(([name, path]) => (
        <label key={name} title={name}>
          <input
            type="radio"
            name="theme"
            value={name.toLowerCase()}
            aria-label={name}
            autocomplete="off"
            checked={theme === name.toLowerCase()}
            onChange={choose}
          />
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d={path} />
          </svg>
        </label>
      ))}
    </>
  )
}

const root = document.getElementById('theme')
if (root) render(<ThemeSwitcher />, root)
