# Figma

Design files and prototypes, with comments.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a design link | /file/, /design/, /board/, /proto/ and /slides/ paths all resolve |
| Inline embed | Figma's documented embed endpoint: https://www.figma.com/embed?embed_host=... |
| Open in Figma | The canonical file URL |

## What is not supported

| Capability | Why |
|---|---|
| Create files | The Figma REST API can read and comment on files but cannot create them |
| Read comments inline | The API supports it; the adapter is not wired up |
| Edit in the frame | The embed is view-only by design — Figma keeps editing inside Figma. |

## OAuth setup (for when the adapter ships)

Figma supports OAuth 2.0 and personal access tokens. Register an app at [figma.com/developers/apps](https://www.figma.com/developers/apps) and set the redirect URI to {APP_URL}/api/integrations/figma/callback.

## Environment

```bash
FIGMA_CLIENT_ID=
FIGMA_CLIENT_SECRET=
```

## Known limitations

- The embed endpoint requires the file to be accessible to whoever is viewing it — a private file shows a Figma sign-in prompt inside the frame.
- Figma webhooks exist but require event-passed verification. The inbound webhook architecture supports that; no subscription registers yet.

## References

- [Figma Embed](https://www.figma.com/developers/embed)
- [Figma REST API](https://www.figma.com/developers/api)
