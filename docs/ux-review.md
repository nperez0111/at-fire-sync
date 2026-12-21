# AT Fire Sync browser review · 21 December 2026

Reviewed in the signed-in MacBook Paseo browser, in dark mode, at desktop and phone widths. These are observations from the original interface and goals for the revision. No personal records are included.

## Finding your way

| Page     | Friction                                                                                                                                  | Suggested change                                                                                                                 |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Home     | Three equally bright setup buttons compete. “Manage Sync” and “Account & devices” make the same destination sound like two places.        | Group the device choices and use a consistent name for the workspace. Keep the fox artwork.                                      |
| Privacy  | On a phone I have to scroll through handle suggestions and identity details to find a topic.                                              | Give readers shortcuts to the sections and keep the summary brief.                                                               |
| Overview | Four large “Open…” buttons repeat the sidebar. “View details” gives little clue about where it leads.                                     | Give storage and recent activity priority. Name the destination and keep shortcuts compact, especially where the menu is hidden. |
| Devices  | An empty server list followed by a populated Space list looks contradictory. “Close” beside the second list sounds like leaving the page. | Explain where a device can be managed. Label the control with the list it hides.                                                 |
| Account  | Long byte counts are hard to compare. The collection table separates identity from reset and deletion by many screens.                    | Use the same units as Overview, retain exact values, show relative sizes and offer section links.                                |

## Getting connected

| Page                            | Friction                                                                                                                                                  | Suggested change                                                                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop setup                   | The profile decision is buried in a long paragraph.                                                                                                       | Lead with the usual path and separate the instructions for keeping accounts apart.                                                                    |
| iPhone / iPad and Android setup | At 390 px, device names wrap unevenly. Step numbers lack task names. The address is far above the point where it is pasted.                               | Show the current task, keep platform choices legible, and make the address easy to reach again. Keep the warning about preserving local data visible. |
| Sign in                         | The brand appears three times before the handle field. The title ends with “Sync” on its own line.                                                        | Bring the field up and distinguish website sign-in from connecting Firefox.                                                                           |
| Connect                         | “Welcome back” gives no task. A second fox logo and a large notice precede the unlock instructions.                                                       | Name the task up front. Keep the browser access warning close to the key controls.                                                                    |
| Pair                            | The setup prerequisite screen interleaves three long addresses with directions for two devices.                                                           | Separate computer and phone steps, with readable addresses and a clear starting link.                                                                 |
| Recovery and reset              | Recovery redirected to setup in this session. Reset offers a useful recovery action, but the heading and introductory text take most of the phone screen. | Explain prerequisites where possible. Keep recovery first and irreversible reset visually separate.                                                   |
| Delete account                  | The consequences for the server, Space and local copies take several paragraphs to compare.                                                               | Make what stays and what goes easy to scan. Keep erasing Space data an explicit, separate choice.                                                     |

## Working with synced data

| Page                 | Friction                                                                                                                                                | Suggested change                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Bookmarks            | At 375 px the first folder starts about 285 px down. The folder icon beside “Folders” is ambiguous. “New” gives no hint that it opens a menu.           | Compact the heading and default folder information, label folder navigation and signal menus and drill-downs.       |
| Zen Spaces           | The title repeats under the mobile header. Search applies only to the current space.                                                                    | Use the space name for orientation and keep the filter scope clear.                                                 |
| History              | The date field only shows a date format. The privacy message sits beside a repeated page title.                                                         | Label the date action, make active filters easy to undo, and keep the local search explanation near search.         |
| Passwords            | Search starts about 210 px down inside a second inset surface. It looks unrelated to History search.                                                    | Align search and privacy cues across pages. Keep credentials concealed.                                             |
| Collection inspector | The back link, inspector label, title, raw name, edit badge and instructions take nearly 370 px before pagination. “Editable JSON” looks like a button. | Combine metadata, distinguish status from controls, and shorten pagination while keeping edit permissions explicit. |

Review boundary: navigation and visible controls only. No password reveals, key entry, pairing approvals, record edits, account resets or deletions. The mobile checks used a resized browser, not native Firefox on a phone.

## Follow-up after implementation

- On the MacBook, I could distinguish website sign-in from Firefox setup and follow the pairing instructions to the iOS guide. Overview now explains why a Space can list devices when this server has none. I followed “Storage by collection” to Account and checked for the Browse and Hide repeats controls on Bookmarks and History.
- In the iOS guide on the Mac mini, the copy action appeared with the paste instructions. The browser’s accessibility view joined short and long step names together. A follow-up change gave each step one spoken label; that fix received a static check only.
- Screenshots stopped working during the follow-up. These checks cover navigation, text and accessible controls. Spacing, wrapping and touch targets still need a visual pass, particularly on the data pages. The automated browser suite was not run.

