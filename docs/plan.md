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
1. Connectors: App Store Connect, Google Play (done: versions, reviews; App Store downloads need a live check with a vendor number). Next: Play download reports (Cloud Storage bucket), Play vitals.
2. Database and the sync loop: last success per capability, backfill, retry.
3. Shell: keychain, signing, tray, notifications, start with the computer.
4. Pages in this order: Connections, Today, Versions, Reviews, Downloads. Then the release card.
5. Mac signing and notarization, Windows signing, updates.

Later: revenue (RevenueCat, Stripe), your own numbers (JSON address, SQL), crashes (Sentry), posts, site, viewing from the phone.
Not planned: publishing apps from Appano, answering reviews automatically, an account.
