import { Injectable, inject } from '@angular/core';
import { WorkspaceService } from './workspace.service';
import { AnnotationService } from './annotation.service';
import { LabelService } from './label.service';
import { PdfService } from './pdf.service';
import type { LoadedDocument } from '../models/document.model';
import type { BoxAnnotation } from '../models/annotation.model';

interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ExportPatchSplit {
  /** Links back to the annotation this split was cut from. */
  annotationId: string;
  label: string;
  labelId: string;
  color: string;
  row: number;
  col: number;
  /** Pixel bounds of this patch tile within the page. */
  patchPixel: NormalizedRect;
  /** Portion of the box inside this patch, normalized to the patch tile (0..1). */
  box: NormalizedRect;
  /** Portion of the box inside this patch, in pixels relative to the patch tile. */
  boxPixel: NormalizedRect;
}

interface ExportAnnotation {
  id: string;
  label: string;
  labelId: string;
  color: string;
  text: string;
  readingOrder: number | null;
  /** Normalized to the full page (0..1), matching how it's stored. */
  box: NormalizedRect;
  /** Pixel bounds within the full page, or null if the page's dimensions couldn't be read. */
  boxPixel: NormalizedRect | null;
}

interface ExportPage {
  page: number;
  width: number | null;
  height: number | null;
  annotations: ExportAnnotation[];
  /** Present only when patches are enabled: every annotation box on this page split
   *  across each patch tile it overlaps. OCR text and reading order live only on the
   *  parent annotation above, not here. */
  patches?: ExportPatchSplit[];
}

interface ExportDocument {
  id: string;
  name: string;
  path: string;
  kind: string;
  pageCount: number;
  pages: ExportPage[];
}

interface ExportPayload {
  exportedAt: string;
  patches: { enabled: boolean; size: number } | null;
  documents: ExportDocument[];
}

@Injectable({ providedIn: 'root' })
export class ExportService {
  private readonly workspace = inject(WorkspaceService);
  private readonly annotationService = inject(AnnotationService);
  private readonly labelService = inject(LabelService);
  private readonly pdfService = inject(PdfService);

