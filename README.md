# Appano

Every app you ship, on one board: which version is in review, how many people downloaded it, what they wrote, and what changed after your last release.

Appano is a desktop app (Mac and Windows). It is open source, it has no account and no server of its own: your keys stay in your computer's keychain and your numbers stay in a file on your disk.

**Status: early.** The connectors below read real data. The window you will click on is a draft: open `docs/draft.html`.

| Connector | Reads | You need |
|---|---|---|
| App Store Connect | versions and review state, phased release, reviews and replies, daily downloads | an API key (.p8), key ID, issuer ID; the vendor number for downloads |
| Google Play | versions and review state, reviews of the last week | a service account file (JSON), the package name |

## Try a connector with your own keys

Node 24 or newer, nothing to install:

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
