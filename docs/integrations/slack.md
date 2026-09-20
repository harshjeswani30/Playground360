# Slack

Channels and messages.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a channel or message link | Archive paths resolve to a channel card |
| Open in Slack | The real workspace |

## What is not supported

| Capability | Why |
|---|---|
| Post Playground events to a channel | Needs a Slack app with an incoming webhook or the chat:write scope |
| Read channels | Needs the Web API adapter |
| Any embed | Slack publishes no embeddable surface; it is a notification destination and a deep-link target. |

## OAuth setup (for when the adapter ships)

Create an app at [api.slack.com/apps](https://api.slack.com/apps). Redirect URL: {APP_URL}/api/integrations/slack/callback. Request only the scopes the notification feature needs — chat:write and channels:read cover it.

## Environment

```bash
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
```

## Known limitations

- Posting to a channel requires the bot to be invited to it. There is no scope that grants posting without an invite.
- Slack rotates signing secrets; webhook verification must read the current secret rather than caching it indefinitely.

## References

- [Slack API](https://api.slack.com/docs)
- [Verifying requests from Slack](https://api.slack.com/authentication/verifying-requests-from-slack)
