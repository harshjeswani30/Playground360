# Trello

Boards, lists and cards.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a board or card link | /b/{id} and /c/{id} paths resolve |
| Open on Trello | The real board |

## What is not supported

| Capability | Why |
|---|---|
| Card and board data on the card | Needs the REST API adapter |
| Any embed | Trello publishes no third-party embed. |

## OAuth setup (for when the adapter ships)

Trello uses OAuth 1.0a, not OAuth 2.0. The generic adapter in packages/integrations/src/oauth.ts implements the authorization-code flow and would need a companion for OAuth 1.0a’s request-token exchange before this provider can be connected.

## Environment

```bash
TRELLO_API_KEY=
TRELLO_API_SECRET=
```

## Known limitations

- **OAuth 1.0a is a blocker** for the current adapter shape. It is called out here rather than discovered later.
- Trello tokens do not expire, which makes revocation the only way to end access — the disconnect path matters more here than for providers with short-lived tokens.

## References

- [Trello REST API](https://developer.atlassian.com/cloud/trello/rest/)
- [Trello authorization](https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/)
