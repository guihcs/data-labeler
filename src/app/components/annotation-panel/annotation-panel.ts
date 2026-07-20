import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { WorkspaceService } from '../../services/workspace.service';
import { AnnotationService } from '../../services/annotation.service';
import { LabelService } from '../../services/label.service';

@Component({
  selector: 'app-annotation-panel',
  templateUrl: './annotation-panel.html',
  styleUrl: './annotation-panel.sass',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AnnotationPanel {
  protected readonly workspace = inject(WorkspaceService);
  protected readonly annotationService = inject(AnnotationService);
  protected readonly labelService = inject(LabelService);

  protected readonly pageAnnotations = computed(() => {
    const doc = this.workspace.selectedDocument();
    if (!doc) return [];
    return this.annotationService.forPage(doc.id, this.workspace.currentPage());
  });

  select(id: string): void {
    this.annotationService.select(id);
  }

  updateText(id: string, event: Event): void {
    const text = (event.target as HTMLTextAreaElement).value;
    this.annotationService.update(id, { text });
  }

  updateLabel(id: string, event: Event): void {
    const labelId = (event.target as HTMLSelectElement).value;
    this.annotationService.update(id, { labelId });
  }

  remove(id: string): void {
    this.annotationService.remove(id);
  }

  labelColor(labelId: string): string {
    return this.labelService.labelById(labelId)?.color ?? '#999999';
  }

  labelName(labelId: string): string {
    return this.labelService.labelById(labelId)?.name ?? 'Unknown label';
  }
}
