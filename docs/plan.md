# Plan

**For whom:** one person or a very small team with one or more apps in the stores.
**First version is done when** a developer who has never met us downloads Appano, connects an iPhone and an Android app without opening a terminal, and sees the version in review, yesterday's downloads and the new reviews in one place.

## Decisions
- Desktop shell: Tauri 2 (small download, system web view). The shell keeps the secrets in the system keychain and signs every request; the interface and the connectors never see them. `src/host` is the reference implementation of that door, the native side must pass the same tests.
- Storage: one SQLite file. Secrets are not in it.
- Look and pages: `docs/draft.html` (yellow and black, like a sign). Approved 2026-12-25.
- Languages: English and Turkish from the first version.
- License: MIT.

## Honest numbers
- Stores give downloads late. A chart ends at the last day that is really in; a day that may still change is drawn as open.
- Two stores that measure differently are never added into one rate (conversion, retention).
- Before and after a release is shown side by side, never as "this brought X downloads". Only campaign links are counted as cause.
- What a source does not give is said in words, not shown as zero.

## Order
1. Connectors: App Store Connect, Google Play (done: versions, reviews, downloads, icons; the App Store numbers were checked against App Store Connect on a real account, the Play download reader still needs a live check). Next: Play vitals.
   - Watch: App Store Connect says it will stop making new Trends reports in 2027. Daily downloads come from those reports (`/v1/salesReports`), so the Analytics Reports API has to take over before that.
   - Apple cuts a day in Pacific time in the report, its own page shows UTC: single days may differ by a few, the totals agree.
2. Database and the sync loop (done: last success per capability, waiting after trouble, 90 days on the first visit). Next: backfill up to a year.
3. Shell (done on the Mac: window, native door with keychain and signing, menu bar icon, notifications). Next: start with the computer, a try on Windows.
4. Pages: Connections, Today, Versions, Reviews, Downloads (done, in `src/window`). The release card (`src/core/card.ts`: the release day from the user, the store page, what Appano saw or Apple's report, in this order; the same number of whole days on both sides). Next: moving a store page to another app, settings.
5. Mac signing with a distribution certificate and notarization, Windows signing, updates.

6. "Since you last looked", changed reviews, firsts and records, usual review time (done: `src/core/since.ts`, `firsts.ts`, `card.ts`).
7. Phone versions with the same code (Tauri 2). Done: runs in the iPhone simulator, phone layout, demo mode. The first TestFlight build is out (`tools/ios-release.sh`). Next: keychain and file picking on a real iPhone, notifications and a background check in native code, privacy text. iPhone first: Google Play asks a personal account for 12 testers over 14 days, most likely for every new app. A built-in demo mode for reviewers and curious people. Keys: a separate low-right key picked on the phone and kept in its keychain; handing over from the Mac comes later. Background checks run when the system allows, so the app says when it last looked and never promises "instantly". Widget in the second phone version.

Later: revenue (RevenueCat, Stripe), your own numbers (JSON address, SQL), crashes (Sentry), posts, site, viewing from the phone.
Not planned: publishing apps from Appano, answering reviews automatically, an account.
