# Appano

Every app you ship, on one board: which version is in review, how many people downloaded it, what they wrote, and what changed after your last release.

Appano is a desktop app (Mac and Windows). It is open source, it has no account and no server of its own: your keys stay in your computer's keychain and your numbers stay in a file on your disk.

**Status: early.** The connectors, the database and the first five pages work on your own data. The installable app is not there yet: for now a local server opens the window in your browser.

```bash
npm install
npm run demo    # made up apps, no key needed
npm start       # your own apps: http://127.0.0.1:4517
```

`npm start` keeps typed keys in the macOS keychain. The database is one file in `~/Library/Application Support/Appano`.

| Connector | Reads | You need |
|---|---|---|
| App Store Connect | versions and review state, phased release, reviews and replies, daily downloads | an API key (.p8), key ID, issuer ID; the vendor number for downloads |
| Google Play | versions and review state, reviews of the last week, daily downloads (3 to 7 days late) | a service account file (JSON), the package name; the report address and the permission "View app information" for downloads |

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
npm test
```

## License

MIT
