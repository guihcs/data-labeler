import { Injectable, computed, signal } from '@angular/core';
import type { Label } from '../models/label.model';

const PALETTE = [
  '#e6194b',
  '#3cb44b',
  '#4363d8',
  '#f58231',
  '#911eb4',
  '#42d4f4',
  '#f032e6',
  '#bfef45',
  '#fabed4',
  '#469990',
];

let nextId = 0;

@Injectable({ providedIn: 'root' })
export class LabelService {
  readonly labels = signal<Label[]>([]);
  readonly activeLabelId = signal<string | null>(null);

  readonly activeLabel = computed(() =>
    this.labels().find((label) => label.id === this.activeLabelId()) ?? null,
  );

  addLabel(name: string): Label {
    const color = PALETTE[this.labels().length % PALETTE.length];
    const label: Label = { id: `label-${nextId++}`, name, color };
    this.labels.update((labels) => [...labels, label]);
    this.activeLabelId.set(label.id);
    return label;
  }

  renameLabel(id: string, name: string): void {
    this.labels.update((labels) => labels.map((l) => (l.id === id ? { ...l, name } : l)));
  }

  removeLabel(id: string): void {
    this.labels.update((labels) => labels.filter((l) => l.id !== id));
    if (this.activeLabelId() === id) {
      this.activeLabelId.set(null);
    }
  }

  setActiveLabel(id: string | null): void {
    this.activeLabelId.set(id);
  }

  labelById(id: string): Label | undefined {
    return this.labels().find((l) => l.id === id);
  }
}
