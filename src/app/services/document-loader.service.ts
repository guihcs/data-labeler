import { Injectable, inject } from '@angular/core';
import { PdfService } from './pdf.service';
import type { LoadedDocument } from '../models/document.model';

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'];

export interface FailedLoad {
  name: string;
  reason: string;
}

export interface DocumentLoadResult {
  documents: LoadedDocument[];
  failed: FailedLoad[];
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || extensionOf(file.name) === 'pdf';
}

function isImage(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXTENSIONS.includes(extensionOf(file.name));
}

@Injectable({ providedIn: 'root' })
export class DocumentLoaderService {
  private readonly pdfService = inject(PdfService);

  async buildDocuments(files: FileList | File[]): Promise<DocumentLoadResult> {
    const relevant = Array.from(files).filter((file) => isPdf(file) || isImage(file));

    const settled = await Promise.allSettled(
      relevant.map(async (file, index) => {
        const kind = isPdf(file) ? 'pdf' : 'image';
        const pageCount = kind === 'pdf' ? await this.pdfService.getPageCount(file) : 1;
        const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const document: LoadedDocument = {
          id: `${index}-${path}`,
          name: file.name,
          path,
          kind,
          file,
          url: URL.createObjectURL(file),
          pageCount,
        };
        return document;
      }),
    );

    const documents: LoadedDocument[] = [];
    const failed: FailedLoad[] = [];
    settled.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        documents.push(result.value);
      } else {
        const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
        failed.push({ name: relevant[index].name, reason });
        console.warn(`Skipped "${relevant[index].name}": ${reason}`);
      }
    });

    documents.sort((a, b) => a.path.localeCompare(b.path));
    return { documents, failed };
  }
}
