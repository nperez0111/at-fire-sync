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
               guide.querySelector('nav [aria-current=step]')?.hash!=='#'+panel.id)return done(false)
            if(index===2)return done(true)
            window.addEventListener('hashchange',()=>check(index+1),{once:true})
            panel.querySelector('.af-row .af-action').click()
          }
          check(0)
        """,script_args=[platform],script_timeout=5000)
    m.navigate(origin+'/setup#profile-limit')
    assert m.execute_script("""return document.querySelector('#profile-limit').open &&
      document.querySelector('#signin').getClientRects().length > 0 &&
      document.querySelector('#merge-pref').textContent.includes('allow-danger-merge')""")
    print("PASS: all three setup guides and the desktop profile warning link")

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
                        value=m.execute_script("return document.querySelector('[autocomplete=new-password]').value")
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
                        result["encrypted"]=m.execute_async_script("""
                          const done=arguments[arguments.length-1];
                          fetch('/test-encryption?bookmark='+arguments[0]).then(r=>r.json()).then(done);
                        """,script_args=[written or ""],script_timeout=5000)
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
                run_profile(True)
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
