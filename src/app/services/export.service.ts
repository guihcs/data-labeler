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

      pages.push({
        page,
        width: dimensions?.width ?? null,
        height: dimensions?.height ?? null,
        annotations,
      });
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
