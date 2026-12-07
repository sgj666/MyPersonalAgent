# Vendored Excalidraw assets

- `@excalidraw/excalidraw` 0.18.1 — MIT, see `LICENSE`.
- The build copies `node_modules/@excalidraw/excalidraw/dist/prod/fonts/` to
  `dist/renderer/excalidraw/fonts/` and sets `window.EXCALIDRAW_ASSET_PATH` to
  that directory. Font files are never fetched at runtime.

The bundled font families — Excalifont, Virgil, Cascadia Code, Comic Shanns,
Xiaolai, Nunito, Assistant, Liberation Sans, Lilita One — are distributed by
the Excalidraw project under the SIL Open Font License 1.1
(https://openfontlicense.org/). Their copyright notices live in the upstream
package.
