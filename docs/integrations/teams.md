# Microsoft Teams

Teams, channels and meetings, through Microsoft Graph.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a channel link | teams.microsoft.com/l/channel/{id} resolves to a channel card |
| Open in Teams | The real client, web or desktop |

## What is not supported

| Capability | Why |
|---|---|
| Read channels or messages | Graph exposes these, but the adapter is not wired up |
| Create meetings | Same adapter |
| Any embed | Teams publishes no third-party embed. |

## OAuth setup (for when the adapter ships)

Reuses the Microsoft 365 app registration. Add ChannelMessage.Read.All and OnlineMeetings.ReadWrite to it, and use a tenant-specific authority if the deployment serves a single organisation.

## Environment

```bash
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
```

## Known limitations

- Channel message APIs are protected and require admin consent plus, for some payloads, a protection-API approval from Microsoft.
- Teams deep links differ between the web and desktop clients; the canonical https://teams.microsoft.com/l/... form handles both.

## References

- [Microsoft Teams API overview](https://learn.microsoft.com/en-us/graph/api/resources/teams-api-overview)
