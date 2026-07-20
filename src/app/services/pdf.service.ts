import { Injectable } from '@angular/core';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

@Injectable({ providedIn: 'root' })
export class PdfService {
  private readonly documentCache = new WeakMap<File, Promise<PDFDocumentProxy>>();
  private modulePromise: Promise<typeof import('pdfjs-dist')> | null = null;

  // pdfjs-dist touches browser-only globals (DOMMatrix, etc.) as soon as it's evaluated
  // and is a large dependency, so it's loaded lazily on first actual PDF use rather than
  // being bundled into the app's initial chunk.
  private loadModule(): Promise<typeof import('pdfjs-dist')> {
    if (!this.modulePromise) {
      this.modulePromise = import('pdfjs-dist').then((pdfjsLib) => {
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        return pdfjsLib;
      });
    }
    return this.modulePromise;
  }

  loadDocument(file: File): Promise<PDFDocumentProxy> {
    let pending = this.documentCache.get(file);
    if (!pending) {
      pending = this.loadModule().then(async (pdfjsLib) => {
        const data = await file.arrayBuffer();
        return pdfjsLib.getDocument({ data }).promise;
      });
      this.documentCache.set(file, pending);
    }
    return pending;
  }

  async getPageCount(file: File): Promise<number> {
    const doc = await this.loadDocument(file);
    return doc.numPages;
  }

  async getPage(file: File, pageNumber: number): Promise<PDFPageProxy> {
    const doc = await this.loadDocument(file);
    try {
      return await doc.getPage(pageNumber);
    } catch (error) {
      // pdf.js's worker can end up unable to resolve some pages of a document (throwing
      // "Invalid page request" even for in-range page numbers) when many PDFs are parsed
      // concurrently, e.g. selecting a folder with several PDFs at once. Re-parsing the same
      // bytes from scratch in isolation reliably recovers, so evict the cache and retry once.
      this.documentCache.delete(file);
      const freshDoc = await this.loadDocument(file);
      return freshDoc.getPage(pageNumber);
    }
  }

  async renderPageToCanvas(
    page: PDFPageProxy,
    canvas: HTMLCanvasElement,
    scale: number,
  ): Promise<{ width: number; height: number }> {
    const viewport = page.getViewport({ scale });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const renderTask = page.render({ canvas, viewport });
    await renderTask.promise;
    return { width: viewport.width, height: viewport.height };
  }
}
