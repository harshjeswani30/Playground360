# Microsoft 365

Word, Excel, PowerPoint, OneDrive and SharePoint, through Microsoft Graph.

## What is supported

| Capability | How |
|---|---|
| Sign in | Microsoft identity platform, authorization code + PKCE |
| Create Word / Excel / PowerPoint files | `PUT /me/drive/root:/{name}:/content` with real OOXML bytes |
| Browse files and folders | `GET /me/drive/root/children`, paged |
| Search | `GET /me/drive/root/search(q='…')` |
| Read file metadata | `GET /me/drive/items/{id}` |
| Open in the real editor | The `webUrl` Graph returns, which opens Office for the web |
| Delete | `DELETE /me/drive/items/{id}` |
| Read-only preview | Office for the web renders one, but see the restriction below |

## What is **not** supported

### The Office editor cannot be embedded

This is the important limitation, and it is a licensing restriction rather than
a technical one we chose not to work around.

Microsoft permits a third party to host the Office for the web editor only
through **[WOPI][wopi]**, and WOPI requires membership of the
**[Cloud Storage Partner Program][cspp]**. Microsoft's own documentation states
that programme "is for independent software vendors whose business is cloud
storage. It's not open to Microsoft 365 customers directly."

The other sanctioned route is **[SharePoint Embedded][spe]**, which genuinely
does provide Office co-authoring inside an application. It requires all of:

- the customer's own Microsoft 365 tenant,
- an Azure subscription with pay-as-you-go metered billing for the container,
- an Entra app registration with `FileStorageContainer.Selected` and the
  container-type permissions,
- a File Storage Container provisioned per tenant.

If this deployment is given those, embedding Office becomes possible without
any change to the shape of the integration. Until then, the Open action hands
the user to Office for the web, which is the closest officially supported
workflow.

We do **not**:

- frame `view.officeapps.live.com` — it is view-only and requires the file to
  be publicly reachable, which is not what a user's OneDrive file is;
- reverse-engineer the Office editor URLs;
- ship a "Word editor" of our own.

[wopi]: https://learn.microsoft.com/en-us/microsoft-365/cloud-storage-partner-program/online/
[cspp]: https://developer.microsoft.com/office/cloud-storage-partner-program
[spe]: https://learn.microsoft.com/en-us/sharepoint/dev/embedded/overview

## OAuth setup

1. Register an application in the [Entra admin centre][entra] → *App
   registrations* → *New registration*.
2. Supported account types: *Accounts in any organizational directory and
   personal Microsoft accounts* (this deployment uses the `common` authority).
3. Redirect URI, type **Web**:
   ```
   {APP_URL}/api/integrations/microsoft/callback
   ```
4. Certificates & secrets → *New client secret*. Copy the **value**, not the
   secret id.
5. API permissions → Microsoft Graph → **Delegated**: `Files.ReadWrite`,
   `User.Read`, `offline_access`. These are requested at consent time, so the
   permission list here only needs to be a superset.

[entra]: https://entra.microsoft.com/

## Environment

```bash
MICROSOFT_CLIENT_ID=00000000-0000-0000-0000-000000000000
MICROSOFT_CLIENT_SECRET=…
```

Both are required. An unconfigured deployment still lists Microsoft 365 in the
marketplace, marked *Not configured*, naming these two variables — an
administrator should be able to see what is missing without reading source.

## Scopes we request, and why

| Scope | Why it is needed |
|---|---|
| `offline_access` | Without it Microsoft issues a one-hour token and no refresh token, and the connection would expire silently. |
| `User.Read` | To label the connection with the account that authorized it. |
| `Files.ReadWrite` | Creating, listing and deleting the user's own files. |

`Files.ReadWrite` is deliberately the least-privileged write scope. It grants
access to the signed-in user's own OneDrive only — it is not
`Files.ReadWrite.All`, which would include every drive the user can see, and it
is not `Sites.ReadWrite.All`.

## How a Word document gets created

Graph has no "create an empty document" endpoint. Creating a `.docx` means
uploading valid `.docx` bytes, so `packages/integrations/src/ooxml.ts`
generates a real OPC package — `[Content_Types].xml`, `_rels/.rels`,
`word/document.xml` and a styles part — and uploads it with:

```
PUT https://graph.microsoft.com/v1.0/me/drive/root:/Report.docx:/content
```

The result opens in Word on the web with no conversion step, because it was
never anything other than a Word file.

The same module writes `.xlsx` (a sheet with seed rows, using inline strings so
the package needs no shared-strings part) and `.pptx` (a title slide, which
needs the full slide-master → slide-layout → slide chain and a theme, because
PowerPoint has no shorter valid form).

Simple upload is used rather than a resumable upload session: sessions exist
for files up to 250 GB and everything generated here is a few kilobytes.

## Webhooks

**Not implemented.** Graph change notifications require a publicly reachable
HTTPS endpoint and a subscription lifecycle (`validationToken` echo,
`clientState` verification, renewal before expiry). The activity system is
ready for them — `IntegrationWebhookEvent` stores deliveries with the
provider's event id as a unique key for idempotency, and
`packages/integrations/src/events.ts` normalises payloads — but no subscription
is registered yet, so **Microsoft activity shown in the Playground is limited
to actions taken through the Playground itself.** Nothing is inferred from a
changed file timestamp.

## Known limitations

- **OneDrive for Business and personal accounts behave differently** in a few
  places (`description` is personal-only, `deferCommit` semantics differ). This
  adapter uses calls that work on both.
- **Sensitivity-labelled files** cannot be replaced with app-only
  authentication. This integration is delegated throughout, so it is unaffected.
- **SharePoint sites** are not browsed. `Files.ReadWrite` reaches the user's own
  drive; listing site libraries would need `Sites.Read.All` and a site picker.
- **Office for the web requires the user to be signed into Microsoft** in the
  same browser. Opening a document in a private window will ask them to sign in.

## References

- [driveItem resource](https://learn.microsoft.com/en-us/graph/api/resources/driveitem)
- [Upload bytes to an upload session](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession)
- [Microsoft identity platform: authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)
- [WOPI integration](https://learn.microsoft.com/en-us/microsoft-365/cloud-storage-partner-program/online/)
- [SharePoint Embedded](https://learn.microsoft.com/en-us/sharepoint/dev/embedded/overview)
