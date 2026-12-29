# Appano

Every app you ship, on one board: which version is in review, how many people downloaded it, what they wrote, and what changed after your last release.

<p>
<img src="docs/site/today.webp" width="32%" alt="The first page: what came in since you last looked">
<img src="docs/site/versions.webp" width="32%" alt="Versions and where each one stands">
<img src="docs/site/card.webp" width="32%" alt="The release card: seven days before and after version 3.0">
</p>

The apps in the pictures are made up. [Site](https://yulewiz.github.io/appano/) · [Help](https://yulewiz.github.io/appano/#help) · [Türkçe](https://yulewiz.github.io/appano/tr.html)

## Download

| | |
|---|---|
| **Mac** (macOS 14 or newer, Apple and Intel) | [Appano-mac.dmg](https://github.com/yulewiz/appano/releases/latest/download/Appano-mac.dmg) |
| **Windows** (10 and 11) | [Appano-windows-setup.exe](https://github.com/yulewiz/appano/releases/latest/download/Appano-windows-setup.exe) |
| **iPhone** | on its way to the App Store |
| **Android** (9 or newer) | [Appano-android.apk](https://github.com/yulewiz/appano/releases/latest/download/Appano-android.apk), on its way to Google Play |

The Windows file is not signed, so Windows warns the first time: More info, then Run anyway. An Android phone asks once if your browser may install apps. It is built in the open by [GitHub](https://github.com/yulewiz/appano/actions), the release lists its checksum.

It is open source, it has no account and no server of its own: your keys stay in the keychain of your device and your numbers stay in a file on it. It can only read, it never changes anything in a store. More in [Privacy](docs/privacy.md).

**Status: early.** It reads both stores and tells you when something changes. To build it yourself:

```bash
npm install
npm run bundle   # Appano.app in src-tauri/target/release/bundle/macos
```

You need Node 24 or newer and [Rust](https://rustup.rs). To work on it in the browser, without building the app:

```bash
npm run demo    # made up apps, no key needed
npm start       # your own apps: http://127.0.0.1:4517
```

The iPhone app comes from the same code. The Mac can hand its connections over to the phone in a locked file: Connections, Send to your phone. `sh tools/ios-sim.sh` builds it for the simulator (Xcode, `brew install xcodegen`, `rustup target add aarch64-apple-ios-sim`). It has a demo mode with made up apps, so it can be looked at without a key.

The database is one file: `~/Library/Application Support/Appano/appano.db` on the Mac, `%APPDATA%\Appano\appano.db` on Windows. Keys are in the system keychain, never in that file.

| Connector | Reads | You need |
|---|---|---|
| App Store Connect | versions and review state, phased release, reviews and replies, daily downloads | an API key (.p8), key ID, issuer ID; the vendor number for downloads |
| Google Play | versions and review state, reviews of the last week, daily downloads (3 to 7 days late) | a service account file (JSON), the package name; the report address and the permission "View app information" for downloads |

## The release card

Every version gets a card: downloads in the same number of whole days before and after, how many phones moved to it, the reviews it brought, and what else came out in those days. The card never claims that the version was the reason. You can copy it as a picture, with or without the numbers.

## Since you last looked

The first page starts with what came while you were away: downloads with the days they belong to (stores are late, Appano does not pretend they are from today), versions that moved, new reviews, reviews whose stars or words changed, and small firsts such as the first download from a country or the hundredth one.

## Try a connector with your own keys

Node 24 or newer:

```bash
node tools/try.ts google-play serviceAccount=@/path/account.json packageName=com.example.app
```

It prints a short summary and stores nothing.

## Write a connector

One file in `src/connectors/` and one line in `index.ts`. The contract is in `src/core/types.ts`. Three rules, all checked by tests:

1. A connector never sees a secret. It asks for an address, Appano signs the request.
2. It can only read (GET), over https, from the hosts it lists.
3. It uses web standards only: no Node, no DOM.

```bash
npm test               # connectors, database, pages
npm run test:native    # the native door: signing, hosts, keychain rules
```

## How it is built

`src/core` and `src/connectors` decide what to ask and what it means. `src/window` draws it. `src/desk` connects them to a database and a door to the network: `shell.ts` talks to the native side in `src-tauri` (Rust, [Tauri](https://tauri.app)), `node.ts` does the same for the local server and the tests. Secrets stay on the native side.

While the iPhone app is closed, the same TypeScript runs without a page in Apple's JavaScript engine (`src/desk/alone.ts`, `src-tauri/src/alone.rs`, `src-tauri/src/wake.rs`).

## Who made it

[Ayberk Bağlan](https://github.com/yulewiz), together with [Claude](https://github.com/claude) (Anthropic) and [GPT](https://github.com/codex) (OpenAI). Appano is not connected to Apple or Google. App Store is a trademark of Apple, Google Play is a trademark of Google.

## License

[MIT](LICENSE). The font is [Overpass](https://github.com/RedHatOfficial/Overpass), under the SIL Open Font License.
