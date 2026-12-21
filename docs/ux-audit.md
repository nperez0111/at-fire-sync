# Browser audit · 21 December 2026

The checks below distinguish what was visible on the MacBook preview from what was exercised with disposable data. No personal records, account identifiers or credentials belong in this log.

**Fix first:** Make rejected password saves visible, recover from pairing rescans and expired sign-in, and replace blank collection errors with a navigable 404. Then fix setup history and restore focus after unlocking. The rest of the findings cover navigation clarity, spacing and text.

## MacBook preview

| Journey                                                       | Result                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home → Add a device → Back, 375 px                            | Back restored the device chooser. “Add a device” opened only the mobile QR guide. A second computer is a plausible choice too. Label this “Pair a phone or tablet” and give the other setup choices equal visibility. The destination repeats “Add a device” above the selected guide. |
| Home → FAQ → Tab → Space                                      | The first answer expands. The orange focus outline touches the first line of the answer. Leave a small gap.                                                                                                                                                                            |
| Sign-in for History, 320 px                                   | Correct History title and instructions, but the page asks for a handle even while the header says Dashboard. Offer “Continue with this account” where reauthentication is optional.                                                                                                    |
| Account → Data, Security and Reset anchors, 320 px            | Data and Reset land on their headings. Security lands at Identity for an unlinked account. Data shows internal collection names alongside readable names, then leads with JSON editing instructions. Move the advanced explanation into the inspector.                                 |
| Account → Delete account → Cancel                             | Erasing synced data is unchecked. Cancel returns to the right section, as does Cancel from Reset. Keep deletion in Account, away from the Overview storage totals. Name the two choices explicitly: erase synced data or close the account.                                            |
| Passkeys & recovery, unlinked, 320 px                         | The buttons fit and have space between them, but the advice to look in Downloads or a password manager comes after two paragraphs about servers. Lead with where to find the key.                                                                                                      |
| Phone pairing without a QR code                               | The page invites a tap on Continue despite there being no pairing code. Explain how to scan a fresh code first.                                                                                                                                                                        |
| Sample Bookmarks → folder badge → Back → Zen, 375 px          | Correct bookmark highlighted and Back restored the list. Folder breadcrumbs break across lines next to New. Zen opens, but the browser title and first heading still say Bookmarks.                                                                                                    |
| Zen sample → filter → change space → return                   | Switching cleared the filter. Save to Firefox bookmarks opened a destination picker. Escape closed it and visibly returned focus to the bookmark button.                                                                                                                               |
| Bookmark actions, 568 × 280 → 900 × 475 → 320 × 480           | Edit, Move and Delete initially sit below the fold with little indication of more actions. End reveals them. Resizing to desktop dismisses the sheet and restores focus to the original actions button.                                                                                |
| Privacy → deletion anchor → invalid collection → Back         | The invalid name produced an empty document. Back restored the Privacy heading, with the top of its focus outline cut off at 320 px.                                                                                                                                                   |
| iOS setup → lost-key help → sign in → View setup instructions | Returns to Desktop step 1 on the MacBook, losing the explicitly selected iPhone/iPad guide. Preserve the selected platform.                                                                                                                                                            |

## Anonymous Chromium

- **Dead end:** Open `/settings/collections/` followed by `bookmarks`, `spaces`, `history/extra` or `invalid%20name`. All four gave an empty 404 response at 360 and 1440 px. Provide the same home and navigation links as an ordinary missing page. Ordinary missing pages passed Home → Back; the initial unstyled frame sometimes overflowed before settling.
- **Confirmed timing bug:** At 390 px, scroll down a setup step, choose Next, then immediately use browser Back. The old position returns briefly before jumping to the top. All three platforms reproduced this. Waiting 650 ms before Back succeeded. Cancel the pending scroll when leaving a step.
- Home, FAQ, Privacy, 404, device switching, all nine guide steps, help disclosures and copy feedback were exercised at 320, 390, 768 and 1440 px. Both themes covered. No persistent page overflow. Clipboard responses were simulated. Keyboard, skip link, theme switching and keeping the active step through resize passed.
- Protected destinations redirected to the sign-in form at 360 and 1440 px. Reset and deletion used the safe Dashboard return target. Ordinary missing routes and the demo loaded. After a rate limit and development server heap exhaustion, the server was restored with its original signing key. All 23 remaining redirect and route cases passed at a slower pace with JavaScript disabled. These included legacy sign-up and OAuth, Firefox connection and pairing, trailing slashes, custom collection names and missing native parameters.

