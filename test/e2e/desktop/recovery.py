"""Recovery checks for the offline Firefox fixture."""


def check_pending_reveal(m, wait_for):
    """Run with recovery options open and the session key still available."""
    # Hold a successful response so a failed unlock cannot masquerade as clearing.
    m.execute_script("""
        const fetch = window.fetch
        window.fetch = async (...args) => {
            const response = await fetch.apply(window, args)
            if (new URL(response.url).pathname === '/passkey/check' && response.ok) {
                window.fetch = fetch
                await new Promise(resolve => {
                    document.addEventListener('release-reveal', resolve, {once: true})
                    document.body.dataset.revealHeld = 'true'
                })
            }
            return response
        }
    """, sandbox=None)
    m.find_element("id", "reveal-key").click()
    wait_for(m, "document.body.dataset.revealHeld", "Recovery check did not succeed")

    account = m.current_window_handle
    other = m.open(type="tab", focus=True)["handle"]
    try:
        m.switch_to_window(account, focus=False)
        wait_for(m, "document.hidden", "Recovery tab never became hidden")
    finally:
        m.switch_to_window(other)
        m.close()
        m.switch_to_window(account)

    wait_for(m, "!document.hidden", "Recovery tab did not become visible again")
    m.execute_script("""
        delete document.body.dataset.revealHeld
        document.dispatchEvent(new Event('release-reveal'))
    """)
    wait_for(m, "document.querySelector('#reveal-key:enabled')", "Reveal did not finish")
    assert m.find_element("id", "reveal-key").is_displayed()
    assert m.execute_script("return !document.querySelector('#revealed-key').textContent")
    print("PASS: returning to the recovery tab did not reveal a pending key")
