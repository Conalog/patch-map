# PatchMap

PatchMap renders diagrams in the browser with Three.js on WebGL2 or WebGPU.

```sh
npm install @conalog/patch-map@next
```

```js
import {createViewer} from '@conalog/patch-map';

// `drawing` contains the saved structure and appearance.
const viewer = createViewer(document.getElementById('map'), drawing);
await viewer.ready;
// Call viewer.dispose() when the container unmounts.
```

Use `@conalog/patch-map/convert` to import a Pixi blueprint and
`@conalog/patch-map/headless` to query diagram structure without a renderer.
Use `createEditor` from `@conalog/patch-map` and pass `{editor}` to
`createViewer` to drag objects, edit string membership, and undo changes on
the same layout canvas. Export the edited v1 document with `editor.exportDocument()`.
The package ships ESM and TypeScript declarations.

[JavaScript API and examples](https://github.com/Conalog/patch-map/blob/release/1.0/packages/javascript/docs/README.md)