## Second pass: behavior on narrow screens

Screenshots worked again on the MacBook. These observations describe what I saw before the second round of fixes.

| How to reproduce                                                        | What happened                                                                                                                           | Expected behavior                                                                  |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Scroll to the iOS account address, choose Next, then use browser Back.  | The next step’s title was partly clipped. Back returned to the top of the guide.                                                        | Show the new task in full and return to the address on Back.                       |
| Open Passkeys & recovery with Space data but no device registered here. | Desktop setup appeared without explanation.                                                                                             | Explain why recovery is unavailable here and how to proceed safely.                |
| Visit Pair before connecting Firefox on this server.                    | The guide pointed back to Pair for a QR code and assumed a new key.                                                                     | Explain what enables the code and distinguish existing keys from first-time setup. |
| Choose Storage by collection on Overview or open Account at `#data`.    | At 320 and 360 px the page landed partway through the first row. The heading, units toggle and editing warning were above the viewport. | Start at Data, with its controls and explanation visible.                          |
| Compare the mobile pages at 320–360 px.                                 | The History search hint clipped, the iOS address stranded the last two letters of the host, and adjacent collection actions touched.    | Keep hints readable, addresses easy to check and actions distinct.                 |

### Retest notes

- **Setup and Pair:** At 320 px, Next showed the full iOS step heading. Back returned near the address and Next button. The pairing page now directs existing users to their original server, explains when to keep the current key, and links to desktop sign-in instructions. Both addresses were readable.
- **Account:** Opening `#data` at 320 px showed the Data heading and unit control. The History and Passwords search hints also fit at this width.
- **Bookmarks:** A search with no matches offered a way back. Clearing it restored the folders and focused search. In an empty folder, Escape dismissed New bookmark and returned focus to Add bookmark. No bookmark was saved.
- **Recovery:** Both paths still opened desktop setup on the first retest. After the preview server restarted, I verified that direct navigation and Reset → Review recovery options both showed Passkeys & recovery. The page explained why Firefox was unlinked here, advised keeping working devices signed in and pointed users to the server where they created their passkey.

### Additional issues found by the implementation agents

- Returning to the password list could leave a password visible. Renaming a login could lose the selection if it moved beyond the first 100 results.
- Showing more History or Passwords results could leave keyboard users past the newly displayed rows. Inspector pagination could lose focus when a control became unavailable.
- Zen Spaces could lose its filter on navigation. Hidden bookmark folders needed a consistent way to restore them even when every folder was hidden.

The data-page agent reported 21 passing checks in isolated Chromium with disposable data, covering History, Passwords and the inspector. I did not reveal real credentials or edit synced records to reproduce these cases.

### Device recognition

The homepage pairs each device name with an icon, but the setup tabs dropped that cue. Carry the laptop, phone and Android robot through to setup. Keep the labels visible when switching devices, including at 320 px.

The first implementation rendered large black silhouettes even after a reload at 1024 px. At 320 px, the icons stayed beside the labels and broke all three names mid-word. Check both widths against the homepage outline icons.

Retested on the MacBook: all three outlines match the homepage. They sit above intact labels at 320 px and beside them at 1024 px.

### Page not found

Opening `/lost-in-space` while signed in left me with just “Sign in” and “Setup guide”. There was no home link, logo or main navigation. Most of the screen was blank. Restore the familiar header and give Home a prominent place beside the error message. Use a sparse space illustration with gently twinkling stars and a still version for reduced motion. Check the return links from a direct visit where Back may lead off-site.

Retested at 320 and 1024 px. The ringed planet reads as the zero in 404, and the header and home button fit on both screens. “Back to home” from `/setup/lost-in-space` reached the homepage; “Manage Sync” from `/lost-in-space` reached Overview. The planet glow had a hard edge and bright stars repeated near the text. The implementer adjusted both; MacBook screenshots stopped working before a final visual check. Reduced motion was not tested.

Follow-up at 860 px: the glow now fades smoothly and the stars leave the navigation and copy clear.

### Public navigation

At 320 px on Privacy, the header took three rows and about 150 px. Bookmarks singled out one collection, and the arrow beside “Manage Sync” suggested I would leave the site. Keep the public choices to Setup, Privacy and one account action. Visitors should see “Log in”; returning users should be able to open their dashboard directly. Keep Bookmarks with the other collections. Check the footer and FAQ for competing instructions.

### Setup on wide screens

