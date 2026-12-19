"""Disposable Firefox integration test; run only in the isolated test container."""
import subprocess as sp
import tempfile
import json
import os
import time
from pathlib import Path
from marionette_driver.marionette import Marionette

origin="https://127.0.0.1:8443"

def load_key_file(m, value, message):
    with tempfile.TemporaryDirectory() as folder:
        path=Path(folder)/"at-fire-sync-recovery-key.txt"
        path.write_bytes((value+"\r\n").encode())
        m.find_element("id","key-file").send_keys(str(path))
        for _ in range(50):
            if message in m.find_element("id","key-file-result").text:return
            time.sleep(.1)
        raise AssertionError("File selection did not give the expected feedback")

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

def check_setup(m):
    m.navigate(origin+"/privacy")
    for theme in ("dark","light","system"):
        m.find_element("css selector",f'#theme label[title="{theme.title()}"]').click()
        for _ in range(50):
            if m.execute_script("return document.documentElement.dataset.theme") == theme:break
            time.sleep(.05)
        else:raise AssertionError("Theme did not apply")
        m.navigate(origin+"/setup")
        assert m.execute_script("return document.querySelector('#theme input:checked').value") == theme
        m.navigate(origin+"/privacy")
    print("PASS: theme controls persist across server-rendered pages")
    for platform in ['android','ios','configure']:
        m.navigate(origin+'/setup#'+platform)
        assert m.execute_async_script("""
          const platform=arguments[0], done=arguments[arguments.length-1]
          const guide=document.querySelector(`[data-guide="${platform}"]`)
          const prefix=platform==='configure'?'':platform+'-'
          const steps=[platform,prefix+'signin',prefix+'check']
          function check(index){
            const panel=document.querySelector('[data-guide]:not([hidden]) .af-panel:not([hidden])')
            if(!panel || panel.id!==steps[index] || !guide.contains(panel) ||
               !guide.querySelector('.af-help') ||
               document.querySelector('#guide-navigation [aria-current=step]')?.hash!=='#'+panel.id)return done(false)
            if(index===2)return done(true)
            window.addEventListener('hashchange',()=>requestAnimationFrame(()=>check(index+1)),{once:true})
            panel.querySelector('.af-row .af-action').click()
          }
          requestAnimationFrame(()=>check(0))
        """,script_args=[platform],script_timeout=5000)
    m.navigate(origin+'/setup#profile-limit')
    assert m.execute_script("""return document.querySelector('#profile-limit').open &&
      document.querySelector('#signin').getClientRects().length > 0 &&
      document.querySelector('#merge-pref').textContent.includes('allow-danger-merge')""")
    print("PASS: all three setup guides and the desktop profile warning link")

def check_bookmark_library(m):
    m.navigate(origin+"/bookmarks?demo")
    assert m.execute_async_script("""
      const done=arguments[arguments.length-1]
      const visible=el=>el.getClientRects().length && !el.closest('[hidden]')
      const find=(selector,text)=>Array.from(document.querySelectorAll(selector))
        .find(el=>visible(el) && el.textContent.trim()===text)
      const check=()=>{
        const link=find('a','AT Protocol specifications')
        if(!link)return requestAnimationFrame(check)
        const library=document.querySelector('#library')
        if(!library.innerText.includes('Save to Kipclip') ||
           library.innerText.includes('javascript:') ||
           library.querySelector('a[href^="javascript:" i]'))return done(false)
        const folder=find('button','AT Protocol')
        if(!folder)return done(false)
        folder.click()
        requestAnimationFrame(()=>done(!!find('h2','AT Protocol') &&
          !!find('a','AT Protocol specifications') && !!find('a','Lexicon Community') &&
          !find('a','MDN Web Docs')))
      }
      check()
    """,script_timeout=5000), "Bookmarklets must stay compact and nested paths must open their own folder"
    print("PASS: bookmarklet stays inert and nested folder opens directly")
    assert m.execute_async_script("""
      const done=arguments[arguments.length-1]
      const button=text=>Array.from(document.querySelectorAll('button'))
        .find(el=>el.getClientRects().length && el.textContent.trim()===text)
      const wait=async fn=>{for(let i=0;i<80;i++){if(fn())return;await new Promise(requestAnimationFrame)}throw Error()}
      ;(async()=>{
        button('Live tabs').click()
        const save=()=>document.querySelector('[aria-label="Bookmark Google Fonts"]')
        await wait(save)
        save().click()
        await wait(()=>document.querySelector('dialog[open] input[type=checkbox]'))
        document.querySelector('dialog input[type=checkbox]').click()
        await wait(()=>button('Save')?.disabled===false)
        button('Save').click()
        const saved=()=>document.querySelector('.bookmark-row a[href="https://fonts.google.com/"]')
        await wait(()=>saved() && !document.querySelector('.pending'))
        saved().closest('.bookmark-row').querySelector('.more').click()
        await wait(()=>button('Send to Zen…'))
        button('Send to Zen…').click()
        await wait(()=>document.querySelector('dialog[open] select option[value=home]'))
        const select=document.querySelector('dialog select')
        select.value='home'
        select.dispatchEvent(new Event('change',{bubbles:true}))
        document.querySelector('dialog input[type=checkbox]').click()
        await wait(()=>button('Pin tab')?.disabled===false)
        button('Pin tab').click()
        await wait(()=>save() && !document.querySelector('#notice.saving'))
        if(!document.querySelector('#zen h2').textContent.includes('Personal'))return done(false)
        button('All bookmarks').click()
        await wait(()=>button('AT Protocol'))
        done(!saved())
      })().catch(()=>done(false))
    """,script_timeout=6000), "Moving a tab to bookmarks and back must keep the chosen destination"
    print("PASS: Zen live tab moved to bookmarks and back into another space")

