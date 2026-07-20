import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FileList } from './components/file-list/file-list';
import { DocumentViewer } from './components/document-viewer/document-viewer';
import { LabelManager } from './components/label-manager/label-manager';
import { AnnotationPanel } from './components/annotation-panel/annotation-panel';
import { WorkspaceService } from './services/workspace.service';
import { ExportService } from './services/export.service';
import { ImportService } from './services/import.service';

@Component({
  selector: 'app-root',
  imports: [FileList, DocumentViewer, LabelManager, AnnotationPanel],
  templateUrl: './app.html',
  styleUrl: './app.sass',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly workspace = inject(WorkspaceService);
  private readonly exportService = inject(ExportService);
  private readonly importService = inject(ImportService);

  protected readonly exporting = signal(false);
  protected readonly exportError = signal<string | null>(null);

  protected readonly importing = signal(false);
  protected readonly importError = signal<string | null>(null);
  protected readonly importMessage = signal<string | null>(null);

  async exportJson(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.exportError.set(null);
    try {
      await this.exportService.exportToJson();
    } catch (error) {
      this.exportError.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.exporting.set(false);
    }
  }

  async importJson(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    if (!file) return;

    this.importing.set(true);
    this.importError.set(null);
    this.importMessage.set(null);
    try {
      const summary = await this.importService.importFromFile(file);
      const parts = [`Imported ${summary.annotationsImported} annotation(s) into ${summary.documentsMatched} document(s).`];
      if (summary.documentsSkipped.length > 0) {
        parts.push(`Skipped ${summary.documentsSkipped.length} unmatched document(s): ${summary.documentsSkipped.join(', ')}.`);
      }
      this.importMessage.set(parts.join(' '));
    } catch (error) {
      this.importError.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.importing.set(false);
      input.value = '';
    }
  }
}
