"""Disposable Firefox integration test; run only in the isolated test container."""
from contextlib import contextmanager
import subprocess as sp
import tempfile
import os
import time
from pathlib import Path
from marionette_driver.marionette import Marionette
from recovery import check_pending_reveal

origin="https://127.0.0.1:8443"

def poll(check, attempts, failure=None, interval=.1):
    for _ in range(attempts):
        if check():
            return
        time.sleep(interval)
    if failure is not None:
        raise failure

def script_waiter(m, attempts):
    def wait(expr):
        poll(lambda: m.execute_script("return "+expr), attempts, AssertionError(expr))
    return wait

def load_key_file(m, value, message):
    with tempfile.TemporaryDirectory() as folder:
        path=Path(folder)/"at-fire-sync-recovery-key.txt"
        path.write_bytes((value+"\r\n").encode())
        m.find_element("id","key-file").send_keys(str(path))
        poll(lambda: message in m.find_element("id","key-file-result").text,
             50, AssertionError("File selection did not give the expected feedback"))

def chrome(m, code):
    with m.using_context("chrome"):
        result = m.execute_async_script("""
          const done = arguments[arguments.length - 1];
          (async () => {
            const {PlacesUtils} = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
            const {FxAccountsConfig} = ChromeUtils.importESModule("resource://gre/modules/FxAccountsConfig.sys.mjs");
            const {Service} = ChromeUtils.importESModule("resource://services-sync/service.sys.mjs");
            """ + code + """
          })().then(v=>done({value:v}),e=>done({error:String(e)+e.stack}));
        """,script_timeout=60000)
        if "error" in result:
            raise RuntimeError(result["error"])
        return result.get("value")

def wait_for(m, expression, message, timeout=10):
    deadline=time.monotonic()+timeout
    while time.monotonic()<deadline:
        if m.execute_script("return !!("+expression+")"):return
        time.sleep(.05)
    raise AssertionError(message)

def ready(m, path=None):
    condition="document.documentElement?.dataset.desktopReady"
    if path:condition+=f" && location.pathname === '{path}'"
    wait_for(m, condition, f"Page did not become interactive: {path or 'current page'}")

def visit(m, url):
    m.navigate(url)
    ready(m)

def button(m, label):
    for element in m.find_elements('xpath',f"//button[normalize-space()='{label}']"):
        if element.is_displayed():
            element.click()
            return
    raise AssertionError(f'No visible button: {label}')

def different_key(key):
    return key[:14]+("A" if key[14]!="A" else "B")+key[15:]

def guide_step(m, index):
    wait_for(m, """(() => {
      const steps=Array.from(document.querySelectorAll('nav[aria-label="Setup steps"] a'))
      const visible=steps.filter(step=>document.getElementById(step.hash.slice(1))?.getClientRects().length)
      return steps.length===3 && visible.length===1 && visible[0]===steps[%d] &&
        visible[0].ariaCurrent==='step' && steps.filter(step=>step.ariaCurrent==='step').length===1
    })()""" % index, f'Expected only guide step {index+1} to be visible and current')

def check_setup(m):
    visit(m,origin+"/privacy")
    for theme in ("Dark","Light","System"):
        m.find_element("css selector",f'label[title="{theme}"]').click()
        scheme={'Dark':'dark','Light':'light','System':'light dark'}[theme]
        assert m.execute_script('return getComputedStyle(document.documentElement).colorScheme')==scheme,theme
        visit(m,origin+"/setup")
        assert m.find_element("css selector",f'input[aria-label="{theme}"]').is_selected()
        visit(m,origin+"/privacy")
    print("PASS: theme controls persist across server-rendered pages")
    visit(m,origin+'/setup')
    wait_for(m, """document.querySelector('button[aria-label^="Copy "]')""",
             "Direct /setup load did not mount the Copy controls")
    for device,path in [('Android','/setup/android'),('iPhone / iPad','/setup/ios'),('Desktop','/setup')]:
        m.find_element('link text',device).click()
        ready(m,path)
        guide_step(m,0)
        for index,title in enumerate(['Sign in from Firefox','Check your sync'],1):
            m.find_element('xpath',f"//a[starts-with(normalize-space(),'Next: {title}')]").click()
            guide_step(m,index)
            wait_for(m, f"document.querySelector('section:focus > h2')?.innerText.includes('{title}')", f"Missing focused {title} step on {path}")
    visit(m,origin+'/setup#profile-limit')
    wait_for(m,"document.body.innerText.includes('allow-danger-merge')",'Desktop merge instructions did not open')
    print("PASS: all three setup guides and the desktop profile warning link")

