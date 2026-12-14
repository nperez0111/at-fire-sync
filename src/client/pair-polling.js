import { post } from './form.js'

export function pairingPolling(phone) {
  let active = true
  let countdown
  let delay
  let wake

  // Only one polling loop runs at a time, alongside the QR countdown.
  function pause(ms) {
    return new Promise((resolve) => {
      wake = resolve
      delay = setTimeout(resolve, ms)
    })
  }

  function stop() {
    active = false
    clearTimeout(countdown)
    clearTimeout(delay)
    wake?.()
  }

  function resetCountdown({ remaining, mobile }, setSeconds, expire) {
    clearTimeout(countdown)
    const deadline = Date.now() + remaining * 1000
    function tick() {
      const left = Math.ceil((deadline - Date.now()) / 1000)
      if (left <= 0) return expire()
      if (!mobile) setSeconds(left)
      countdown = setTimeout(tick, 1000)
    }
    tick()
  }

  async function poll(path, data, field, update) {
    for (let i = 0; active; i++) {
      if (phone && i >= 120) throw Error('Pairing timed out. Start over on your computer.')
      await pause(1000)
      if (!active) return
      const result = await post(path, data)
      if (!active) return
      if (update) await update(result)
      if (result[field]) return result
    }
  }

  async function waitForSync(receipt) {
    clearTimeout(countdown)
    const deadline = Date.now() + 180000
    while (active && Date.now() < deadline) {
      await pause(2000)
      if (!active) return
      try {
        const { synced } = await post('/pair/transfer', { receipt })
        if (synced && active) return true
      } catch {
        // A temporary connection failure shouldn't restart pairing.
      }
    }
    return false
  }

  return {
    get active() {
      return active
    },
    stop,
    resetCountdown,
    poll,
    waitForSync,
  }
}