def encrypted_collections(m, bookmark=""):
    return m.execute_async_script("""
      const done=arguments[arguments.length-1];
      fetch('/test-encryption?bookmark='+arguments[0]).then(r=>r.json()).then(done);
    """,script_args=[bookmark],script_timeout=5000)

def check_bookmark_sync(m,recovery):
    def wait(expr):
        for _ in range(100):
            if m.execute_script("return "+expr):return
            time.sleep(.1)
        raise AssertionError(expr)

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

    def gate(action):
        return m.execute_async_script("""
          const done=arguments[arguments.length-1]
          fetch('/test-bookmarks/'+arguments[0],{method:'POST'}).then(r=>r.text()).then(done)
        """,script_args=[action],script_timeout=5000)

    def delayed_save(title):
        assert gate("hold") == "armed"
        try:
            command("Save")
            for _ in range(100):
                if gate("status") == "waiting":break
                time.sleep(.05)
            else:
                raise AssertionError("Manager did not submit the bookmark change")
            assert m.execute_script("""return !document.querySelector('dialog[open]') &&
              document.querySelector('#refresh').disabled &&
              document.querySelector('#notice').textContent !== 'Saved to Sync.'""")
            manager_row(title, pending=True)
        finally:
            gate("release")

    def sync():
        for _ in range(60):
            if chrome(m,"""
              if (Service.locked) return false;
              await Service.sync({why:"user"});
              return Service.status.sync === "success.sync";
            """):return
            time.sleep(.5)
        raise AssertionError("Bookmark sync did not finish")

    click('a[href="/bookmarks"]')
    wait("document.querySelector('#passkey:not([hidden])')")
    click("#passkey")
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
    click("#rows .empty .primary")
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
    sync()
    assert chrome(m,"""return !(await PlacesUtils.bookmarks.fetch({
      url:"https://example.org/at-fire-sync-manager"}));""")
    click("#lock")
    assert m.execute_script("""return !document.querySelector('#entry').hidden &&
      !document.querySelector('#backup').value && !document.querySelector('#find').value &&
      !document.querySelector('#rows').children.length && !document.querySelector('#folders').children.length &&
      !document.querySelector('#library').textContent.includes('Manager folder')""")
    print("PASS: manager refreshed Firefox rename, synced confirmed deletion and cleared on lock")
    m.navigate(origin+"/settings/records")
    m.find_element("id","backup").send_keys(recovery)
    click("#unlock")
    wait("document.querySelector('#collection option[value=bookmarks]') && !document.querySelector('#collection').disabled")
    # Let Firefox fire the select's native input and change events.
    click("#collection option[value=bookmarks]")
    # The fixture bookmark may be older than the first 25 records.
    deadline=time.monotonic()+10
    while time.monotonic()<deadline:
        wait("!document.querySelector('#collection').disabled && !document.querySelector('#json').hidden")
        if m.execute_script("""return JSON.parse(document.querySelector('#json').textContent)
            .some(row => row.value?.bmkUri === 'https://example.org/at-fire-sync-test')"""):
            break
        if m.execute_script("return document.querySelector('#next').hidden"):
            raise AssertionError("Decrypted bookmark missing at end of collection")
        click("#next")
    else:
        raise AssertionError("Timed out paging through decrypted bookmarks")
    click("#lock")
    wait("""!document.querySelector('#backup').value && !document.querySelector('#json').textContent &&
        document.querySelector('#collection').options.length === 1 && document.querySelector('#browser').hidden""")
    print("PASS: decrypted record viewer cleared the key, collection list and records on lock")