def check_bookmark_library(m):
    visit(m,origin+"/bookmarks?demo")
    wait_for(m,"document.body.innerText.includes('AT Protocol specifications')",'Demo library did not load')
    assert m.execute_script("""return document.body.innerText.includes('Save to Kipclip') &&
      !document.body.innerText.includes('javascript:') && !document.querySelector('a[href^="javascript:" i]')""")
    button(m,'AT Protocol')
    wait_for(m,"""document.body.innerText.includes('Lexicon Community') &&
      document.body.innerText.includes('AT Protocol specifications') &&
      !document.body.innerText.includes('MDN Web Docs')""",'Wrong folder opened')
    print("PASS: bookmarklet stays inert and nested folder opens directly")
    def click(selector):
        wait_for(m,f"document.querySelector('{selector}')",f'Control unavailable: {selector}')
        m.find_element('css selector',selector).click()
    button(m,'Zen Spaces')
    save_tab='[aria-label="Save to Firefox bookmarks… Google Fonts"]'
    click(save_tab)
    click('dialog[open] input[type=checkbox]')
    button(m,'Save')
    wait_for(m,"""document.querySelector('a[href="https://fonts.google.com/"]') &&
      !document.querySelector('[aria-busy=true]')""",'Tab did not become a bookmark')
    click('[aria-label="Actions for Google Fonts"]')
    button(m,'Send to Zen…')
    wait_for(m,"document.querySelector('dialog[open] select')?.textContent.includes('Personal')",'Destination unavailable')
    m.find_element('xpath',"//dialog//option[contains(.,'Personal')]").click()
    click('dialog[open] input[type=checkbox]')
    button(m,'Pin tab')
    wait_for(m,f"document.querySelector('{save_tab}') && document.body.innerText.includes('Personal')",'Tab missing from Personal')
    button(m,'All bookmarks')
    wait_for(m,"document.body.innerText.includes('AT Protocol specifications')",'All bookmarks did not reopen')
    assert m.execute_script("""return !document.querySelector('a[href="https://fonts.google.com/"]')""")
    print("PASS: Zen live tab moved to bookmarks and back into another space")

def encrypted_collections(m, bookmark=""):
    return m.execute_async_script("""
      const done=arguments[arguments.length-1];
      fetch('/test-encryption?bookmark='+arguments[0]).then(r=>r.json()).then(done);
    """,script_args=[bookmark],script_timeout=5000)

@contextmanager
def pending_receipt(m,operation,submit):
    def gate(action):
        return m.execute_async_script("""
          const done=arguments[arguments.length-1]
          fetch('/test-receipt/'+arguments[0],{method:'POST'}).then(r=>r.text()).then(done)
        """,script_args=[action],script_timeout=5000)
    assert gate(operation)=='armed'
    try:
        submit()
        poll(lambda: gate('status')=='waiting', 100,
             AssertionError(f'{operation} was not submitted'), interval=.05)
        yield
    finally:
        gate('release')

