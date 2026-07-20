import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { WorkspaceService } from '../../services/workspace.service';
import { LabelService } from '../../services/label.service';
import { AnnotationService } from '../../services/annotation.service';
import { PdfService } from '../../services/pdf.service';
import type { BoxAnnotation } from '../../models/annotation.model';
import type { LoadedDocument } from '../../models/document.model';
import type { PDFPageProxy } from 'pdfjs-dist';

type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };
type Handle = 'nw' | 'ne' | 'sw' | 'se';
type DragMode = 'draw' | 'move' | 'resize';

const MIN_BOX_FRACTION = 0.008;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function resizeRect(origin: Rect, handle: Handle, point: Point): Rect {
  let { x, y, width, height } = origin;

  if (handle === 'nw' || handle === 'sw') {
    const right = origin.x + origin.width;
    const newX = clamp(point.x, 0, right - MIN_BOX_FRACTION);
    x = newX;
    width = right - newX;
  } else {
    const newRight = clamp(point.x, origin.x + MIN_BOX_FRACTION, 1);
    width = newRight - origin.x;
  }

  if (handle === 'nw' || handle === 'ne') {
    const bottom = origin.y + origin.height;
    const newY = clamp(point.y, 0, bottom - MIN_BOX_FRACTION);
    y = newY;
    height = bottom - newY;
  } else {
    const newBottom = clamp(point.y, origin.y + MIN_BOX_FRACTION, 1);
    height = newBottom - origin.y;
  }

  return { x, y, width, height };
}

