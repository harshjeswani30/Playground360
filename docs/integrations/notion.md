# Notion

Pages and databases.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a page link | 32-character page ids are extracted from any Notion URL shape |
| Open in Notion | The real workspace |

## What is not supported

| Capability | Why |
|---|---|
| Embed pages | Notion publishes no third-party editor embed. |
| Read page content | The API supports it; the adapter is not wired up |
| Search | Same adapter |

## OAuth setup (for when the adapter ships)

Create a public integration at [notion.so/my-integrations](https://www.notion.so/my-integrations). Redirect URI: {APP_URL}/api/integrations/notion/callback.

## Environment

```bash
NOTION_CLIENT_ID=
NOTION_CLIENT_SECRET=
```

## Known limitations

- A Notion integration sees **only the pages explicitly shared with it**. Connecting an account does not grant access to a whole workspace, which is easy to mistake for a broken integration.
- Notion URLs contain the page title before the id and often a ?v= parameter; both are stripped when extracting the resource id.

## References

- [Notion API](https://developers.notion.com/reference/intro)
- [Authorization](https://developers.notion.com/docs/authorization)
