# Dropbox

Files and folders.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a file link | Shared-link URLs (/scl/fi/...) resolve |
| Open in Dropbox | The real application |

## What is not supported

| Capability | Why |
|---|---|
| Inline preview | The Dropbox Embedder exists and is documented, but the adapter is not wired up |
| Browse and search | Needs the API adapter |
| Edit anything | Dropbox is storage; there is no editor to embed, and none is wanted. |

## OAuth setup (for when the adapter ships)

Create an app at [dropbox.com/developers/apps](https://www.dropbox.com/developers/apps) with Scoped access and the redirect URI {APP_URL}/api/integrations/dropbox/callback.

## Environment

```bash
DROPBOX_CLIENT_ID=
DROPBOX_CLIENT_SECRET=
```

## Known limitations

- Dropbox uses PKCE with **no client secret** for mobile and desktop clients. The web flow used here does take a secret, but the same app registration has to allow both.
- Shared-link URLs and API paths are different namespaces: an /scl/fi/... URL does not directly yield an API file id, so a link resource and an API resource for the same file are not interchangeable without a lookup.

## References

- [Dropbox HTTP API](https://www.dropbox.com/developers/documentation/http/overview)
- [Dropbox Embedder](https://www.dropbox.com/developers/embedder)