@Component({
  selector: 'app-document-viewer',
  imports: [DecimalPipe],
  templateUrl: './document-viewer.html',
  styleUrl: './document-viewer.sass',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentViewer {
  protected readonly workspace = inject(WorkspaceService);
  protected readonly labelService = inject(LabelService);
  protected readonly annotationService = inject(AnnotationService);
  private readonly pdfService = inject(PdfService);

  protected readonly canvasEl = viewChild<ElementRef<HTMLCanvasElement>>('contentCanvas');
  protected readonly overlayEl = viewChild<ElementRef<HTMLDivElement>>('overlay');
  protected readonly scrollContainerEl = viewChild<ElementRef<HTMLDivElement>>('scrollContainer');

  protected readonly draftBox = signal<Rect | null>(null);
  protected readonly renderError = signal<string | null>(null);
  protected readonly pageAnnotations = computed(() => {
    const doc = this.workspace.selectedDocument();
    if (!doc) return [];
    return this.annotationService.forPage(doc.id, this.workspace.currentPage());
  });

  protected readonly showPatches = signal(false);
  protected readonly patchSize = signal(16);
  protected readonly patchGridSize = computed(() => {
    const size = Math.max(1, this.patchSize()) * this.workspace.scale();
    return `${size}px ${size}px`;
  });

  private pdfPageCache: PDFPageProxy | null = null;
  private imageCache: HTMLImageElement | null = null;
  private lastLoadedKey = '';
  private loadToken = 0;

  private dragMode: DragMode | null = null;
  private dragStartPoint: Point | null = null;
  private originBox: BoxAnnotation | null = null;
  private resizeHandle: Handle | null = null;
  private activeBoxId: string | null = null;

  constructor() {
    effect(() => {
      const doc = this.workspace.selectedDocument();
      const page = this.workspace.currentPage();
      const scale = this.workspace.scale();
      void this.render(doc, page, scale);
    });
  }

  private async render(doc: LoadedDocument | null, page: number, scale: number): Promise<void> {
    const token = ++this.loadToken;

    if (!doc) {
      this.pdfPageCache = null;
      this.imageCache = null;
      this.lastLoadedKey = '';
      this.renderError.set(null);
      return;
    }

    const key = `${doc.id}:${page}`;
    const isFreshLoad = key !== this.lastLoadedKey;
    if (isFreshLoad) {
      this.draftBox.set(null);
      this.annotationService.select(null);
      this.pdfPageCache = null;
      this.imageCache = null;
      this.renderError.set(null);
    }

    try {
      if (doc.kind === 'pdf') {
        const pageProxy = this.pdfPageCache ?? (await this.pdfService.getPage(doc.file, page));
        if (token !== this.loadToken) return;
        this.pdfPageCache = pageProxy;

        let effectiveScale = scale;
        if (isFreshLoad) {
          this.lastLoadedKey = key;
          const unscaled = pageProxy.getViewport({ scale: 1 });
          effectiveScale = this.computeFitScale(unscaled.width);
          if (Math.abs(effectiveScale - scale) > 0.001) {
            this.workspace.setScale(effectiveScale);
            return;
          }
        }

        const canvas = this.canvasEl()?.nativeElement;
        if (!canvas) return;
        await this.pdfService.renderPageToCanvas(pageProxy, canvas, effectiveScale);
      } else {
        const img = this.imageCache ?? (await this.loadImage(doc.url));
        if (token !== this.loadToken) return;
        this.imageCache = img;

        let effectiveScale = scale;
        if (isFreshLoad) {
          this.lastLoadedKey = key;
          effectiveScale = this.computeFitScale(img.naturalWidth);
          if (Math.abs(effectiveScale - scale) > 0.001) {
            this.workspace.setScale(effectiveScale);
            return;
          }
        }

        const canvas = this.canvasEl()?.nativeElement;
        if (!canvas) return;
        const width = img.naturalWidth * effectiveScale;
        const height = img.naturalHeight * effectiveScale;
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, width, height);
      }
      if (token === this.loadToken) {
        this.renderError.set(null);
      }
    } catch (error) {
      if (token !== this.loadToken) return;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Failed to render "${doc.name}" (page ${page}):`, error);
      this.renderError.set(message);
      this.pdfPageCache = null;
      this.imageCache = null;
      this.lastLoadedKey = '';
    }
  }

  private loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
      img.src = url;
    });
  }

  private computeFitScale(naturalWidth: number): number {
    const containerWidth = this.scrollContainerEl()?.nativeElement.clientWidth ?? 900;
    const available = Math.max(containerWidth - 48, 200);
    return Math.min(1.5, Math.max(0.2, available / naturalWidth));
  }

  protected onPatchSizeInput(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    if (Number.isFinite(value) && value > 0) {
      this.patchSize.set(value);
    }
  }

  protected labelColor(labelId: string): string {
    return this.labelService.labelById(labelId)?.color ?? '#999999';
  }

  protected labelName(labelId: string): string {
    return this.labelService.labelById(labelId)?.name ?? 'Unknown label';
  }

  protected onOverlayPointerDown(event: PointerEvent): void {
    const label = this.labelService.activeLabel();
    if (!label) return;
    const point = this.pointFromEvent(event);
    if (!point) return;

    this.dragMode = 'draw';
    this.dragStartPoint = point;
    this.draftBox.set({ x: point.x, y: point.y, width: 0, height: 0 });
    this.annotationService.select(null);
    this.beginWindowDrag();
  }

  protected onBoxPointerDown(event: PointerEvent, box: BoxAnnotation): void {
    event.stopPropagation();
    const point = this.pointFromEvent(event);
    if (!point) return;

    this.annotationService.select(box.id);
    this.dragMode = 'move';
    this.dragStartPoint = point;
    this.originBox = { ...box };
    this.activeBoxId = box.id;
    this.beginWindowDrag();
  }

  protected onResizeHandlePointerDown(event: PointerEvent, box: BoxAnnotation, handle: Handle): void {
    event.stopPropagation();
    const point = this.pointFromEvent(event);
    if (!point) return;

    this.annotationService.select(box.id);
    this.dragMode = 'resize';
    this.dragStartPoint = point;
    this.originBox = { ...box };
    this.activeBoxId = box.id;
    this.resizeHandle = handle;
    this.beginWindowDrag();
  }

  protected onDeleteBox(event: PointerEvent, box: BoxAnnotation): void {
    event.stopPropagation();
    event.preventDefault();
    this.annotationService.remove(box.id);
  }

  private beginWindowDrag(): void {
    window.addEventListener('pointermove', this.handleWindowPointerMove);
    window.addEventListener('pointerup', this.handleWindowPointerUp);
  }

  private endWindowDrag(): void {
    window.removeEventListener('pointermove', this.handleWindowPointerMove);
    window.removeEventListener('pointerup', this.handleWindowPointerUp);
  }

  private readonly handleWindowPointerMove = (event: PointerEvent): void => {
    if (!this.dragMode || !this.dragStartPoint) return;
    const point = this.pointFromEvent(event, true);
    if (!point) return;

    if (this.dragMode === 'draw') {
      const start = this.dragStartPoint;
      this.draftBox.set({
        x: Math.min(start.x, point.x),
        y: Math.min(start.y, point.y),
        width: Math.abs(point.x - start.x),
        height: Math.abs(point.y - start.y),
      });
    } else if (this.dragMode === 'move' && this.originBox && this.activeBoxId) {
      const dx = point.x - this.dragStartPoint.x;
      const dy = point.y - this.dragStartPoint.y;
      this.annotationService.update(this.activeBoxId, {
        x: clamp(this.originBox.x + dx, 0, 1 - this.originBox.width),
        y: clamp(this.originBox.y + dy, 0, 1 - this.originBox.height),
      });
    } else if (this.dragMode === 'resize' && this.originBox && this.activeBoxId && this.resizeHandle) {
      this.annotationService.update(this.activeBoxId, resizeRect(this.originBox, this.resizeHandle, point));
    }
  };

  private readonly handleWindowPointerUp = (): void => {
    if (this.dragMode === 'draw') {
      const draft = this.draftBox();
      const doc = this.workspace.selectedDocument();
      const label = this.labelService.activeLabel();
      if (draft && doc && label && draft.width > MIN_BOX_FRACTION && draft.height > MIN_BOX_FRACTION) {
        this.annotationService.add({
          documentId: doc.id,
          page: this.workspace.currentPage(),
          labelId: label.id,
          x: draft.x,
          y: draft.y,
          width: draft.width,
          height: draft.height,
          text: '',
        });
      }
      this.draftBox.set(null);
    }

    this.dragMode = null;
    this.dragStartPoint = null;
    this.originBox = null;
    this.activeBoxId = null;
    this.resizeHandle = null;
    this.endWindowDrag();
  };

  private pointFromEvent(event: PointerEvent, clampToBounds = false): Point | null {
    const overlay = this.overlayEl()?.nativeElement;
    if (!overlay) return null;
    const rect = overlay.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    let x = (event.clientX - rect.left) / rect.width;
    let y = (event.clientY - rect.top) / rect.height;
    if (clampToBounds) {
      x = clamp(x, 0, 1);
      y = clamp(y, 0, 1);
    }
    return { x, y };
  }
}
