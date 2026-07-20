import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DocumentLoaderService, type FailedLoad } from '../../services/document-loader.service';
import { WorkspaceService } from '../../services/workspace.service';

@Component({
  selector: 'app-file-list',
  templateUrl: './file-list.html',
  styleUrl: './file-list.sass',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FileList {
  protected readonly workspace = inject(WorkspaceService);
  private readonly documentLoader = inject(DocumentLoaderService);

  protected readonly loading = signal(false);
  protected readonly folderName = signal<string | null>(null);
  protected readonly failedLoads = signal<FailedLoad[]>([]);
  protected readonly loadError = signal<string | null>(null);

  async onFolderSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = input.files;
    if (!files || files.length === 0) return;

    this.loading.set(true);
    this.failedLoads.set([]);
    this.loadError.set(null);
    try {
      const first = files[0] as File & { webkitRelativePath?: string };
      this.folderName.set(first.webkitRelativePath?.split('/')[0] ?? null);
      const { documents, failed } = await this.documentLoader.buildDocuments(files);
      this.workspace.setDocuments(documents);
      this.failedLoads.set(failed);
    } catch (error) {
      this.loadError.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.loading.set(false);
      input.value = '';
    }
  }

  selectDocument(id: string): void {
    this.workspace.selectDocument(id);
  }
}
