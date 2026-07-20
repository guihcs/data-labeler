import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { LabelService } from '../../services/label.service';
import { AnnotationService } from '../../services/annotation.service';

@Component({
  selector: 'app-label-manager',
  templateUrl: './label-manager.html',
  styleUrl: './label-manager.sass',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LabelManager {
  protected readonly labelService = inject(LabelService);
  private readonly annotationService = inject(AnnotationService);

  protected readonly newLabelName = signal('');
  protected readonly editingLabelId = signal<string | null>(null);

  addLabel(): void {
    const name = this.newLabelName().trim();
    if (!name) return;
    this.labelService.addLabel(name);
    this.newLabelName.set('');
  }

  selectLabel(id: string): void {
    const isActive = this.labelService.activeLabelId() === id;
    this.labelService.setActiveLabel(isActive ? null : id);
  }

  startEditing(event: MouseEvent, id: string): void {
    event.stopPropagation();
    this.editingLabelId.set(id);
    const input = event.currentTarget as HTMLInputElement;
    setTimeout(() => {
      input.focus();
      input.select();
    });
  }

  commitRename(id: string, event: Event): void {
    const input = event.target as HTMLInputElement;
    const name = input.value.trim();
    if (name) {
      this.labelService.renameLabel(id, name);
    } else {
      input.value = this.labelService.labels().find((label) => label.id === id)?.name ?? '';
    }
    this.editingLabelId.set(null);
  }

  cancelEditing(event: Event, id: string): void {
    const input = event.target as HTMLInputElement;
    input.value = this.labelService.labels().find((label) => label.id === id)?.name ?? '';
    input.blur();
  }

  removeLabel(event: Event, id: string): void {
    event.stopPropagation();
    this.labelService.removeLabel(id);
    this.annotationService.removeByLabel(id);
  }
}
