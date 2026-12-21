import { onBeforeUnmount, onMounted, ref } from 'vue'

// Keep server and hydration output in UTC until the page's first client tick.
export function useClock(interval: number) {
  const now = ref(0)
  let timer: number
  function tick() {
    now.value = Date.now()
  }
  onMounted(() => {
    tick()
    timer = window.setInterval(tick, interval)
  })
  onBeforeUnmount(() => window.clearInterval(timer))
  return now
}
