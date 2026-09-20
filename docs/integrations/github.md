# GitHub

Repositories, pull requests, issues and commit activity.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a repository link | github.com/{owner}/{repo} resolves to a repository card |
| Pull request and issue typing | /pull/{n} and /issues/{n} paths resolve to the right card type |
| Canonical URLs | A resource id like acme/app rebuilds to https://github.com/acme/app |
| Open on GitHub | The real repository, in the user's own session |

## What is not supported

| Capability | Why |
|---|---|
| Repo metadata on the card | Open issues, stars and languages need the REST API — the adapter is not wired up |
| Commit and PR activity in the timeline | Needs the API plus webhooks |
| Any editor embed | GitHub publishes none, and none is wanted. |

## OAuth setup (for when the adapter ships)

Create a GitHub App or OAuth App at [github.com/settings/developers](https://github.com/settings/developers). Callback URL: {APP_URL}/api/integrations/github/callback. GitHub Apps are preferred for organisation installs because their permissions are per-repository and can be scoped far more tightly than an OAuth App’s.

## Environment

```bash
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
```

## Known limitations

- Rate limits are per installation for GitHub Apps and per user for OAuth Apps — 5,000 requests per hour in both cases.
- GitHub webhooks need a shared secret and X-Hub-Signature-256 verification. The verification hook exists in the integration contract; no subscription is registered yet.

## References

- [GitHub REST API](https://docs.github.com/en/rest)
- [Validating webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