At 1440 px, the guide was roughly 780 px across, leaving about 330 px on each side. The device selector and step list were stacked directly above the card, and the instructions started well below the title. Give the step list its own space beside the instructions on wide screens. Check that the body stays readable, that selecting another step keeps its heading visible and that phone layouts still fit.

### Privacy and device recognition

The six jump links on Privacy push the first explanation down and skip the first topic, Handle suggestions. Remove the box and keep existing links to individual sections working. Use the Apple logo for iPhone / iPad on the homepage and in setup so it is easier to distinguish from Android at a glance.

Retest: At 320 px the signed-in header fits on one line, Dashboard opens settings, and Handle suggestions follows the Privacy intro directly. The Apple logo is visible on the homepage and setup tabs. At 1360 px the setup steps sit beside the instructions. Selecting step 2 at 1200 px highlighted the step and kept its heading fully visible.

### Overview with existing Sync data

The desktop view leaves most of the workspace empty. A long list of saved device records gets more room than all the collection information combined. At 390 px, even the first screen of an established account gives totals and shortcuts without saying what changed or whether recovery is set up.

Show which collections changed recently, how much space they use and how to open them. Keep recovery options visible. Distinguish access in this browser from having a backup, and device records from current server registrations. Check that the summary works without displaying individual records or asking for a key.

Retest: The signed-in desktop browser's accessibility view confirmed the latest collection name and date, browser key status, recovery link, seven largest collections with actions, a link to all collections and four saved devices with an expansion control. The MacBook preview stopped returning screenshots, so final visual spacing, mobile layout and device expansion still need a live check. The implementation agent reported 64 passing isolated browser tests.

**Visual QA failed on a fresh load.** At 1760 px the content still occupied a single narrow column. At both 1760 and 360 px the shortcut icons were large black silhouettes, and the update label, name and date ran together. At 360 px the server section touched the neighboring cards and Show all devices looked like an unstyled browser button.

For layout changes, check the signed-in preview after a fresh load on desktop and phone. Look from the top through the final control, including expanded states. Check transitions between widths and compare against the original complaint. Passing tests and readable accessibility labels alone leave visual QA open.

Spacing checks: compare the top edges and gutters of neighboring panels, the clearance around the latest update and the gaps on both sides of the server device section. On phones, check how much of the first screen goes to the Add a device action. Expanding the saved list worked at 360 px, but several timestamps left AM or PM alone on a line.

After the preview refresh, I reviewed full-page screenshots with disposable data at 1760, 1024 and 360 px, including the expanded phone list. The storage and recovery panels align, the update has its own space, the shortcut icons fit and the device cards have clear gaps. At 1760 px the saved devices still alternate between one and two lines depending on name length. Use the same layout for each row in the narrow side column. Clarify why “Hide device list” and “Show all 6 devices” are both visible.

Follow-up: the updated 1760 px fixture shows four evenly spaced rows with metadata below each name. The signed-in preview now says “Show 4 more devices”. The implementer reported 13 passing checks across three widths. Paseo still could not capture the signed-in screen, so live visual verification remains open.

### Overview as a starting point

The collection chart duplicates Account → Data. “Open tabs” there leads to a record inspector, which is a detour for someone trying to resume browsing. Put a readable list of tabs and a preview of Devices on Overview. A tab should show enough context to tell two similarly named pages apart. A device should lead to its own record. Show how fresh the data is without claiming every device is connected.

Keep Storage and Recovery key compact. On Account, erasing synced data and removing the server account are separate choices. Link to the explanation of both. Make the consequences of resetting Sync clear before anyone treats it like a password change.

Check a browser with no key, a browser with a saved key, and a Space with records but no devices registered on this server. Keep private previews hidden until unlocked. Test long titles, keyboard scrolling, phone widths and the return from key entry with disposable data.

Two interaction gaps surfaced during implementation. A device link needs to locate the exact record after it loads, even if names repeat. A short list of recent tabs needs a way to reach the rest without reading raw records. Test both with lists longer than the initial preview.

First assembled review: 34 focused checks passed, including unlocking in place, clearing on lock, filtering unsafe links, expanding tabs by keyboard and focusing a specific device. Reviewed dark screenshots at 1760, 1024 and 360 px and a locked state at 1280 px. At 360 px the first actual tab started around 800 px down, after two reset links. Prioritize browsing on an unlocked phone and key entry on a locked one. Long rows ended abruptly at the scroll boundary, and “Browse devices” duplicated the next tile’s “View all”. Requested scroll cues and a tab count. The signed-in preview matched the new storage, tabs and reset labels; Paseo could not capture that window.

