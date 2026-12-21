import { onTestFinished } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h, Suspense, type Component } from 'vue'

export function mountBrowser(component: Component, props?: Record<string, unknown>) {
  const root = document.createElement('div')
  const app = createApp(component, props)
  document.body.append(root)
  onTestFinished(() => {
    app.unmount()
    root.remove()
  })
  app.mount(root)
  return root
}

export function asyncPage(component: Component) {
  return { render: () => h(Suspense, null, { default: () => h(component) }) }
}

export function visit(path: string, state: unknown = history.state) {
  const initial = { href: location.href, state: history.state }
  onTestFinished(() => history.replaceState(initial.state, '', initial.href))
  history.replaceState(state, '', path)
}

export function viewport(width: number, height: number) {
  const { innerWidth, innerHeight } = window
  onTestFinished(() => page.viewport(innerWidth, innerHeight))
  return page.viewport(width, height)
}