def check_handle_picker(m):
    check_setup(m)
    m.navigate(origin+"/test-picker")
    field=m.find_element("css selector","input[name=handle]")
    field.send_keys("@alice")
    for _ in range(50):
        if m.execute_script("return !!document.querySelector('[role=option]')"):break
        time.sleep(.1)
    else:raise RuntimeError("No matching handle suggestion")
    field.send_keys("\ue015\ue007")  # ArrowDown, Enter
    assert m.execute_script("return !document.body.dataset.submission && document.querySelector('[name=handle]').value === 'alice.example.org'")
    field.clear()
    field.send_keys("unlisted.example.org\ue007")
    submission=m.execute_script("return document.body.dataset.submission")
    assert submission and json.loads(submission)=={"handle":"unlisted.example.org","return":"/settings/clients"},submission
    print("PASS: handle selection and manual submission preserve the login flow")
    m.navigate(origin+"/narrow")
    assert m.execute_async_script("""
      const done=arguments[arguments.length-1], frame=document.querySelector('iframe')
      const doc=frame.contentDocument
      const form=doc.querySelector('form[action="/settings/rename"]')
      form.closest('details').querySelector('summary').click()
      const input=form.elements.namedItem('name')
      input.value='My laptop'
      const observer=new MutationObserver(()=>{
        if(form.querySelector('[data-reauth]').hidden)return
        observer.disconnect()
        if(input.value!=='My laptop')return done(false)
        frame.onload=()=>done(frame.contentDocument.querySelector('.af-client h3').textContent.trim()==='My laptop')
        form.querySelector('button').click()
      })
      observer.observe(form,{subtree:true,attributes:true,attributeFilter:['hidden']})
      form.querySelector('button').click()
      form.querySelector('[data-cancel]').click()
      form.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
      doc.querySelector('.device-more summary').click()
      if(!form.closest('details').open || input.value!=='My laptop')return done(false)
    """, script_timeout=5000)
    print("PASS: device rename kept the edit after session expiry and saved on retry")
    menu_check=m.execute_async_script("""
      const done=arguments[arguments.length-1], frame=document.querySelector('iframe')
      const doc=frame.contentDocument
      const menu=doc.querySelector('.device-more')
      const trigger=menu.querySelector('summary')
      const disconnect=doc.querySelector('.af-disconnect summary')
      if(disconnect.getClientRects().length || trigger.clientWidth<44)return done(['size',trigger.clientWidth,disconnect.clientWidth])
      trigger.click()
      if(!disconnect.getClientRects().length)return done('open')
      disconnect.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
      if(menu.open || doc.activeElement!==trigger)return done(['escape',menu.open,doc.activeElement.tagName])
      trigger.click()
      disconnect.click()
      doc.querySelector('.af-disconnect [data-cancel]').click()
      if(menu.open)return done('cancel')
      trigger.click()
      if(doc.querySelector('.af-disconnect').open)return done('stale confirmation')
      disconnect.click()
      if (doc.documentElement.scrollWidth > frame.clientWidth) return done('overflow')
      frame.onload=()=>done(!!frame.contentDocument.querySelector('[role=status]') &&
        !frame.contentDocument.querySelector('form[action="/settings/disconnect"]'))
      doc.querySelector('form[action="/settings/disconnect"] button').click()
    """, script_timeout=5000)
    assert menu_check is True,menu_check
    print("PASS: device menu, Escape, cancellation and confirmed disconnect at phone width")

