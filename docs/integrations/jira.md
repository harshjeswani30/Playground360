# Jira

Projects, issues and sprints.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach an issue link | /browse/PROJ-42 resolves to an issue card |
| Open in Jira | The real issue, in the user's own session |
| Cloud host detection | Any *.atlassian.net hostname |

## What is not supported

| Capability | Why |
|---|---|
| Project boards | Boards are a separate Agile API surface |
| Issue activity in the timeline | Needs webhooks |
| Any embed | Atlassian publishes no third-party editor embed. |

## OAuth setup (for when the adapter ships)

Create an app at [developer.atlassian.com](https://developer.atlassian.com/console/myapps/). Callback URL: {APP_URL}/api/integrations/jira/callback. Atlassian uses OAuth 2.0 (3LO) and requires the app to be distributed, or installed per-site for private use.

## Environment

```bash
JIRA_CLIENT_ID=
JIRA_CLIENT_SECRET=
```

## Known limitations

- Jira Cloud and Jira Server/Data Center use different auth entirely (OAuth 2.0 versus personal access tokens). This integration targets Cloud.
- Atlassian webhooks sign with a shared secret but give no retry guarantee, so delivery must be treated as best-effort.
- Rate limits are per-tenant and shared across every app that tenant has installed.

## References

- [Jira Cloud REST API v3](https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/)
- [OAuth 2.0 (3LO)](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/)
