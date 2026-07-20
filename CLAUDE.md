# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A browser-only Angular app for drawing bounding-box annotations on PDF pages and images, and
exporting them as JSON. There is no backend: users pick a local folder (via a `webkitdirectory`
file input), files are read client-side, and annotations live only in memory until exported.

## Commands

```bash
npm start                 # ng serve — dev server at http://localhost:4200
npm run build              # ng build — production build to dist/
npm run watch               # ng build --watch --configuration development
npm test                    # ng test — runs the Vitest-based unit-test builder
```

- Tests use `@angular/build:unit-test` (Vitest under the hood), configured via `tsconfig.spec.json`
  (`vitest/globals` types). There's no separate vitest CLI/config file — always go through `ng test`.
- There is no lint script configured in `package.json`.
- No e2e framework is set up.
- To run against a different port during manual testing: `npx ng serve --port <port>`.

## Architecture

**State lives in root-provided Angular services (signals), not in components.** Components are
thin: they inject services, read signals, and call service methods. There is no NgRx/store
library — `signal`/`computed` in each `@Injectable({ providedIn: 'root' })` service is the entire
state layer:

- `WorkspaceService` — loaded documents, which one/page is selected, zoom scale, patch-grid
  overlay toggle/size.
- `LabelService` — the label palette (id/name/color), which label is "active" (i.e. the one new
  boxes get drawn with).
- `AnnotationService` — all `BoxAnnotation`s across all documents/pages, selection state, and
  reading-order assignment/renumbering logic.
- `DocumentLoaderService` — turns a `FileList` (from the folder picker) into `LoadedDocument[]`,
  filtering to PDFs/images and building object URLs.
- `PdfService` — lazy-loads `pdfjs-dist` (it touches browser-only globals and is large, so it's
  dynamically imported on first PDF use, not bundled into the initial chunk) and renders PDF pages
  to a canvas. The worker is served from `public/pdf.worker.min.mjs`.
- `ExportService` — walks every document/page's annotations and serializes them to a JSON file
  (triggered via an `<a download>` blob URL). This is the source of truth for the export schema
  (normalized 0..1 box coords, plus optional pixel coords and per-patch splits — see below).

Components (`src/app/components/*`) are one-per-concern and largely correspond to the app's visual
regions: `file-list` (folder picker + document list), `document-viewer` (the canvas/overlay editor
— by far the most complex piece), `label-manager` (CRUD for labels), `annotation-panel` (list/edit
of annotations on the current page). `App` (`app.ts`/`app.html`) just lays these out and owns the
top-level "Export JSON" action.

### Coordinate system

All `BoxAnnotation` geometry (`x`, `y`, `width`, `height`) is normalized to `0..1` relative to the
*unscaled* page/image, independent of zoom. Rendering multiplies by the current `<canvas>` pixel
size; export multiplies by the page's natural (scale=1) pixel dimensions. When adding geometry
code, keep this normalization — don't leak zoomed/pixel coordinates into `AnnotationService` state.

### `document-viewer` internals

This component owns pointer-driven box drawing/moving/resizing, plus two special interaction
modes toggled in its toolbar (mutually exclusive with each other):

- **Reading order mode** — clicking boxes assigns/clears a sequential reading-order number
  (`AnnotationService.toggleReadingOrder`), used by `ExportService` to order annotations per page.
- **Auto split mode** — instead of drawing one box, dragging a region samples the rendered canvas
  pixels inside it and auto-creates one box per detected text line (`findTextLineBounds`: rows are
  classified ink/blank against a sampled background color, contiguous ink rows become a line band,
  each band is then cropped tightly on the x-axis). Falls back to a single box spanning the region
  if no distinct lines are found.

Normal (non-auto-split) box drawing also snaps the drawn rect to its content's tight pixel bounds
(`snapToContent`/`findContentBounds`) so a loose drag still yields a snug box — both this and
auto-split reuse the same background-sampling/threshold approach (`sampleEdgeColor`,
`SNAP_COLOR_THRESHOLD`).

Drag interactions (draw/move/resize) are handled by attaching `pointermove`/`pointerup` listeners
to `window` for the duration of the drag (`beginWindowDrag`/`endWindowDrag`), not just the overlay
element, so drags that leave the element bounds still track correctly.

### Export shape

`ExportService` output is nested `documents[].pages[].annotations[]`, where each annotation has
both normalized (`box`) and pixel (`boxPixel`) coordinates, plus OCR `text` and `readingOrder`.
When the patch-grid overlay is enabled, each page also gets a sibling `patches[]` array (not
nested inside `annotations`): one entry per annotation box × grid tile it overlaps, carrying only
label identity (`annotationId`/`label`/`labelId`/`color`) and that tile's intersection geometry in
patch-local normalized and pixel coordinates (`splitIntoPatches`, mirrors the CSS patch grid
overlay which is anchored at the page's top-left corner) — a box spanning two tiles becomes two
entries there, each covering its own portion. OCR text and reading order live only on the parent
annotation, never on a patch split. Pages with zero annotations are omitted. Page pixel dimensions
come from `pdf.js` viewport (`scale: 1`) or `createImageBitmap` for images.
