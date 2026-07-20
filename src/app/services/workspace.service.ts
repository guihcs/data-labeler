import { Injectable, computed, signal } from '@angular/core';
import type { LoadedDocument } from '../models/document.model';

const MIN_SCALE = 0.2;
const MAX_SCALE = 4;

@Injectable({ providedIn: 'root' })
export class WorkspaceService {
  readonly documents = signal<LoadedDocument[]>([]);
  readonly selectedDocumentId = signal<string | null>(null);
  readonly currentPage = signal(1);
  readonly scale = signal(1);
  readonly showPatches = signal(false);
  readonly patchSize = signal(16);

  readonly selectedDocument = computed(() =>
    this.documents().find((doc) => doc.id === this.selectedDocumentId()) ?? null,
  );

  setDocuments(documents: LoadedDocument[]): void {
    for (const previous of this.documents()) {
      URL.revokeObjectURL(previous.url);
    }
    this.documents.set(documents);
    this.selectedDocumentId.set(documents[0]?.id ?? null);
    this.currentPage.set(1);
  }

  selectDocument(id: string): void {
    if (id === this.selectedDocumentId()) return;
    this.selectedDocumentId.set(id);
    this.currentPage.set(1);
  }

  setPage(page: number): void {
    const doc = this.selectedDocument();
    if (!doc) return;
    this.currentPage.set(Math.min(Math.max(1, page), doc.pageCount));
  }

  nextPage(): void {
    this.setPage(this.currentPage() + 1);
  }

  previousPage(): void {
    this.setPage(this.currentPage() - 1);
  }

  setScale(scale: number): void {
    this.scale.set(Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)));
  }

  zoomIn(): void {
    this.setScale(this.scale() + 0.2);
  }

  zoomOut(): void {
    this.setScale(this.scale() - 0.2);
  }
}