def check_bookmark_sync(m):
    wait=script_waiter(m, 100)

    def click(selector):
        m.find_element("css selector",selector).click()

    def command(text):
        m.find_element("xpath",f"//*[@id='library-menu' or self::dialog]//button[normalize-space()='{text}']").click()

    def confirmed():
        wait("""!document.querySelector('#refresh').disabled &&
            document.querySelector('#notice').textContent === 'Saved to Sync.'""")

    def save(text="Save"):
        command(text)
        confirmed()

    def manager_row(title, pending=False):
        assert m.execute_script("""
          const [title,pending]=arguments
          const links=document.querySelectorAll('#rows a')
          const link=links[0]
          return document.querySelector('#trail h2')?.textContent === 'Manager folder' &&
            links.length === 1 && link.getClientRects().length > 0 &&
            link.href === 'https://example.org/at-fire-sync-manager' &&
            link.textContent === title && !!link.closest('[aria-busy=true]') === pending
        """,script_args=[title,pending]), (title,pending)

    def delayed_save(title):
        with pending_receipt(m,'bookmarks',lambda:command('Save')):
            assert m.execute_script("""return !document.querySelector('dialog[open]') &&
              document.querySelector('#refresh').disabled &&
              document.querySelector('#notice').textContent !== 'Saved to Sync.'""")
            manager_row(title, pending=True)

    def sync():
        poll(lambda: chrome(m,"""
          if (Service.locked) return false;
          await Service.sync({why:"user"});
          return Service.status.sync === "success.sync";
        """), 60, AssertionError("Bookmark sync did not finish"), interval=.5)

    def lock_library(control):
        click('[popovertarget="workspace-profile"]')
        button(m,'Lock Sync data')
        wait(f"document.querySelector('{control}:enabled')")

    click('nav[aria-label="Workspace"] a[href="/bookmarks"]')
    ready(m,'/bookmarks')
    toolbar='#rows button[title="Open Bookmarks Toolbar"]'
    wait(f"""document.querySelector('{toolbar}') && document.querySelector('#refresh:enabled')""")
    lock_library('#passkey')
    click("#passkey")
    wait(f"""document.querySelector('{toolbar}') && document.querySelector('#refresh:enabled')""")
    folders=m.find_element('css selector','button[aria-label="Folder tree"]')
    assert folders.get_attribute('aria-expanded')=='false'
    folders.click()
    assert folders.get_attribute('aria-expanded')=='true'
    folder=m.find_element('css selector','dialog[open] .folder-tree button[title="Bookmarks Toolbar"]')
    assert folder.is_displayed()
    folder.click()
    wait("""!document.querySelector('dialog[open]') &&
        document.querySelector('#trail h2')?.textContent === 'Bookmarks Toolbar'""")
    assert folders.get_attribute('aria-expanded')=='false'
    click('nav[aria-label="Bookmark views"] button[aria-label="All bookmarks"]')
    wait("document.querySelector('#rows a[href=\"https://example.org/at-fire-sync-test\"]')")
    m.find_element("id","find").send_keys("at-fire-sync-test")
    assert m.execute_script("""return document.querySelectorAll('#rows a').length === 1 &&
      document.querySelector('#rows a').textContent === 'AT Firefox integration bookmark'""")
    click("#rows .more")
    command("Show in folder")
    assert m.execute_script("""return document.querySelector('#trail h2').textContent === 'Bookmarks Toolbar' &&
      document.querySelector('.revealed a').href === 'https://example.org/at-fire-sync-test'""")

    click("#new")
    command("Folder")
    m.find_element("css selector",'dialog input[type="text"]').send_keys("Manager folder")
    save()
    click("#rows .revealed .bookmark-body button")
    m.find_element("xpath","//*[@id='rows']//button[normalize-space()='Add bookmark']").click()
    m.find_element("css selector",'dialog input[type="text"]').send_keys("Created in manager")
    url=m.find_element("css selector",'dialog input[type="url"]')
    url.send_keys("javascript:void(0)")
    command("Save")
    assert m.execute_script("""return document.activeElement.matches('dialog input[type=url][aria-invalid=true]') &&
      document.querySelector('dialog input[type=text]').value === 'Created in manager'""")
    url.clear()
    url.send_keys("https://example.org/at-fire-sync-manager")
    delayed_save("Created in manager")
    confirmed()
    manager_row("Created in manager")
    assert encrypted_collections(m)
    sync()
    assert chrome(m,"""
      const b=await PlacesUtils.bookmarks.fetch({url:"https://example.org/at-fire-sync-manager"});
      if (b?.title !== "Created in manager") return false;
      const folder=await PlacesUtils.bookmarks.fetch(b.parentGuid);
      return folder.title === "Manager folder" && folder.parentGuid === PlacesUtils.bookmarks.toolbarGuid;
    """),"Firefox did not receive the manager bookmark in its new toolbar folder"
    print("PASS: real Firefox received encrypted folder and bookmark from the manager")

    # Keep an edit open while Firefox publishes a competing change to the same GUID.
    click("#rows .more")
    command("Edit")
    title=m.find_element("css selector",'dialog input[type="text"]')
    title.clear()
    title.send_keys("Unsent draft")
    chrome(m,"""
      const b=await PlacesUtils.bookmarks.fetch({url:"https://example.org/at-fire-sync-manager"});
      await PlacesUtils.bookmarks.update({guid:b.guid,title:"Renamed in Firefox"});
    """)
    sync()
    assert encrypted_collections(m)
    delayed_save("Unsent draft")
    wait("""document.querySelector('dialog[open] input[type=text]')?.value === 'Unsent draft' &&
      document.querySelector('dialog').textContent.includes('Renamed in Firefox')""")
    command("Cancel")
    manager_row("Renamed in Firefox")
    click("#refresh")
    wait("!document.querySelector('#refresh').disabled")
    manager_row("Renamed in Firefox")
    print("PASS: stale manager edit retained its draft without overwriting Firefox's rename")
    click("#rows .more")
    command("Delete…")
    command("Cancel")
    click("#rows .more")
    command("Delete…")
    save("Delete")
    click('#trail button[aria-label="Folder actions"]')
    command("Delete…")
    save("Delete")
    assert m.execute_script("""return document.querySelector('#trail h2').textContent === 'Bookmarks Toolbar' &&
      !document.querySelector('#shelves').textContent.includes('Manager folder')""")
    folders.click()
    tree='dialog[open] .folder-tree'
    assert m.find_element('css selector',tree+' button[title="Bookmarks Toolbar"][aria-current="page"]').is_displayed()
    expand=tree+' button[aria-label="Expand Bookmarks Toolbar"]'
    if m.find_elements('css selector',expand):
        click(expand)
    assert 'Manager folder' not in m.find_element('css selector',tree).text
    click('dialog[open] button[aria-label="Close"]')
    sync()
    assert chrome(m,"""return !(await PlacesUtils.bookmarks.fetch({
      url:"https://example.org/at-fire-sync-manager"}));""")
    lock_library('#entry #backup')
    assert m.execute_script("""return !document.querySelector('#backup').value &&
      !document.querySelector('#find, #rows, .folder-tree, #library') &&
      !document.body.textContent.includes('AT Firefox integration bookmark')""")
    print("PASS: manager refreshed Firefox rename, synced confirmed deletion and cleared on lock")

def check_device_access(m, *, linked):
    href='/setup#add' if linked else '/setup'
    add=m.find_element('css selector',f'#overview header a.add[href="{href}"]')
    assert add.is_displayed() and add.text=='Add a device', href
    storage=m.find_element('css selector','#overview .storage h2')
    devices=m.find_element('css selector','#overview #devices h2')
    assert storage.is_displayed() and storage.text=='Data in your Space'
    usage=m.find_element('css selector','#overview .storage a[href="/settings/account#data"]')
    assert usage.is_displayed() and usage.text=='View storage by data type'
    assert devices.is_displayed() and devices.text.startswith('Synced devices on this server')

