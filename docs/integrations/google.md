# Google Workspace

Docs, Sheets, Slides and Drive, through the Google Drive API.

## What is supported

| Capability | How |
|---|---|
| Sign in | Google OAuth 2.0, authorization code + PKCE |
| Create a native Google Doc | `POST /drive/v3/files` with `mimeType: application/vnd.google-apps.document` |
| Create a native Google Sheet | Same, with `application/vnd.google-apps.spreadsheet` |
| Create native Google Slides | Same, with `application/vnd.google-apps.presentation` |
| Create a folder | Same, with `application/vnd.google-apps.folder` |
| Browse | `GET /drive/v3/files` with `'<folderId>' in parents` |
| Search | `fullText contains '…'`, which searches content as well as names |
| Read metadata | `GET /drive/v3/files/{id}` |
| Open in the real editor | The `webViewLink` Google returns |
| Trash a file | `PATCH /drive/v3/files/{id}` with `{trashed: true}` |
| Inline read-only preview | `https://drive.google.com/file/d/{id}/preview` |
| Disconnect | `POST https://oauth2.googleapis.com/revoke` |

Creating a Google Doc is a **metadata-only** `files.create` — no upload and no
conversion step. Google creates the document in its own format, which is why
the returned `webViewLink` opens the real editor.

## What is **not** supported

### The Google editor cannot be embedded

Google serves the Docs, Sheets and Slides editors with framing restrictions and
publishes no API that lifts them. An `iframe` pointed at a Google editor
renders blank.

The one exception Google does publish is the **`/preview` endpoint**, which is
designed for embedding and renders read-only. That is what the Playground uses
when you press *Show preview* on a Google card: a real preview, labelled as
read-only, with editing left where it belongs.

We do **not**:

- frame `docs.google.com/document/d/…/edit`;
- proxy the editor to strip its headers;
- ship a "Google Docs editor" of our own.

The `/preview` embed is also how an uploaded `.docx` or `.pdf` stored in Drive
gets previewed — the endpoint works for any file id, not only native Google
files.

## OAuth setup

1. [Google Cloud Console][console] → create or select a project.
2. *APIs & Services* → *Library* → enable the **Google Drive API**.
3. *OAuth consent screen*: configure it, and add every account that will
   connect while the app is in **Testing** as a test user. An unverified app in
   testing mode refuses anyone not on that list.
4. *Credentials* → *Create credentials* → *OAuth client ID* → **Web
   application**.
5. Authorized redirect URI:
   ```
   {APP_URL}/api/integrations/google/callback
   ```
6. Copy the client id and client secret.

[console]: https://console.cloud.google.com/

## Environment

```bash
GOOGLE_CLIENT_ID=…apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=…
```

`AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` are accepted as fallbacks, because the
sign-in provider already uses those names in this deployment.

## Scopes we request, and why

| Scope | Why it is needed | Restricted? |
|---|---|---|
| `openid`, `email`, `profile` | To label the connection with the account that authorized it. | no |
| `drive.file` | Create and manage the files this application creates. | no |
| `drive.metadata.readonly` | Browse and search the user's Drive so an existing file can be attached. | **yes** |

### The restricted-scope consequence

`drive.metadata.readonly` is a **restricted scope**. For production use outside
a test allow-list, Google requires the application to complete OAuth
verification, which includes a security assessment. This is a real deployment
requirement, not a formality, and it is the reason the scope is declared in
`AuthConfiguration.restrictedScopes` — so it surfaces in the code and in this
document rather than being discovered during review.

`drive.file` is not restricted and is sufficient for everything this
integration *creates*. A deployment that wants to avoid verification entirely
can drop `drive.metadata.readonly`; the cost is that *Attach an existing file*
can no longer browse the Drive, though pasting a link still works.

## The `access_type=offline` parameter

The authorization request sets `access_type=offline` and
`include_granted_scopes=true`. Without `offline`, Google issues a one-hour
access token and **no refresh token**, and the connection would expire silently
an hour after it was made.

Google returns the refresh token only on the first consent for a given client
and account. The vault handles this: a refresh that comes back without a new
refresh token keeps the existing one rather than overwriting it with null.

## Webhooks

**Not implemented.** Drive push notifications require a Google Cloud Pub/Sub
topic and a `watch` channel that must be renewed before it expires. The
activity system is ready for them — see the inbound webhook architecture in
`packages/integrations/src/types.ts` — but no channel is registered, so
**Google activity shown in the Playground is limited to actions taken through
the Playground itself.**

## Known limitations

- **Quota is per project, not per user.** Drive API default quota is
  12,000 queries per minute per project. Browsing is paged and never fetches
  the whole Drive, but a large deployment should request an increase.
- **`fullText` search does not index every file type.** PDFs and images are not
  full-text indexed by Drive; they match on name only.
- **Shared drives** need `supportsAllDrives=true`, which this adapter sends, but
  a user still needs the drive-level permission to see the content.
- **Deleting trashes rather than destroys.** Removing a file from the Playground
  never deletes it upstream at all; `deleteResource` trashes, and only when a
  user explicitly asks for that as a separate action.

## References

- [Drive API: files.create](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/create)
- [Drive API: search for files and folders](https://developers.google.com/workspace/drive/api/guides/search-files)
- [OAuth 2.0 for web server applications](https://developers.google.com/identity/protocols/oauth2/web-server)
- [OAuth app verification](https://support.google.com/cloud/answer/9110914)
- [Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
