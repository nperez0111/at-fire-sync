import { defineNuxtPlugin } from '#app'
import { capturePairing } from '../components/pair/fragment'

export default defineNuxtPlugin({
  name: 'pairing-fragment',
  // The router itself is a pre plugin. Strip the fragment before it creates
  // web history, resolves the initial route or schedules anchor scrolling.
  order: -100,
  setup() {
    capturePairing(window)
  },
})