def check_handle_picker(m):
    def unlinked_devices():
        ready(m,'/settings/clients')
        check_device_access(m,linked=False)

    check_setup(m)
    visit(m,origin+"/pair#channel_id=fixture&channel_key=example")
    ready(m,'/signin')
    assert m.execute_script("""return document.documentElement.dataset.cleanPairRoute === 'true'
      && new URLSearchParams(location.search).get('returnTo') === '/pair' && !location.hash""")
    print("PASS: signed-out pairing redirect discards the QR fragment before routing")
    visit(m,origin+"/settings/clients")
    ready(m,'/signin')
    field=m.find_element("css selector","[role=combobox][autocomplete=username]")
    assert m.execute_script("""
      const field = arguments[0]
      const key = '1700000000000-' + 'a'.repeat(86)
      field.value = key
      const blocked = field.validity.patternMismatch
      field.value = 'alice' + key + '.example'
      const embedded = field.validity.patternMismatch
      field.value = ''
      return blocked && embedded
    """, script_args=[field]), 'Handle form accepts a recovery key'
    field.send_keys("@alice")
    wait_for(m,"document.querySelector('[role=option]')?.innerText.trim()==='alice.example.org'",'No matching handle suggestion after retry')
    field.send_keys("\ue015")  # ArrowDown
    wait_for(m,"document.querySelector('[role=option][aria-selected=true]')",'ArrowDown did not select the suggestion')
    field.send_keys("\ue007")  # Enter accepts the suggestion without submitting.
    wait_for(m,"document.querySelector('[role=combobox][aria-expanded=false]')?.value==='alice.example.org'",'Enter did not accept the suggestion')
    field.clear()
    field.send_keys("unlisted.example.org\ue007")
    unlinked_devices()
    assert m.execute_async_script("""
      const done=arguments[arguments.length-1]
      fetch('/settings/clients').then(r=>r.text()).then(html=>{
        const doc=new DOMParser().parseFromString(html,'text/html')
        doc.querySelectorAll('script,style').forEach(el=>el.remove())
        done(doc.querySelector('#devices')?.textContent.includes('iPhone') === true)
      }).catch(()=>done(false))
    """,script_timeout=5000), 'Device missing from the server-rendered account page before hydration'
    print("PASS: handle selection and manual submission returned to devices through AT sign-in")
    # Keep the entire 360×740 frame inside Firefox's viewport for native pointer clicks.
    m.set_window_rect(width=1366,height=1050)
    m.navigate(origin+"/narrow")
    m.switch_to_frame(m.find_element('css selector','iframe'))
    try:
        unlinked_devices()
        def click(label):
            m.find_element('css selector',f'[aria-label^="{label}"]').click()
        click('More options for ')
        click('Rename ')
        name=m.find_element('css selector','input[name=name]')
        name.clear()
        name.send_keys('My laptop')
        def draft_intact():
            assert name.is_displayed() and m.execute_script('return arguments[0].value',script_args=[name])=='My laptop'
        with pending_receipt(m,'rename',lambda:button(m,'Save name')):
            m.find_element('link text','Cancel').click()
            draft_intact()
            name.send_keys('\ue00c')  # Escape
            draft_intact()
            click('More options for ')
            draft_intact()
        wait_for(m,"document.body.innerText.includes('Sign in again')",'Expected expired session notice')
        assert m.execute_script("return arguments[0].value",script_args=[name])=='My laptop'
        button(m,'Save name')
        wait_for(m,"document.querySelector('[aria-label=\"More options for My laptop\"]')",'Device name was not saved')
        ready(m,'/settings/clients')
        print("PASS: device rename kept the edit after session expiry and saved on retry")
        trigger=m.find_element('css selector','[aria-label="More options for My laptop"]')
        disconnect=m.find_element('css selector','[aria-label="Disconnect My laptop"]')
        assert not disconnect.is_displayed() and trigger.rect['width']>=44
        trigger.click()
        disconnect.send_keys('\ue00c')  # Escape
        assert not disconnect.is_displayed() and m.execute_script("return document.activeElement.getAttribute('aria-label')==='More options for My laptop'")
        trigger.click()
        disconnect.click()
        m.find_element('xpath',"//form[.//button[normalize-space()='Disconnect']]//a[normalize-space()='Cancel']").click()
        assert not disconnect.is_displayed()
        trigger.click()
        assert 'Disconnect My laptop?' not in m.find_element('css selector','body').text
        disconnect.click()
        assert m.execute_script('return document.documentElement.scrollWidth <= innerWidth')
        button(m,'Disconnect')
        wait_for(m,"document.body.innerText.includes('My laptop disconnected')",
                 'Expected confirmation that My laptop disconnected')
        unlinked_devices()
        assert m.execute_script("""return !document.querySelector('#devices .af-client, [aria-label="More options for My laptop"]') &&
          !document.querySelector('#devices').textContent.includes('My laptop')"""), 'Disconnected device still listed'
        wait_for(m,"document.querySelector('#devices').innerText.includes('to set up Firefox')",
                 'Missing Firefox setup guidance after disconnect')
    finally:
        m.switch_to_frame()
    print("PASS: device menu, Escape, cancellation and confirmed disconnect at phone width")
    # Check the rendered document before hydration as well as a hard navigation.
    assert m.execute_async_script("""
      const done=arguments[arguments.length-1]
      fetch('/settings/recovery', {redirect: 'manual'}).then(async response => {
        if (response.status !== 200) return done(false)
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
        done(!!doc.querySelector('.unlinked a[href="/settings/account#data"]') &&
          !doc.querySelector('#verification, #backup, #add-passkey'))
      }).catch(() => done(false))
    """), 'Unlinked recovery redirected or rendered verification controls'
    visit(m,origin+"/settings/recovery")
    ready(m,'/settings/recovery')
    assert m.find_element('css selector','.unlinked a[href="/setup"]').is_displayed()
    assert not m.find_elements('css selector','#verification, #backup, #add-passkey')

