import { Injectable, inject } from '@angular/core';
import { WorkspaceService } from './workspace.service';
import { AnnotationService } from './annotation.service';
import { LabelService } from './label.service';

interface ImportBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ImportAnnotation {
  label?: string;
  labelId?: string;
  color?: string;
  text?: string;
  readingOrder?: number | null;
  box?: ImportBox;
}

interface ImportPage {
  page: number;
  annotations?: ImportAnnotation[];
}

interface ImportDocument {
  name?: string;
  path?: string;
  pages?: ImportPage[];
}

interface ImportPayload {
  patches?: { enabled: boolean; size: number } | null;
  documents?: ImportDocument[];
}

export interface ImportSummary {
  documentsMatched: number;
  documentsSkipped: string[];
  annotationsImported: number;
}

function isFiniteBox(box: ImportBox | undefined): box is ImportBox {
  return (
    !!box &&
    Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    Number.isFinite(box.width) &&
    Number.isFinite(box.height)
  );
}

@Injectable({ providedIn: 'root' })
export class ImportService {
  private readonly workspace = inject(WorkspaceService);
  private readonly annotationService = inject(AnnotationService);
  private readonly labelService = inject(LabelService);

  async importFromFile(file: File): Promise<ImportSummary> {
    const payload = await this.parsePayload(file);
    const localDocs = this.workspace.documents();
    const byPath = new Map(localDocs.map((doc) => [doc.path, doc]));
    const byName = new Map(localDocs.map((doc) => [doc.name, doc]));

    const labelIdMap = new Map<string, string>();
    const resolveLabelId = (exportLabelId: string | undefined, name: string, color: string | undefined): string => {
      const key = exportLabelId ?? name;
      const mapped = labelIdMap.get(key);
      if (mapped) return mapped;
      const existing = this.labelService
        .labels()
        .find((label) => label.name.trim().toLowerCase() === name.trim().toLowerCase());
      const localId = existing ? existing.id : this.labelService.addLabel(name, color, { activate: false }).id;
      labelIdMap.set(key, localId);
      return localId;
    };

    const summary: ImportSummary = { documentsMatched: 0, documentsSkipped: [], annotationsImported: 0 };

    for (const doc of payload.documents ?? []) {
      const localDoc = (doc.path && byPath.get(doc.path)) || (doc.name && byName.get(doc.name));
      if (!localDoc) {
        summary.documentsSkipped.push(doc.name || doc.path || 'Unknown document');
        continue;
      }
      summary.documentsMatched++;
      this.annotationService.clearDocument(localDoc.id);

      for (const page of doc.pages ?? []) {
        for (const annotation of page.annotations ?? []) {
          if (!isFiniteBox(annotation.box)) continue;
          const labelId = resolveLabelId(annotation.labelId, annotation.label || 'Unnamed label', annotation.color);
          this.annotationService.add({
            documentId: localDoc.id,
            page: page.page,
            labelId,
            x: annotation.box.x,
            y: annotation.box.y,
            width: annotation.box.width,
            height: annotation.box.height,
            text: annotation.text ?? '',
            readingOrder: annotation.readingOrder ?? null,
          });
          summary.annotationsImported++;
        }
      }
    }

    if (payload.patches) {
      this.workspace.showPatches.set(payload.patches.enabled);
      this.workspace.patchSize.set(payload.patches.size);
    }

    return summary;
  }

  private async parsePayload(file: File): Promise<ImportPayload> {
    const text = await file.text();
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error('That file is not valid JSON.');
    }
    if (!payload || typeof payload !== 'object' || !Array.isArray((payload as ImportPayload).documents)) {
      throw new Error("That file doesn't look like an annotations export.");
    }
    return payload as ImportPayload;
  }
}