Final review: 35 focused checks passed. In the 360 px screenshots the first tab now starts around 220 px down when unlocked, and Recovery key is the first tile when locked. The 1024 and 1760 px layouts keep both columns aligned. Both lists signal more content below, long tab titles end with an ellipsis, and the tab count replaces the duplicate link. The pairing page on the signed-in preview includes guidance for an existing key. Visual checks used dark-mode fixtures with disposable data.

Follow-up: the live scrolled view showed a native gray “Show more tabs” button touching both the last tab and the next device header. The total and group counts also differed from the fixture. The previous screenshots stopped above this control. Check it between two groups, including keyboard focus and the first newly revealed link.

Devices: “Add a device” and “Pair a phone” looked equally important and gave little indication of how the flows differed. Use a primary QR pairing button and a secondary setup button. Let the Devices heading open the full list, with a chevron to signal navigation. Keep each device row linked to its own record.

Open tabs retest: the preview served stale styles. After the fix, scrolled desktop and mobile captures show a centered expansion button with separation on both sides, a visible focus ring and aligned counts. Seven browser checks and six unit checks passed.

Storage: the live screenshot showed three numbers spread across a nearly square card. The numeric rows and their dividers expanded into unused space. Keep the numbers together, link the heading to the breakdown and summarize the largest collection in one line. Check tall windows and an expanded recovery form.

Retest: the preview had been serving an older layout that reserved 480 px. With the new layout, Storage was about 240 px tall at 1440 × 1400 with a saved key and stayed that size with Recovery expanded. At 360 px the record and collection counts sit together under the total. The QR and setup buttons stack with a gap on phones and sit side by side on desktop. All 39 focused checks passed. A separate fresh browser using preview assets and synthetic locked account data measured Storage at 243, 260 and 251 px tall at widths of 1760, 1024 and 360 px respectively.

The same preview client with a simulated unlocked account and six devices confirmed the button layout and compact Storage height (239 px desktop, 251 px mobile). The sixth device required scrolling, which was easy to miss when five rows fit exactly.

Device identity and interaction: the same Zen instance appeared as a generic laptop on Overview and with its browser logo on Devices. Hovering the preview underlined only the name. Following it placed an orange rectangle around just the name on Devices. Use the same identity component in both views. Verify that hovering anywhere highlights the whole preview row and that the destination border includes the logo, metadata and controls. Check the first and last items for clipped edges and keep individual controls distinguishable when tabbing.

### Clickable list rows

In Open tabs the square divider lines protruded beyond the rounded hover background, and an underlined title suggested a smaller target than the actual row. The same interaction should look familiar wherever a list item opens something. Use a single rounded highlight, a small gap between rows, and a visible keyboard focus ring inside the hit area. Test the title, surrounding space and trailing icon. Keep separate menu actions independent, retain selection indicators and preserve recognizable inline links in prose.

Keep separators between rows where they help scanning. Inset both ends by the corner radius so the line follows the straight span of the highlighted row. Check this on idle, hovered and keyboard-focused items, including the first and last rows.

The first desktop Setup retest showed an underline under both the number and label. After correction, the 1300 px preview showed a rounded hover background with no underlines and 4 px gaps. The three mobile steps stayed on one line at 360 px. Current-step and keyboard-selection cues remain distinct from hover.

Reviewed desktop and phone screenshots with synthetic devices. Overview and Devices showed the same Zen logo, the hovered row included its chevron, and the orange destination border enclosed the whole device. The separators stopped inside the curved ends. In expanded tabs at 360 px, “Reading list” originally broke mid-word and focus touched the letters. With metadata below the title, the title now fits on one line and the ring clears the text.

The running preview with disposable data showed 12 px insets on Open tabs and Devices at 1440 and 360 px. Bookmarks and History also kept the inset rule while leaving the menu and site filter outside the main hover target.

### Standalone actions

The list audit missed the two actions in the saved Recovery key tile. Underlined labels made “Recovery options for this server” and “Review Sync reset” look like references. Use the same buttons as adjacent cards, keep reset secondary and keep its consequences visible. Check both the saved and locked layouts and confirm the reset action still leads to review.

“Review reset & deletion” left the user guessing what would be deleted. Name the synced data explicitly and keep the confirmation step. Remove the largest category percentage from Storage: the totals are enough for the overview, and the heading opens the breakdown.

The first button pass left the two Recovery key controls touching, with mismatched heights. Check the actual edges in the running preview, including when controls stack. Allow 16 px between them and before the warning. Separately, Cancel on a direct visit to Reset opened Firefox setup despite the user being signed in.
