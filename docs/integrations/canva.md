# Canva

Designs, assets and comment threads.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a design link | The provider is identified from the hostname and a card is created |
| Inline read-only view | https://www.canva.com/design/{id}/view?embed |
| Open in Canva | The canonical design URL |
| Resource typing | A /design/... path resolves to a design card |

## What is not supported

| Capability | Why |
|---|---|
| Create designs from here | The Canva Connect API is not wired up yet |
| Browse your designs | Needs an OAuth adapter |
| Read or post comments | Feeds into the same adapter |
| Embed the Canva editor | Canva publishes no third-party editor embed — only the read-only view above. |

## OAuth setup (for when the adapter ships)

Canva Connect APIs use OAuth 2.0 with PKCE. Register an integration in the [Canva Developer Portal](https://www.canva.dev/docs/connect/) and set the redirect URI to {APP_URL}/api/integrations/canva/callback.

## Environment

```bash
CANVA_CLIENT_ID=
CANVA_CLIENT_SECRET=
```

## Known limitations

- The embed URL only resolves for designs the viewer already has access to; a private design shows a Canva sign-in prompt inside the frame.
- Canva's export API is asynchronous — an export job is polled until it completes. Any future export feature has to account for that latency rather than appearing to hang.

## References

- [Canva Connect APIs](https://www.canva.dev/docs/connect/)
- [Canva Apps SDK](https://www.canva.dev/docs/apps/)
