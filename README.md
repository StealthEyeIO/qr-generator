# QR Generator

A free QR code generator for static codes: URLs, text, Wi-Fi, contact cards, email, SMS, phone and events. Codes are styled, can carry a logo, and every finished design is decode-verified in the browser before a download unlocks. Static codes never expire. Nothing is uploaded and there is no account, tracking or server copy of your content.

Live version: https://stealtheye.io/qr-generator/

## Run it

Serve this folder with any static file server and open it in a browser:

```
python3 -m http.server 8000
```

Then visit http://localhost:8000. The tool uses ES modules, Web Workers and
WebAssembly, so it needs http(s), not a file:// page. Everything runs on the
device. No build step, no backend, no account.

## Licence

StealthEye's own code is MIT — see LICENSE. Bundled third-party components
keep their own licences — see THIRD-PARTY-LICENSES.md.
