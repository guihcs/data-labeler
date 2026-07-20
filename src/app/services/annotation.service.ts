import { Injectable, computed, signal } from '@angular/core';
import type { BoxAnnotation } from '../models/annotation.model';

let nextId = 0;

@Injectable({ providedIn: 'root' })
export class AnnotationService {
  readonly annotations = signal<BoxAnnotation[]>([]);
  readonly selectedAnnotationId = signal<string | null>(null);

  readonly selectedAnnotation = computed(() =>
    this.annotations().find((a) => a.id === this.selectedAnnotationId()) ?? null,
  );

  forPage(documentId: string, page: number): BoxAnnotation[] {
    return this.annotations().filter((a) => a.documentId === documentId && a.page === page);
  }

  add(annotation: Omit<BoxAnnotation, 'id'>): BoxAnnotation {
    const created: BoxAnnotation = { ...annotation, id: `box-${nextId++}` };
    this.annotations.update((all) => [...all, created]);
    this.selectedAnnotationId.set(created.id);
    return created;
  }

  update(id: string, patch: Partial<Omit<BoxAnnotation, 'id'>>): void {
    this.annotations.update((all) => all.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  }

  remove(id: string): void {
    this.annotations.update((all) => all.filter((a) => a.id !== id));
    if (this.selectedAnnotationId() === id) {
      this.selectedAnnotationId.set(null);
    }
  }

  removeByLabel(labelId: string): void {
    this.annotations.update((all) => all.filter((a) => a.labelId !== labelId));
    if (this.selectedAnnotation()?.labelId === labelId) {
      this.selectedAnnotationId.set(null);
    }
  }

  /** Removes every annotation on a document (all pages). Used before re-importing a
   *  document's annotations so a repeated import doesn't duplicate boxes. */
  clearDocument(documentId: string): void {
    this.annotations.update((all) => all.filter((a) => a.documentId !== documentId));
    if (this.selectedAnnotation()?.documentId === documentId) {
      this.selectedAnnotationId.set(null);
    }
  }

  select(id: string | null): void {
    this.selectedAnnotationId.set(id);
  }

  /** Assigns the next reading-order number to an unnumbered box, or clears a numbered
   *  one and shifts the rest down so the remaining sequence stays contiguous. */
  toggleReadingOrder(documentId: string, page: number, id: string): void {
    const pageBoxes = this.forPage(documentId, page);
    const target = pageBoxes.find((box) => box.id === id);
    if (!target) return;

    if (target.readingOrder == null) {
      const next = pageBoxes.reduce((max, box) => Math.max(max, box.readingOrder ?? 0), 0) + 1;
      this.annotations.update((all) => all.map((box) => (box.id === id ? { ...box, readingOrder: next } : box)));
    } else {
      const removed = target.readingOrder;
      this.annotations.update((all) =>
        all.map((box) => {
          if (box.documentId !== documentId || box.page !== page || box.readingOrder == null) return box;
          if (box.id === id) return { ...box, readingOrder: null };
          return box.readingOrder > removed ? { ...box, readingOrder: box.readingOrder - 1 } : box;
        }),
      );
    }
  }

  resetReadingOrder(documentId: string, page: number): void {
    this.annotations.update((all) =>
      all.map((box) => (box.documentId === documentId && box.page === page ? { ...box, readingOrder: null } : box)),
    );
  }
}