def check_passkeys(m,original):
    visit(m,origin+"/settings/recovery")
    wait=script_waiter(m, 60)
    wait("document.querySelector('#add-passkey:not([hidden])')")
    m.find_element("css selector","#recovery-options summary").click()
    m.find_element("id","reveal-key").click()
    wait("document.querySelector('#revealed-key').textContent.length === 100")
    assert m.execute_script("return document.querySelector('#revealed-key').textContent === arguments[0]",script_args=[original])
    m.find_element("id","hide-key").click()
    wait("!document.querySelector('#revealed-key').textContent")
    check_pending_reveal(m, wait_for)
    for key,expected in [(different_key(original),'This key doesn’t match'),(original,'matches your Sync account')]:
        load_key_file(m,key,"loaded from the file")
        button(m,'Check key locally')
        wait(f"document.body.innerText.includes('{expected}')")
        assert m.execute_script("return !document.querySelector('#backup').value")
    print("PASS: local recovery file check rejected a wrong key, accepted the saved key and cleared both")
    for index,name in enumerate(["Primary","Spare"]):
        m.find_element("id","add-passkey").click()
        assert not m.find_element("id","passkey-key").is_displayed()
        m.find_element("id","passkey-name").send_keys(name)
        for label in ["Continue","Create passkey","Confirm passkey and save"]:
            wait(f"document.querySelector('#save-passkey:enabled')?.textContent === '{label}'")
            m.find_element("id","save-passkey").click()
        wait(f"document.querySelector('#test-passkey-{index}:enabled')")
    m.find_element("id","test-passkey-0").click()
    wait("document.querySelector('#passkey-result').textContent.includes('correct Sync key')")
    print("PASS: session recovery, two passkeys added in Settings without retyping the key")

def check_destructive_controls(m,target):
    # The offline provider reauthenticates the same DID. Stop before any erasure.
    def account_action(path):
        m.find_element('css selector','nav[aria-label="Workspace"] a[href="/settings/account"]').click()
        ready(m,'/settings/account')
        m.find_element('css selector',f'main a[href="{path}"]').click()
        ready(m,path)

    visit(m,target+'/settings')
    for erase in (False,True):
        account_action('/settings/delete')
        choice=m.find_element('css selector','input[name=space]')
        assert not choice.is_selected()
        if erase:choice.click()
        button(m,'Sign in again to continue')
        wait_for(m,"document.querySelector('.deletion h1')?.innerText === 'Confirm AT Fire Sync account deletion'",'Missing deletion confirmation')
        action='Delete account and erase Sync data' if erase else 'Delete account only'
        confirm=m.find_element('id','confirm')
        confirm.send_keys('delete')
        button(m,action)
        assert m.execute_script('return arguments[0].matches(":invalid")',script_args=[confirm])
        button(m,'Cancel')
        ready(m,'/settings')
    account_action('/reset')
    button(m,'Sign in again to reset Sync')
    wait_for(m,"document.body.innerText.includes('Permanently delete Firefox Sync data?')",'Missing reset confirmation')
    button(m,'Delete Sync data and disconnect all devices')
    assert m.execute_script("return document.activeElement.matches('input:invalid')")
    button(m,'Cancel')
    ready(m,'/settings')
    assert encrypted_collections(m) and post_recovery_bookmark(m)
    print("PASS: account deletion and reset required explicit confirmation; cancellation preserved Sync data")