## Workspace with disposable data

- The first 97 dark-theme captures covered Overview, Clients, Account, Recovery, Devices, three inspectors, reset and deletion. Coverage was partial at 1024 and 320 px. None had horizontal page overflow.
- **Action spacing:** Overview Recovery and Devices now have 44 px controls with 16 px between them. Recovery text is within 0.6 px of center. On the full Devices page, the type filters have only 1.7 px between targets at 320 px. Allow more room, wrapping the group if necessary.
- **Inspector:** History actions have uneven heights (52 and 45 px) on phones. The last visible row can be cut off within the scrolling pane. Protected records showed the hidden-material notice and no JSON.
- The lowest measured contrast was 6.6:1 for eligible dark-theme text. Gradients, translucent backgrounds and disabled controls were excluded. This is a limited contrast check.
- **Devices with zero records:** The message asks for a sync and reload. The only visible destination is server access management. Add Setup and Reload here, as on comparable empty screens.
- **Locked deep link:** Open `/settings#devices` locked and unlock. The section appears but never gets focus. After unlock, take the user to the requested heading. Device menu actions also touch and are only 32 px tall.
- A second run brought the total to 163 workspace captures, including 11 principal states in light mode at 320, 390, 1024 and 1440 px. At 390 px, Clients → Account → inspector → Back twice returned to Clients, which renders Overview. Menu dismissal, rename and deletion cancellation restored focus. Inspector pagination, invalid JSON feedback, review and discard passed.

## Sign-in, connection, pairing and account removal

The 39 main simulated runs passed at 320, 768 and 1440 px. They covered suggestions and search outages, key download and file comparison, copy fallback, mismatch and overwrite safeguards, passkey cancellation, Firefox connection and cancellation, QR expiry, comparison and approval, reset and deletion confirmation. Submissions were intercepted. Additional failure and retry checks found:

1. **Pairing rescan fails at all three widths.** Visit `/pair/supp` without a code, press Continue, then open a new pairing link in that same document. The old error remains, Continue is gone, and the pairing fragment remains visible in the address bar. `/signin` also retains a newly added fragment. Process the fresh link, remove the fragment and restore the correct step. Test a rescan without reloading.
2. **Expired sign-in loses the next step.** Submitting a stale account picker yields plain text without recovery links. A failed Firefox callback sends users back to generic website sign-in. Offer a retry that preserves the original destination and connection context.
3. **320 px key entry:** The placeholder and native file chooser truncate text. Shorten the prompt and put file requirements outside the control.

These are browser checks with synthetic API, passkey and Firefox responses. Callback pages were rendered separately. No live sign-in, physical scan, native Firefox pairing or irreversible action was performed. Coverage varies by state and theme.

## Data browsers

The Chromium pass used disposable data in both themes at 320, 360, 768, 1024 and 1280 px plus 667 × 375 landscape. After the preview interruption, checks continued on an isolated copy. No horizontal page overflow was observed.

| Page       | Exercised                                                                                                      | Result                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Bookmarks  | Folders, All/Recent, search, breadcrumbs, menus, editor cancellation and history navigation                    | Passed with fixtures; see narrow sample view above.                                         |
| Zen Spaces | Switching, nested folders, filters, Back/Forward, save dialog and cancelling tab closure                       | Fixture interactions worked. The sample title and filter behavior still need clarification. |
| History    | Search, dates, duplicate suppression, site filter, pagination, retry and keyboard navigation                   | Passed. Back/Forward covered page navigation and relocking.                                 |
| Passwords  | Sorting, search, arrow navigation, reveal/hide, editing, cancellation, pagination, relocking and rejected save | Three defects below.                                                                        |

1. **High:** At 667 × 375, edit a username, scroll to Save changes and simulate an unconfirmed save. Save disables, focus leaves the form and the only error and reload link are above the viewport. In both themes the screen appears to give no response. Bring the error and recovery action into view, announce it and preserve the entered values.
2. **Medium:** Save changes looks like Cancel, and Edit has lost its border since the list styling update. Restore the primary and secondary button treatments.
3. **Medium:** Show wraps to “Sho” and “w” across tested sizes and themes, including when enabled. Reserve space for the whole label.

## Follow-up: usable height