  async exportToJson(): Promise<void> {
    const payload = await this.buildExport();
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'annotations.json';
      anchor.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private async buildExport(): Promise<ExportPayload> {
    const documents: ExportDocument[] = [];
    for (const doc of this.workspace.documents()) {
      documents.push(await this.buildDocument(doc));
    }
    return {
      exportedAt: new Date().toISOString(),
      patches: this.workspace.showPatches() ? { enabled: true, size: this.workspace.patchSize() } : null,
      documents,
    };
  }

  private async buildDocument(doc: LoadedDocument): Promise<ExportDocument> {
    const pages: ExportPage[] = [];
    for (let page = 1; page <= doc.pageCount; page++) {
      const boxes = this.annotationService.forPage(doc.id, page);
      if (boxes.length === 0) continue;

      const dimensions = await this.pageDimensions(doc, page);
      const ordered = [...boxes].sort(
        (a, b) => (a.readingOrder ?? Number.MAX_SAFE_INTEGER) - (b.readingOrder ?? Number.MAX_SAFE_INTEGER),
      );
      const annotations = ordered.map((box) => this.buildAnnotation(box, dimensions));

      const pageEntry: ExportPage = {
        page,
        width: dimensions?.width ?? null,
        height: dimensions?.height ?? null,
        annotations,
      };
      if (dimensions && this.workspace.showPatches()) {
        pageEntry.patches = this.buildPatchSplits(ordered, annotations, dimensions);
      }
      pages.push(pageEntry);
    }

    return {
      id: doc.id,
      name: doc.name,
      path: doc.path,
      kind: doc.kind,
      pageCount: doc.pageCount,
      pages,
    };
  }

  private buildAnnotation(
    box: BoxAnnotation,
    dimensions: { width: number; height: number } | null,
  ): ExportAnnotation {
    const label = this.labelService.labelById(box.labelId);
    const entry: ExportAnnotation = {
      id: box.id,
      label: label?.name ?? 'Unknown label',
      labelId: box.labelId,
      color: label?.color ?? '#999999',
      text: box.text,
      readingOrder: box.readingOrder,
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      boxPixel: null,
    };
    if (!dimensions) return entry;

    entry.boxPixel = {
      x: box.x * dimensions.width,
      y: box.y * dimensions.height,
      width: box.width * dimensions.width,
      height: box.height * dimensions.height,
    };
    return entry;
  }

  /** Splits every annotation's box across the patch grid tiles it overlaps. Each split
   *  carries only label identity, not OCR text or reading order — those stay on the
   *  parent annotation. */
  private buildPatchSplits(
    boxes: BoxAnnotation[],
    annotations: ExportAnnotation[],
    dimensions: { width: number; height: number },
  ): ExportPatchSplit[] {
    const patchSize = this.workspace.patchSize();
    const splits: ExportPatchSplit[] = [];
    boxes.forEach((box, index) => {
      const annotation = annotations[index];
      if (!annotation.boxPixel) return;
      for (const tile of splitIntoPatches(annotation.boxPixel, patchSize, dimensions.width, dimensions.height)) {
        splits.push({
          annotationId: annotation.id,
          label: annotation.label,
          labelId: annotation.labelId,
          color: annotation.color,
          row: tile.row,
          col: tile.col,
          patchPixel: tile.pixel,
          box: tile.box,
          boxPixel: tile.boxPixel,
        });
      }
    });
    return splits;
  }

  /** Natural (unscaled) pixel size of a page, matching the coordinate space normalized
   *  box positions are relative to. Returns null if the page can't be measured. */
  private async pageDimensions(
    doc: LoadedDocument,
    page: number,
  ): Promise<{ width: number; height: number } | null> {
    try {
      if (doc.kind === 'pdf') {
        const pageProxy = await this.pdfService.getPage(doc.file, page);
        const viewport = pageProxy.getViewport({ scale: 1 });
        return { width: viewport.width, height: viewport.height };
      }
      const bitmap = await createImageBitmap(doc.file);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    } catch (error) {
      console.error(`Failed to measure "${doc.name}" (page ${page}):`, error);
      return null;
    }
  }
}

interface PatchTile {
  row: number;
  col: number;
  /** Pixel bounds of this patch tile within the page. */
  pixel: NormalizedRect;
  /** Portion of the box inside this patch, normalized to the patch tile (0..1). */
  box: NormalizedRect;
  /** Portion of the box inside this patch, in pixels relative to the patch tile. */
  boxPixel: NormalizedRect;
}

/** Clips a pixel-space box against a fixed-size patch grid anchored at the page's
 *  top-left corner, returning one entry per patch it overlaps. Mirrors the CSS patch
 *  grid overlay, whose tiles also start at (0, 0) and can be clipped at the page edge. */
function splitIntoPatches(
  boxPixel: NormalizedRect,
  patchSize: number,
  pageWidth: number,
  pageHeight: number,
): PatchTile[] {
  const size = Math.max(1, patchSize);
  const patches: PatchTile[] = [];

  const colStart = Math.floor(boxPixel.x / size);
  const rowStart = Math.floor(boxPixel.y / size);
  const colEnd = Math.floor((boxPixel.x + boxPixel.width) / size);
  const rowEnd = Math.floor((boxPixel.y + boxPixel.height) / size);

  for (let row = rowStart; row <= rowEnd; row++) {
    const patchY = row * size;
    const patchHeight = Math.min(size, pageHeight - patchY);
    if (patchHeight <= 0) continue;

    for (let col = colStart; col <= colEnd; col++) {
      const patchX = col * size;
      const patchWidth = Math.min(size, pageWidth - patchX);
      if (patchWidth <= 0) continue;

      const ix = Math.max(boxPixel.x, patchX);
      const iy = Math.max(boxPixel.y, patchY);
      const iw = Math.min(boxPixel.x + boxPixel.width, patchX + patchWidth) - ix;
      const ih = Math.min(boxPixel.y + boxPixel.height, patchY + patchHeight) - iy;
      if (iw <= 0 || ih <= 0) continue;

      const boxPixelLocal: NormalizedRect = { x: ix - patchX, y: iy - patchY, width: iw, height: ih };
      patches.push({
        row,
        col,
        pixel: { x: patchX, y: patchY, width: patchWidth, height: patchHeight },
        boxPixel: boxPixelLocal,
        box: {
          x: boxPixelLocal.x / patchWidth,
          y: boxPixelLocal.y / patchHeight,
          width: boxPixelLocal.width / patchWidth,
          height: boxPixelLocal.height / patchHeight,
        },
      });
    }
  }

  return patches;
}