def check_passkeys(m,original):
    m.navigate(origin+"/settings/recovery")
    def wait(expr):
        for _ in range(60):
            if m.execute_script("return "+expr):return
            time.sleep(.1)
        raise AssertionError(expr)
    wait("document.querySelector('#add-passkey:not([hidden])')")
    m.find_element("css selector","#recovery-options summary").click()
    m.find_element("id","reveal-key").click()
    wait("document.querySelector('#revealed-key').textContent.length === 100")
    assert m.execute_script("return document.querySelector('#revealed-key').textContent === arguments[0]",script_args=[original])
    m.find_element("id","hide-key").click()
    wait("!document.querySelector('#revealed-key').textContent")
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
            m.navigate(url)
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
                m.navigate(url)
                assert setup_key()==original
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
                for _ in range(50):
                    if field.is_displayed():break
                    time.sleep(.1)
                assert m.execute_script("return document.querySelector('#unlock-passkey').hidden && document.querySelector('#manual-key').open")
                assert not m.find_element("id","unlock-passkey").is_displayed()
                if readback:
                    field.send_keys(recovery)
                else:
                    before=space.read_bytes()
                    wrong=recovery[:14]+("A" if recovery[14]!="A" else "B")+recovery[15:]
                    field.send_keys(wrong)
                    m.find_element("id","key-submit").click()
                    for _ in range(100):
                        if m.execute_script("return document.querySelector('output').textContent.startsWith('Recovery key does not match')"):break
                        time.sleep(.1)
                    else:raise RuntimeError("Expected wrong-key rejection on the new host")
                    assert space.read_bytes()==before
                    print("PASS: new host rejected a well-formed wrong key without changing the Space")
                    field.clear()
                    load_key_file(m,recovery,"loaded from the file")
                m.find_element("id","key-submit").click()
            else:
                for _ in range(50):
                    if m.execute_script("return !document.querySelector('#unlock-passkey').hidden"):break
                    time.sleep(.1)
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
                m.navigate(origin+"/pair")
                assert m.execute_script("return !localStorage.getItem('at-fire-sync:recovery').includes(arguments[0])",script_args=[original])
                for _ in range(40):
                    if m.execute_script("""const c=document.querySelector('#qr-image');
                        return c.clientWidth>0 && c.width===320 && c.toDataURL().length>2000"""):break
                    time.sleep(.25)
                else:raise RuntimeError("Pairing QR did not render")
                timer = m.find_element("css selector","[role=timer]")
                initial = timer.text
                for _ in range(20):
                    if timer.text != initial:break
                    time.sleep(.15)
                else:raise RuntimeError("Pairing countdown did not advance")
                print("PASS: Firefox rendered the pairing QR and countdown without prompting")
                m.execute_script("localStorage.setItem('at-fire-sync:recovery','invalid')")
                m.navigate(origin+"/pair")
                for _ in range(50):
                    if m.execute_script("return !!document.querySelector('#manual-key')?.offsetWidth"):break
                    time.sleep(.1)
                m.find_element("css selector","#manual-key summary").click()
                m.find_element("id","qr-action").click()
                for _ in range(20):
                    if m.execute_script("return document.querySelector('#qr-controls output').textContent.includes('saved recovery key')"):break
                    time.sleep(.1)
                else:raise RuntimeError("Pairing did not show a recovery key error")
                m.find_element("xpath","//button[normalize-space()='Unlock with passkey']").click()
                for _ in range(40):
                    if m.execute_script("return document.querySelector('#qr-image').clientWidth>0"):break
                    time.sleep(.25)
                else:raise RuntimeError("Pairing fallback did not render")
                assert m.execute_script("return localStorage.getItem('at-fire-sync:recovery') !== 'invalid'")
                m.navigate(origin+"/at-fire-sync-tab")
            # Login starts a background sync. Waiting for its lock shouldn't
            # consume the manual sync attempts on a busy test host.
            deadline=time.monotonic()+120
            attempts=0
            written=None
            while time.monotonic()<deadline and attempts<5:
                time.sleep(2)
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
                if result.get("locked"):continue
                if result.get("verified") is False:
                    print("Waiting for desktop account verification")
                    continue
                attempts+=1
                if (result["bookmark"] and result["history"] and result["loginSaved"]
                    and result.get("sync")=="success.sync"):
                    if readback:
                        if not post_recovery_bookmark(m):continue
                        print("PASS: fourth clean profile synced the post-recovery bookmark alongside the original data")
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
                        for _ in range(60):
                            if m.execute_script("""return location.pathname === '/settings'
                                && document.querySelector('.orbit-welcome img')?.naturalWidth > 0
                                && !!document.querySelector('.orbit-welcome a[href="/setup#add"]')"""):break
                            time.sleep(.2)
                        else:raise RuntimeError("Account dashboard did not open after confirmed sync")
                        print("PASS: first transfer opened the account dashboard")
                    if space:
                        written=chrome(m,"""return (await PlacesUtils.bookmarks.insert({
                          parentGuid:PlacesUtils.bookmarks.toolbarGuid,
                          url:"https://example.org/at-fire-sync-after-recovery",
                          title:"Written after recovery"})).guid;""")
                        assert written
                        attempts=0
                        deadline=time.monotonic()+120
                        continue
                    if recovery:check_bookmark_sync(m,recovery)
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
        server=sp.Popen(["node","--import","tsx","test/desktop.ts",host,str(space)],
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
            sp.run(["node","--import","tsx","test/desktop-offline.ts",str(space)],
                   input=key,text=True,check=True)
