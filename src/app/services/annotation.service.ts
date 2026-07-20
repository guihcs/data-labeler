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

  select(id: string | null): void {
    this.selectedAnnotationId.set(id);
  }
}
