// Apply the saved scheme before first paint. The footer owns subsequent changes.
try {
  const saved = localStorage.getItem('theme')
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved
} catch {
  // Storage can be blocked.
}
