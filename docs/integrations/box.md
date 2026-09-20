# Box

Files and folders, with comments.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a file or folder link | /file/{id}, /folder/{id} and /s/{id} paths resolve |
| Open in Box | The real application |

## What is not supported

| Capability | Why |
|---|---|
| Preview and edit | Box Embed supports both — Box is one of only two providers here with an embeddable editor — but the adapter is not wired up |
| Browse and search | Needs the API adapter |

## OAuth setup (for when the adapter ships)

Create a Custom App in the [Box Developer Console](https://app.box.com/developers/console) with Standard OAuth 2.0 and the redirect URI {APP_URL}/api/integrations/box/callback.

## Environment

```bash
BOX_CLIENT_ID=
BOX_CLIENT_SECRET=
```

## Known limitations

- Box Embed uses a separate, JWT-based token exchange — the OAuth access token is not what the embed consumes. The server must mint a scoped embed token per resource.
- Box enforces a strict distinction between the user token and the enterprise token; mixing them in one code path is a common source of 403s.

## References

- [Box API reference](https://developer.box.com/reference/)
- [Box Embed](https://developer.box.com/guides/embed/)
