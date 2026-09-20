# Adobe Creative Cloud

Photoshop, Illustrator, Acrobat and PDFs.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a document link | Adobe hostnames are recognised from the URL |
| Inline PDF preview | The Adobe PDF Embed API renders PDFs read-only in a frame |
| Open in Adobe | Hands off to the real application or the web viewer |

## What is not supported

| Capability | Why |
|---|---|
| Embed Photoshop, Illustrator or Premiere | Adobe publishes no browser editor for any Creative Cloud desktop application. UXP and the plugin SDKs run *inside* Adobe applications; they do not expose one to a third party. |
| Create files | Needs an OAuth adapter against the Creative Cloud APIs |
| Browse your cloud documents | Same adapter |

## OAuth setup (for when the adapter ships)

Adobe uses OAuth 2.0. Create a project in the [Adobe Developer Console](https://developer.adobe.com/console) and add the redirect URI {APP_URL}/api/integrations/adobe/callback. The PDF Embed API additionally needs a client id embedded in the viewer page — a separate credential from the OAuth client.

## Environment

```bash
ADOBE_CLIENT_ID=
ADOBE_CLIENT_SECRET=
```

## Known limitations

- The correct workflow for a Photoshop or Illustrator file is a resource card that opens the real application. Anything else would be a clone.
- The PDF Embed API is free but requires an API key and has a monthly view quota.

## References

- [Adobe PDF Embed API](https://developer.adobe.com/document-services/docs/overview/pdf-embed-api/)
- [Adobe Developer Console](https://developer.adobe.com/console)