def check_pairing(m, original):
    def render_qr(expression, failure):
        poll(lambda: m.execute_script(expression), 40, RuntimeError(failure), interval=.25)

    visit(m,origin+"/pair/supp?state=fixture#channel_id=fixture&channel_key=example")
    assert m.execute_script("return document.documentElement.dataset.cleanPairRoute === 'true'")
    m.find_element("id","qr-action").click()
    # The invalid channel reaches /pair/join. A lost fragment would
    # instead prompt for a new scan without contacting the server.
    wait_for(m, "document.querySelector('#qr-controls output').textContent.includes('Pairing expired')",
             "The phone did not receive the captured pairing channel")
    print("PASS: initial router URL excludes pairing credentials and the phone can claim them")
    visit(m,origin+"/pair")
    assert m.execute_script("return !localStorage.getItem('at-fire-sync:recovery').includes(arguments[0])",script_args=[original])
    render_qr("""const c=document.querySelector('#qr-image');
        return c.clientWidth>0 && c.width===320 && c.toDataURL().length>2000""",
        "Pairing QR did not render")
    timer = m.find_element("css selector","[role=timer]")
    initial = timer.text
    poll(lambda: timer.text != initial, 20,
         RuntimeError("Pairing countdown did not advance"), interval=.15)
    print("PASS: Firefox rendered the pairing QR and countdown without prompting")
    m.execute_script("localStorage.setItem('at-fire-sync:recovery','invalid')")
    visit(m,origin+"/pair")
    poll(lambda: m.execute_script("return !!document.querySelector('#manual-key')?.offsetWidth"), 50)
    m.find_element("css selector","#manual-key summary").click()
    m.find_element("id","qr-action").click()
    poll(lambda: m.execute_script("return document.querySelector('#qr-controls output').textContent.includes('saved recovery key')"),
         20, RuntimeError("Pairing did not show a recovery key error"))
    m.find_element("xpath","//button[normalize-space()='Unlock with passkey']").click()
    render_qr("return document.querySelector('#qr-image').clientWidth>0",
              "Pairing fallback did not render")
    assert m.execute_script("return localStorage.getItem('at-fire-sync:recovery') !== 'invalid'")

