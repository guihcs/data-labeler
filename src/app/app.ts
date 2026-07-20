import { ChangeDetectionStrategy, Component } from '@angular/core';
import { FileList } from './components/file-list/file-list';
import { DocumentViewer } from './components/document-viewer/document-viewer';
import { LabelManager } from './components/label-manager/label-manager';
import { AnnotationPanel } from './components/annotation-panel/annotation-panel';

@Component({
  selector: 'app-root',
  imports: [FileList, DocumentViewer, LabelManager, AnnotationPanel],
  templateUrl: './app.html',
  styleUrl: './app.sass',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {}
