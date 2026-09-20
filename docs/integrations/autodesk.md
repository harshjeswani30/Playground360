# Autodesk

DWG drawings and 3D models through Autodesk Platform Services.

> **Status: link-only.** There is no OAuth adapter for this provider yet, so the
> marketplace shows no Connect button. What works today is link attachment, and it
> works exactly as described below.

## What works today

| Capability | How |
|---|---|
| Attach a model or drawing link | Autodesk hostnames are recognised |
| Open in Autodesk | The real viewer or desktop application |
| Resource typing | .dwg, .dxf, .rvt and .ifc paths resolve to a 3D model card |

## What is not supported

| Capability | Why |
|---|---|
| Real AutoCAD editing | There is no browser AutoCAD for a third party to embed. |
| APS Viewer embedding | The viewer is embeddable, but only for a model uploaded through the Model Derivative service and translated to SVF. That is a multi-step pipeline, not a link. |
| Model metadata | Needs the Model Derivative adapter |

## OAuth setup (for when the adapter ships)

Autodesk Platform Services uses a three-legged OAuth 2.0 flow. Create an app at [aps.autodesk.com](https://aps.autodesk.com/developer/overview) with the redirect URI {APP_URL}/api/integrations/autodesk/callback.

## Environment

```bash
AUTODESK_CLIENT_ID=
AUTODESK_CLIENT_SECRET=
```

## Known limitations

- APS translation is asynchronous and billed per model — a viewer integration needs a job queue and a status indicator, not a blocking request.
- A DWG attached as a link opens in Autodesk's own viewer under the user's own licence. That is the honest workflow when the file has not been translated.

## References

- [Autodesk Platform Services](https://aps.autodesk.com/developer/overview)
- [APS Viewer](https://aps.autodesk.com/developer/overview/viewer)