def run_profile(recovery=None, space=None, *, readback=False):
    target="https://127.0.0.2:8443" if space or readback else origin
    with tempfile.TemporaryDirectory() as profile:
        db="sql:"+profile
        sp.run(["certutil","-N","-d",db,"--empty-password"],check=True)
        sp.run(["certutil","-A","-d",db,"-n","test","-t","C,,","-i","/tmp/ca.pem"],check=True)
        Path(profile,"user.js").write_text("""
          user_pref("browser.shell.checkDefaultBrowser",false);
          user_pref("browser.startup.page",0);
          user_pref("services.sync.log.appender.dump","Error");
          user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification",true);
        """)
        ff=sp.Popen(["firefox-esr","--headless","--no-remote","--profile",profile,
                     "--marionette","--remote-allow-system-access"])
        try:
            m=Marionette(host="127.0.0.1",port=2828)
            m.start_session()
            print("Firefox",m.session_capabilities["browserVersion"])
            # Firefox's first-run bookmark import can replace records inserted too early.
            chrome(m,"""await new Promise(resolve => {
              const {PlacesBrowserStartup} = ChromeUtils.importESModule(
                "moz-src:///browser/components/places/PlacesBrowserStartup.sys.mjs");
              const topic = "places-browser-init-complete";
              const ready = () => {
                Services.obs.removeObserver(ready, topic);
                resolve();
              };
              Services.obs.addObserver(ready, topic);
              // Replay the notification if startup finished before Marionette connected.
              PlacesBrowserStartup.notifyIfInitializationComplete();
            });""")
            if not recovery:
                check_bookmark_library(m)
                check_handle_picker(m)
                chrome(m,"""await PlacesUtils.bookmarks.insert({
                  parentGuid:PlacesUtils.bookmarks.toolbarGuid,url:"https://example.org/at-fire-sync-test",
                  title:"AT Firefox integration bookmark"});
                  await PlacesUtils.history.insert({
                    url:"https://example.org/at-fire-sync-history",
                    visits:[{transition:PlacesUtils.history.TRANSITIONS.TYPED}]});
                  const login=Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(Ci.nsILoginInfo);
                  login.init("https://example.org","https://example.org",null,
                    "at-fire-sync-login","at-fire-sync-password","username","password");
                  await Services.logins.addLoginAsync(login);""")
            elif readback:
                assert not post_recovery_bookmark(m)
            else:
                chrome(m,"""await PlacesUtils.bookmarks.insert({
                  parentGuid:PlacesUtils.bookmarks.toolbarGuid,url:"https://example.org/local-only-before-sync",
                  title:"Existing local bookmark"});""")
                assert_local_bookmark(m, "before configuration")
            m.set_pref("identity.fxaccounts.autoconfig.uri",target)
            url=chrome(m,'return await FxAccountsConfig.promiseConnectAccountURI("sync","preferences");')
            visit(m,url)
            if recovery:
                ready(m,'/signin')
                m.find_element('id','handle').send_keys('unlisted.example.org\ue007')
            ready(m,'/connect')
            assert m.execute_script("return location.origin")==target
            if not recovery:
                def setup_key():
                    for _ in range(50):
                        value=m.execute_script("return document.querySelector('[autocomplete=new-password]')?.value || ''")
                        if len(value)==100:return value
                        time.sleep(.1)
                    raise AssertionError("No setup key")
                original=setup_key()
                assert m.execute_script("const draft=localStorage.getItem('at-fire-sync:draft');return !!draft && !draft.includes(arguments[0])",script_args=[original])
                visit(m,url)
                assert setup_key()==original
                assert not m.find_element("id","key-file").is_displayed()
                m.find_element("css selector","#key-form details > summary").click()
                load_key_file(m,original,"file matches")
                assert not m.find_element("id","key-saved").is_selected()
                print("PASS: encrypted setup draft survives reload and matches a saved key file")
                assert m.execute_script("return document.querySelector('#key-submit').disabled && !new FormData(document.querySelector('#key-form')).has('password')")
                m.execute_script("const f=document.querySelector('#recovery');f.value='wrong';f.dispatchEvent(new Event('input'))")
                assert m.execute_script("return document.querySelector('#recovery').value === arguments[0]",script_args=[original])
                m.find_element("id","key-saved").click()
                m.find_element("id","key-submit").click()
            elif space or readback:
                assert m.execute_script("return !document.querySelector('#key-saved') && !localStorage.getItem('at-fire-sync:recovery')")
                field=m.find_element("id","recovery")
                assert field.get_attribute("autocomplete") == "current-password"
                poll(field.is_displayed, 50)
                assert m.execute_script("return document.querySelector('#unlock-passkey').hidden && document.querySelector('#manual-key').open")
                assert not m.find_element("id","unlock-passkey").is_displayed()
                if readback:
                    field.send_keys(recovery)
                else:
                    before=space.read_bytes()
                    field.send_keys(different_key(recovery))
                    m.find_element("id","key-submit").click()
                    poll(lambda: m.execute_script("return document.querySelector('output').textContent.startsWith('Recovery key does not match')"),
                         100, RuntimeError("Expected wrong-key rejection on the new host"))
                    assert space.read_bytes()==before
                    print("PASS: new host rejected a well-formed wrong key without changing the Space")
                    field.clear()
                    load_key_file(m,recovery,"loaded from the file")
                m.find_element("id","key-submit").click()
            else:
                poll(lambda: m.execute_script("return !document.querySelector('#unlock-passkey').hidden"), 50)
                assert not m.find_element("id","recovery").is_displayed()
                m.find_element("id","unlock-passkey").click()
            for _ in range(100):
                message=m.execute_script("return document.querySelector('output').textContent")
                if message.startswith("Firefox accepted"):break
                time.sleep(.25)
            assert message.startswith("Firefox accepted"),message
            print(message)
            if recovery and not readback:
                assert_local_bookmark(m, "after sign-in")
            if not recovery:
                check_passkeys(m,original)
                check_pairing(m,original)
                m.navigate(origin+"/at-fire-sync-tab")
            # Login starts a background sync. Waiting for its lock shouldn't
            # consume the manual sync attempts on a busy test host.
            deadline=time.monotonic()+120
            attempts=0
            written=None
            retry_delay=0
            while time.monotonic()<deadline and attempts<5:
                if retry_delay:time.sleep(retry_delay)
                result=chrome(m,"""
                  if (Service.locked) return {locked:true};
                  const {getFxAccountsSingleton}=ChromeUtils.importESModule("resource://gre/modules/FxAccounts.sys.mjs");
                  if (!(await getFxAccountsSingleton().getSignedInUser())?.verified) return {verified:false};
                  await Service.sync({why:"user"});
                  const b=await PlacesUtils.bookmarks.fetch({url:"https://example.org/at-fire-sync-test"});
                  const history=await PlacesUtils.history.fetch("https://example.org/at-fire-sync-history",{includeVisits:true});
                  const logins=await Services.logins.getAllLogins();
                  const clients=await Service.engineManager.get("tabs").getAllClients();
                  return {bookmark:b?.title==="AT Firefox integration bookmark",
                          history:!!history?.visits.length,
                          loginSaved:logins.some(l=>l.origin==="https://example.org" &&
                            l.username==="at-fire-sync-login" && l.password==="at-fire-sync-password"),
                          remoteTab:clients.some(c=>c.tabs.some(t=>t.urlHistory[0]==="https://127.0.0.1:8443/at-fire-sync-tab")),
                          sync:Service.status?.sync,login:Service.status?.login};
                """)
                retry_delay=.2
                if result.get("locked"):continue
                if result.get("verified") is False:
                    continue
                # Only back off after Firefox actually attempted a sync.
                retry_delay=2
                attempts+=1
                if (result["bookmark"] and result["history"] and result["loginSaved"]
                    and result.get("sync")=="success.sync"):
                    if readback:
                        if not post_recovery_bookmark(m):continue
                        print("PASS: fourth clean profile synced the post-recovery bookmark alongside the original data")
                        check_destructive_controls(m,target)
                        return
                    if not recovery or written:
                        result["encrypted"]=encrypted_collections(m,written or "")
                        if written:
                            if not result["encrypted"]:continue
                            print("PASS: post-recovery bookmark published encrypted in the Space")
                            return
                    if space:
                        # The new installation has no device registrations from
                        # the old host. Read the record with Firefox's own Hawk
                        # client and collection key before UI device filtering.
                        assert chrome(m,"""
                          const {CryptoWrapper}=ChromeUtils.importESModule("resource://services-sync/record.sys.mjs");
                          const url=Service.storageURL+"tabs?full=1";
                          if(new URL(url).origin!=="https://127.0.0.2:8443")return false;
                          const response=await Service.resource(url).get();
                          if(!response.success)throw Error("Tabs read failed: "+response.status);
                          for(const row of response.obj){
                            const record=new CryptoWrapper("tabs",row.id);
                            record.deserialize(row);
                            const client=await record.decrypt(Service.collectionKeys.keyForCollection("tabs"));
                            if(client.tabs?.some(t=>t.urlHistory[0]==="https://127.0.0.1:8443/at-fire-sync-tab"))return true;
                          }
                          return false;
                        """),"Original encrypted tab missing on new host"
                        print("Decrypted original tab; listed in Synced Tabs:",result["remoteTab"])
                    elif not (result["remoteTab"] if recovery else result["encrypted"]):continue
                    if recovery:
                        assert_local_bookmark(m, "after sync")
                        print("PASS: existing local bookmark preserved alongside incoming data")
                        # The replacement installation has only this profile; the original has both.
                        count=1 if space else 2
                        wait_for(m,"""location.pathname === '/settings' &&
                            document.querySelector('#overview [role=status] h2')?.innerText === 'Firefox connected!' &&
                            document.body.innerText.includes('Your first sync has started.')""",
                            'Overview did not confirm the first sync',timeout=12)
                        bookmark='#overview [role=status] a[href="/setup#check"]'
                        if count==1:
                            assert not m.find_elements('css selector',bookmark)
                        else:
                            action=m.find_element('css selector',bookmark)
                            assert action.is_displayed() and action.text=='Try a test bookmark'
                        wait_for(m,"""document.querySelector('#overview a[href="/bookmarks"]')?.innerText.trim() === 'Bookmarks' &&
                            Array.from(document.querySelectorAll('#overview dt')).some(term =>
                              term.innerText === 'Data types' && Number(term.nextElementSibling.innerText) >= 4)""",
                            'Overview did not show the synced Space collections')
                        visit(m,target+"/settings/clients")
                        check_device_access(m,linked=True)
                        assert m.find_element('css selector','#devices h2 small').text==str(count)
                        print("PASS: first transfer opened Overview with correct actions for device count",count)
                    if space:
                        written=chrome(m,"""return (await PlacesUtils.bookmarks.insert({
                          parentGuid:PlacesUtils.bookmarks.toolbarGuid,
                          url:"https://example.org/at-fire-sync-after-recovery",
                          title:"Written after recovery"})).guid;""")
                        assert written
                        attempts=0
                        deadline=time.monotonic()+120
                        continue
                    if recovery:check_bookmark_sync(m)
                    return None if recovery else original
            phase="readback" if readback else "restore" if recovery and not written else "upload"
            raise RuntimeError(f"Sync {phase} failed after {attempts} manual syncs: {result}")
        finally:
            ff.terminate()
            ff.wait(timeout=15)