- On the MacBook, scrolling the sample Bookmarks page to the end at 860 × 450 px brought the footer into view and pushed “All bookmarks” out of the sidebar under the header. At 390 × 540 px the header, footer and bottom tabs together left room for three complete rows at the end. The sample notice is included in these measurements.
- The revised Overview Storage tile has a linked heading and three totals. The deletion shortcut and its empty space are gone.
- In the unlocked Bookmarks fixture the results scroll with the document. At 1440 × 900 and 390 × 844, 240 and 247 px respectively precede the first result. Four results require no scrolling. One hundred require 5,140 and 6,603 px, with no trailing blank space. In contrast the demo reserves height for the list before adding a footer and mobile padding, causing 81 and 204 px of scrolling with only four results.
- **Overview:** With 50 tabs and 12 devices, the page at 1280 × 720 was 2,885 px high. The cards ended at 986 px. Visually hidden labels extended the scroll range beyond the lists. Containing the labels in a browser experiment reduced page height to 1,017 px. Short lists did not reproduce the problem.
- **Fix verified:** With the change applied, long-list pages measured 943 px at desktop, 1,017 px at laptop and 1,577 px at mobile widths. Short-list heights and internal scrolling were unchanged. All 13 Overview browser checks passed, including a regression check that failed before the fix.
- **Separate spacing issue:** Recovery sets the first row height, leaving 210 px between Storage and Open tabs on the laptop. Both list previews are capped at 320 px and initially only 203 px are visible. Use the gap for two equal shortcuts to Bookmarks and History. At 1280 × 720, check that the lists still start no lower than 518 px.
- **Inside Open tabs:** The list fades out level with the last visible device, leaving the height of both device buttons unused. Test the list against the bottom of its own card with the adjacent actions in one row and stacked. Verify the last tab can be reached and the fade disappears at the end.
- **Retest:** At 1760 and 1024 px the fade now reaches the card’s bottom padding. The 360 px list retains its mobile height limit. Six focused layout checks passed. The first illustrated shortcuts looked washed out during theme changes. After correction the lowest measured label contrast at 1024 px was 8.6:1 including hover. Seven shortcut checks passed.

## Account data rows

At 390 px the History row offered Open history and Inspect records, Zen Spaces only offered Open Zen Spaces, and Open tabs only offered Inspect records. Make the row itself open its inspector, including the size, bar and whitespace. Keep separate Open actions independent. Verify that Bookmarks and Zen Spaces reach usable inspectors given the earlier blank collection responses, and that keyboard users have one stop per destination.

On phones, the bar sits beneath both the record count and the storage size. Nothing on that line identifies the denominator. Pair the rounded size and share of total synced data with the bar. Keep record count and relative update time together. The Preferences title nearly touches its internal name; show a single clear title. Remove the exact byte toggle and raw counts. Check long collection names, tiny percentages and sizes below 1 KB at 320 px.

The first fixture screenshots at 1280 and 320 px showed the expected grouping. A fresh 390 px MacBook load still showed default bullets, a black triangle, joined “recordsUpdated” text and a storage label forced onto four lines beside the bar. Do not approve the styling based on the isolated views alone.

After the stylesheet fix and preview restart, I reloaded Account → Data in the signed-in MacBook browser at 390 px. The count and relative update time were separated, the rounded size and percentage sat together above the bar, and the chevron and Open button were distinct. The 1280 px preview with synthetic data also showed aligned bars and a single Preferences label. The team’s 21 focused checks passed, including the previously broken Bookmarks and Zen Spaces inspector routes.

The Open buttons duplicated sidebar destinations and gave some rows two competing actions. Remove them and use the same layout for every data type. Check that the entire row, including the storage bar, still opens the inspector and that keyboard users have one stop per row.

Verified the simplified rows on the signed-in 320 px preview and a 1280 px fixture. Each data type has one inspector link. Zen Spaces opened the inspector. All 28 focused checks passed.

“Read-only” in the Zen Spaces inspector can sound like an account restriction. The inspector is an advanced tool: allow raw edits, including relationships and ordering. Explain that editing one record leaves related records unchanged. Verify with disposable data that cancelling discards edits, saving persists them, and a newer revision cannot be silently overwritten.

The implementation passed 34 focused checks, including encrypted save and reopen, cancellation, stale revisions, and server authorization. Space switching on the dedicated Zen page does not exercise the inspector. Use `/settings/collections/spaces` for the preview check.

The inspector preview passed at 1440, 390 and 320 px with synthetic records and in-memory saves. Renaming a space and reordering children survived reload; discard left the original intact. Invalid JSON and identity changes were rejected. The editor explains that related records stay unchanged; the existing review screen uses the general Sync warning.
