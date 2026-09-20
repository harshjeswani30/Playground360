# Integrations

The Playground works with the applications people already use. It does not
rebuild them.

This directory records, per provider, exactly what is supported, what the
vendor does not permit, and what an administrator has to configure. It is
written to be checkable rather than reassuring: every "supported" claim names
the API it uses, and every "not supported" claim names the restriction that
causes it.

---

## The one thing to understand first

Every provider in this list falls into one of two kinds, and the difference
matters more than any individual row in the capability matrix.

### 1. Full adapters — Microsoft 365 and Google Workspace

These have a real OAuth connection and a real API integration. When you create
a spreadsheet here, a genuine Google Sheet or Excel workbook appears in your
own account, and opening it hands you to the real editor.

**Their editors cannot be embedded inside the Playground, and we do not try.**

- **Microsoft** only permits a third party to host the Office for the web
  editor through the [WOPI protocol][wopi], and WOPI is gated behind the
  [Cloud Storage Partner Program][cspp] — which Microsoft describes as being
  "for independent software vendors whose business is cloud storage. It's not
  open to Microsoft 365 customers directly." The alternative,
  [SharePoint Embedded][spe], does give an application real Office
  co-authoring, but it requires the customer's own Microsoft 365 tenant, an
  Azure subscription with metered billing, and an app registration. Neither is
  available to this deployment out of the box, so the Playground opens the real
  Word, Excel and PowerPoint instead of imitating them.
- **Google** serves its Docs, Sheets and Slides editors with framing
  restrictions, and publishes no API that lifts them. There is no supported way
  to put the Google editor in a third-party frame, so we do not put it there.

[wopi]: https://learn.microsoft.com/en-us/microsoft-365/cloud-storage-partner-program/online/
[cspp]: https://developer.microsoft.com/office/cloud-storage-partner-program
[spe]: https://learn.microsoft.com/en-us/sharepoint/dev/embedded/overview

### 2. Link providers — everything else

Canva, Figma, Adobe, Autodesk, GitHub, Slack, Teams, Zoom, Notion, Jira,
Trello, Asana, Box and Dropbox work by **link attachment**. Paste a URL into a
playground and it becomes a first-class card: provider name, provider colour,
the resource type, and an Open action that goes to the real thing. Where the
vendor publishes an embeddable view — Figma's embed endpoint, Canva's read-only
design view — the card previews inline instead.

These have no Connect button, because no OAuth adapter has shipped for them
yet. A button that led nowhere would be worse than its absence, so the
marketplace says "Available through links" and means exactly that.

---

## Supported / not supported, at a glance

`✓` supported through the vendor's official API · `✕` the vendor does not
permit it · `—` not implemented in this deployment

| Provider | Create real files | Browse / search | Inline preview | Editor embedded | Open externally |
|---|---|---|---|---|---|
| **Microsoft 365** | ✓ Word, Excel, PowerPoint | ✓ Graph | ✓ read-only | ✕ WOPI-gated | ✓ Office for the web |
| **Google Workspace** | ✓ Docs, Sheets, Slides | ✓ Drive | ✓ `/preview` | ✕ framing blocked | ✓ Google Drive |
| **Canva** | — | — | ✓ read-only view | ✕ | ✓ |
| **Adobe** | — | — | ✓ PDF Embed API | ✕ no CC editor embed | ✓ |
| **Figma** | — | — | ✓ official embed | ✕ | ✓ |
| **Autodesk** | — | — | ✓ APS Viewer | ✕ requires translation | ✓ |
| **GitHub** | — | — | ✕ none published | ✕ | ✓ |
| **Slack** | — | — | ✕ none published | ✕ | ✓ |
| **Microsoft Teams** | — | — | ✕ none published | ✕ | ✓ |
| **Zoom** | — | — | ✓ Meeting SDK | ✓ Meeting SDK | ✓ |
| **Notion** | — | — | ✕ none published | ✕ | ✓ |
| **Jira** | — | — | ✕ none published | ✕ | ✓ |
| **Trello** | — | — | ✕ none published | ✕ | ✓ |
| **Asana** | — | — | ✕ none published | ✕ | ✓ |
| **Box** | — | — | ✓ Box Embed | ✓ Box Embed | ✓ |
| **Dropbox** | — | — | ✓ Embedder | ✕ | ✓ |

Only **Zoom** and **Box** publish an embeddable surface that supports editing
in a third-party frame. That is a fact about those two vendors, not a
preference of this one.

---

## Configuration

### Encryption key (required for any connection)

Tokens are sealed with AES-256-GCM before they are stored. The key is derived
from `INTEGRATION_ENCRYPTION_KEY`, falling back to `AUTH_SECRET` so a
deployment cannot silently run unencrypted:

```bash
# Recommended: a dedicated key, so rotating the session secret does not
# invalidate every stored integration token.
INTEGRATION_ENCRYPTION_KEY=$(openssl rand -base64 48)
```

### Per provider

| Provider | Environment variables | Redirect URI to register |
|---|---|---|
| Microsoft 365 | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | `{APP_URL}/api/integrations/microsoft/callback` |
| Google Workspace | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `{APP_URL}/api/integrations/google/callback` |

The redirect URI is matched byte-for-byte by both vendors. A trailing slash, a
different port, or `http` versus `https` is the single most common cause of an
OAuth failure that looks like a provider outage.

Google's `drive.metadata.readonly` scope is classified as **restricted**, which
means a production deployment must complete Google's OAuth verification before
users outside the test allow-list can browse their Drive. `drive.file` — used
for everything this app creates — is not restricted.

---

## Security model

Effective access is the **intersection** of the two permission systems, never
the union:

```
Playground permission  AND  Provider permission
```

A user with `integration:resource:add` in a playground who has read-only access
to a document in Google Drive gets read-only access. The Playground permission
is an additional layer, never a bypass (§58).

Concretely, in this codebase:

- Tokens are sealed at rest and opened only immediately before a provider call.
  `listConnections` selects columns explicitly and never asks for them.
- The OAuth `state` is sealed and carries a nonce, the user id, and an expiry.
  A forged or expired state is rejected before any code exchange, which is what
  prevents an attacker binding their account to someone else's session.
- PKCE is used wherever the provider supports it. The verifier round-trips
  through the browser inside the encrypted state, never in the clear.
- A workspace administrator can disable a provider workspace-wide; the check
  runs before a token is decrypted.
- Activity is recorded only for what the provider actually reported. There is
  no inference from a changed timestamp, and no scraping: a pasted URL is
  classified by hostname, and its page is never fetched.

---

## Adding a provider

1. Write an adapter in `packages/integrations/src/providers/<id>.ts`
   implementing `IntegrationDefinition`. Declare only capabilities the vendor's
   published documentation supports — the marketplace renders anything else as
   explicitly unavailable.
2. Register it in `registerBuiltInIntegrations()`.
3. Add whatever environment keys it needs to `.env.example` and to
   `requiredEnv` on the definition, so an unconfigured deployment shows
   *which* variables are missing rather than a dead Connect button.
4. Add a `<id>.md` to this directory with the vendor's restrictions and a link
   to the documentation each claim came from.
5. Extend `tests/registry.test.ts` — in particular, assert that the provider
   does not claim `EMBED_EDIT` unless its vendor genuinely publishes an
   embeddable editor.

For a provider that is link-only, add it to `CATALOGUE` in
`packages/integrations/src/catalogue.ts` instead. That gets it into the
marketplace, the URL classifier and the resource card without pretending an
API integration exists.
