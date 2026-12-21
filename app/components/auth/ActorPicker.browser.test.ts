import { beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { createApp } from 'vue'
import ActorPicker from './ActorPicker.vue'

const field = page.getByRole('combobox')
const list = page.getByRole('listbox')
const second = page.getByRole('option', { name: 'alicia.example' })
const submit = vi.fn((event: SubmitEvent) => event.preventDefault())

beforeEach(() => {
  const actors = [{ handle: 'alice.example' }, { handle: 'alicia.example' }]
  vi.stubGlobal('fetch', async () => Response.json({ actors }))
  const form = document.createElement('form')
  submit.mockClear()
  form.addEventListener('submit', submit)
  document.body.append(form)
  const app = createApp(ActorPicker)
  app.mount(form)
  return () => {
    app.unmount()
    form.remove()
    vi.unstubAllGlobals()
  }
})

test('clicking a suggestion keeps focus and fills the handle without submitting', async () => {
  await field.fill('ali')
  await second.click()
  await expect.element(field).toHaveValue('alicia.example')
  await expect.element(field).toHaveFocus()
  await expect.element(field).toHaveAttribute('aria-expanded', 'false')
  await expect.element(list).not.toBeInTheDocument()
  expect(submit).not.toHaveBeenCalled()
})

test('Escape keeps the typed handle and Enter selects a suggestion without submitting', async () => {
  await field.fill('al')
  await expect.element(list).toBeVisible()
  await userEvent.keyboard('{ArrowDown}{Escape}')
  await expect.element(field).toHaveValue('al')
  await expect.element(field).toHaveFocus()
  await expect.element(field).toHaveAttribute('aria-expanded', 'false')
  await expect.element(field).not.toHaveAttribute('aria-activedescendant')

  await field.fill('ali')
  await expect.element(list).toBeVisible()
  await userEvent.keyboard('{ArrowDown}{ArrowDown}')
  await expect.element(second).toHaveAttribute('aria-selected', 'true')
  await userEvent.keyboard('{Enter}')
  await expect.element(field).toHaveValue('alicia.example')
  await expect.element(field).toHaveFocus()
  await expect.element(field).toHaveAttribute('aria-expanded', 'false')
  expect(submit).not.toHaveBeenCalled()
  await userEvent.keyboard('{Enter}')
  expect(submit).toHaveBeenCalledOnce()
})