def post_recovery_bookmark(m):
    return chrome(m,"""return (await PlacesUtils.bookmarks.fetch({
      url:"https://example.org/at-fire-sync-after-recovery"}))?.title === "Written after recovery";""")

def assert_local_bookmark(m, phase):
    title=chrome(m,"""return (await PlacesUtils.bookmarks.fetch({
      url:"https://example.org/local-only-before-sync"}))?.title;""")
    assert title=="Existing local bookmark", (phase,title)

sp.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1",
        "-subj","/CN=Test CA","-addext","basicConstraints=critical,CA:TRUE",
        "-keyout","/tmp/ca.key","-out","/tmp/ca.pem"],check=True,stderr=sp.DEVNULL)
sp.run(["openssl","req","-new","-newkey","rsa:2048","-nodes","-subj","/CN=localhost",
        "-addext","subjectAltName=IP:127.0.0.1,IP:127.0.0.2","-keyout","/tmp/key.pem","-out","/tmp/test.csr"],
       check=True,stderr=sp.DEVNULL)
sp.run(["openssl","x509","-req","-in","/tmp/test.csr","-CA","/tmp/ca.pem","-CAkey","/tmp/ca.key",
        "-copy_extensions","copy","-days","1","-out","/tmp/cert.pem"],check=True)
with tempfile.TemporaryDirectory() as provider:
    space=Path(provider,"records.json")
    space.write_text("[]")
    for host in ["127.0.0.1","127.0.0.2"]:
        server=sp.Popen(["node","--import","tsx","test/e2e/desktop/server.ts",host,str(space)],
                        env={**os.environ,"NODE_ENV":"test","DB_ENCRYPTION_KEY":os.urandom(32).hex()},stdout=sp.PIPE,text=True)
        try:
            status,fingerprint=server.stdout.readline().split()
            assert status=="ready"
            if host=="127.0.0.1":
                old_signing_key=fingerprint
                key=run_profile()
                run_profile(key)
                print("PASS: encrypted bookmark, history, login and open tab transferred to a second independent Firefox profile")
            else:
                assert fingerprint!=old_signing_key,"OAuth signing key reused across installations"
                print("PASS: replacement server publishes a different OAuth signing key")
                run_profile(key,space)
                print("PASS: new installation restored bookmark, history, login and decrypted tab record with only AT identity, recovery key and Space")
                run_profile(key,readback=True)
        finally:
            server.terminate()
            server.wait()
        if host=="127.0.0.1":
            sp.run(["node","--import","tsx","test/e2e/desktop/offline.ts",str(space)],
                   input=key,text=True,check=True)
