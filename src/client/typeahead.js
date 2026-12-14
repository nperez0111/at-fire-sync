import '@substrate-system/actor-typeahead'

for (const picker of document.querySelectorAll('actor-typeahead')) {
  // Let the IME handle navigation and Enter during composition.
  picker.querySelector('input').addEventListener('keydown', (event) => {
    if (event.isComposing) event.stopPropagation()
  })

  // Focus stays on the input while the active option moves in the scrollable list.
  picker.addEventListener('keydown', (event) => {
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(event.key)) {
      picker.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    }
  })
}
