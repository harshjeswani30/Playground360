# Asana

Projects, tasks and assignees.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a project or task link | Numeric ids are extracted from any Asana URL shape |
| Open in Asana | The real project |

## What is not supported

| Capability | Why |
|---|---|
| Task activity in the timeline | Needs the API plus webhooks |
| Any embed | Asana publishes no third-party embed. |

## OAuth setup (for when the adapter ships)

Create an app in the [Asana developer console](https://app.asana.com/0/my-apps). Redirect URI: {APP_URL}/api/integrations/asana/callback.

## Environment

```bash
ASANA_CLIENT_ID=
ASANA_CLIENT_SECRET=
```

## Known limitations

- Webhooks in Asana must be registered per resource, and each registration performs a handshake that requires echoing an X-Hook-Secret header. Registration also has to be retried, because Asana can reject a first attempt while a resource is still being indexed.
- Rate limits are per-token and cost-weighted rather than a flat request count.

## References

- [Asana API reference](https://developers.asana.com/reference/rest-api-reference)
- [Asana webhooks](https://developers.asana.com/docs/webhooks-guide)
