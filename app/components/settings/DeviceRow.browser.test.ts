import { expect, onTestFinished, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mountBrowser } from '../../../test/support/mount-browser'
import DeviceRow from './DeviceRow.vue'

test.each([true, false])('device actions restore focus (pending: %s)', async (pending) => {
  const root = mountBrowser(DeviceRow, { device: { id: 'one', name: 'Laptop', pending } })
  const menu = root.querySelector('summary')!
  const first = root.querySelector<HTMLElement>('details details summary')!
  menu.click()
  await expect.element(first).toHaveFocus()
  if (pending) {
    expect(root.querySelector('[name="name"]')).toBeNull()
  } else {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 400 }))
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    first.click()
    const name = page.getByRole('textbox')
    await expect.element(name).toHaveFocus()
    await page.getByRole('button', { name: 'Save name' }).click()
    await expect.element(name).toHaveFocus()
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('visible characters')
    await userEvent.keyboard('{Escape}')
    await expect.element(menu).toHaveFocus()
    menu.click()
    await expect.element(first).toHaveFocus()
  }
  root.querySelector<HTMLElement>('.af-disconnect summary')!.click()
  const cancel = page.getByRole('link', { name: 'Cancel' })
  await expect.element(cancel).toHaveFocus()
  await cancel.click()
  await expect.element(menu).toHaveFocus()
})
