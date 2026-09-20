# Zoom

Meetings, joined from the Playground.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a meeting link | Join URLs (/j/{id}) and webinar URLs (/wc/join/{id}) resolve |
| Open in Zoom | The real meeting, in the desktop or web client |

## What is not supported

| Capability | Why |
|---|---|
| Embed a meeting | Zoom publishes an official embeddable Meeting SDK — one of only two providers here that do — but the adapter is not wired up |
| Create meetings | Needs the Zoom API adapter |

## OAuth setup (for when the adapter ships)

Create a General App at [marketplace.zoom.us](https://marketplace.zoom.us/develop/create). Redirect URL: {APP_URL}/api/integrations/zoom/callback. The Meeting SDK needs a separate SDK key and secret from the OAuth client.

## Environment

```bash
ZOOM_CLIENT_ID=
ZOOM_CLIENT_SECRET=
```

## Known limitations

- The Meeting SDK requires a signature generated server-side per meeting. The client secret must never reach the browser — the signature endpoint is the whole point of the design.
- Embedding a meeting silently would be wrong. Joining a call must stay an explicit action the participant takes.
- Zoom requires the app to complete its review process before external accounts can authorize it.

## References

- [Zoom Meeting SDK for web](https://developers.zoom.us/docs/meeting-sdk/web/)
- [Zoom OAuth](https://developers.zoom.us/docs/integrations/oauth/)
