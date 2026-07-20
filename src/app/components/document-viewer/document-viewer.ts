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
type Color = { r: number; g: number; b: number };
type PixelBounds = { minX: number; minY: number; maxX: number; maxY: number };

const MIN_BOX_FRACTION = 0.008;
const SNAP_PADDING_PX = 3;
const SNAP_COLOR_THRESHOLD = 28;
const AUTO_SPLIT_MIN_GAP_PX = 2;
const AUTO_SPLIT_MIN_LINE_PX = 3;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Averages the region's border pixels rather than assuming white: users draw the
// draft box with some slack around the content, so the border is almost always
// background, whatever its actual color (scans, photos, dark-mode exports, ...).
function sampleEdgeColor(data: Uint8ClampedArray, width: number, height: number): Color {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  const add = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    count++;
  };
  for (let x = 0; x < width; x++) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    add(0, y);
    add(width - 1, y);
  }
  return count > 0 ? { r: r / count, g: g / count, b: b / count } : { r: 255, g: 255, b: 255 };
}

function findContentBounds(imageData: ImageData, threshold: number): PixelBounds | null {
  const { data, width, height } = imageData;
  const background = sampleEdgeColor(data, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const dr = data[i] - background.r;
      const dg = data[i + 1] - background.g;
      const db = data[i + 2] - background.b;
      if (Math.sqrt(dr * dr + dg * dg + db * db) > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  return maxX >= minX && maxY >= minY ? { minX, minY, maxX, maxY } : null;
}

/** Splits a region into one bounds box per horizontal band of content (text line): rows are
 *  classified as ink/blank against the sampled background, contiguous ink rows separated by only
 *  a small gap are merged into one band, then each band is cropped tightly to its own content on
 *  the x-axis so lines of different lengths still get snug boxes. */
function findTextLineBounds(imageData: ImageData, threshold: number): PixelBounds[] {
  const { data, width, height } = imageData;
  const background = sampleEdgeColor(data, width, height);

  const isForeground = (x: number, y: number): boolean => {
    const i = (y * width + x) * 4;
    const dr = data[i] - background.r;
    const dg = data[i + 1] - background.g;
    const db = data[i + 2] - background.b;
    return Math.sqrt(dr * dr + dg * dg + db * db) > threshold;
  };

  const rowHasContent: boolean[] = new Array(height).fill(false);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (isForeground(x, y)) {
        rowHasContent[y] = true;
        break;
      }
    }
  }

  const rawBands: Array<{ top: number; bottom: number }> = [];
  let start = -1;
  for (let y = 0; y < height; y++) {
    if (rowHasContent[y]) {
      if (start === -1) start = y;
    } else if (start !== -1) {
      rawBands.push({ top: start, bottom: y - 1 });
      start = -1;
    }
  }
  if (start !== -1) rawBands.push({ top: start, bottom: height - 1 });

  const bands: Array<{ top: number; bottom: number }> = [];
  for (const band of rawBands) {
    const last = bands[bands.length - 1];
    if (last && band.top - last.bottom - 1 <= AUTO_SPLIT_MIN_GAP_PX) {
      last.bottom = band.bottom;
    } else {
      bands.push({ ...band });
    }
  }

  const lines: PixelBounds[] = [];
  for (const band of bands) {
    if (band.bottom - band.top + 1 < AUTO_SPLIT_MIN_LINE_PX) continue;

    let minX = width;
    let maxX = -1;
    for (let y = band.top; y <= band.bottom; y++) {
      for (let x = 0; x < width; x++) {
        if (isForeground(x, y)) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    if (maxX >= minX) {
      lines.push({ minX, minY: band.top, maxX, maxY: band.bottom });
    }
  }

  return lines;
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

  protected readonly patchGridSize = computed(() => {
    const size = Math.max(1, this.workspace.patchSize()) * this.workspace.scale();
    return `${size}px ${size}px`;
  });

  protected readonly readingOrderMode = signal(false);
  protected readonly autoSplitMode = signal(false);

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
      this.workspace.patchSize.set(value);
    }
  }

  protected labelColor(labelId: string): string {
    return this.labelService.labelById(labelId)?.color ?? '#999999';
  }

  protected labelName(labelId: string): string {
    return this.labelService.labelById(labelId)?.name ?? 'Unknown label';
  }

  protected selectPaletteLabel(id: string): void {
    this.labelService.toggleActive(id);
  }

  protected toggleReadingOrderMode(): void {
    this.readingOrderMode.update((active) => !active);
    if (this.readingOrderMode()) this.autoSplitMode.set(false);
    this.annotationService.select(null);
  }

  protected resetReadingOrder(): void {
    const doc = this.workspace.selectedDocument();
    if (!doc) return;
    this.annotationService.resetReadingOrder(doc.id, this.workspace.currentPage());
  }

  protected toggleAutoSplitMode(): void {
    this.autoSplitMode.update((active) => !active);
    if (this.autoSplitMode()) this.readingOrderMode.set(false);
    this.annotationService.select(null);
  }

  protected onOverlayPointerDown(event: PointerEvent): void {
    if (this.readingOrderMode()) return;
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
    if (this.readingOrderMode()) {
      const doc = this.workspace.selectedDocument();
      if (!doc) return;
      this.annotationService.toggleReadingOrder(doc.id, this.workspace.currentPage(), box.id);
      return;
    }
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
        if (this.autoSplitMode()) {
          this.autoSplitRegion(draft, doc.id, label.id);
        } else {
          const snapped = this.snapToContent(draft);
          this.annotationService.add({
            documentId: doc.id,
            page: this.workspace.currentPage(),
            labelId: label.id,
            x: snapped.x,
            y: snapped.y,
            width: snapped.width,
            height: snapped.height,
            text: '',
            readingOrder: null,
          });
        }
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

  /** Shrinks a freshly-drawn box to the tight bounds of its content (e.g. text), so a loose
   *  drag still yields a snug box. Falls back to the drawn rect if nothing distinct is found. */
  private snapToContent(rect: Rect): Rect {
    const canvas = this.canvasEl()?.nativeElement;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return rect;

    const px = Math.round(rect.x * canvas.width);
    const py = Math.round(rect.y * canvas.height);
    const pw = Math.round(rect.width * canvas.width);
    const ph = Math.round(rect.height * canvas.height);
    if (pw < 3 || ph < 3) return rect;

    const ctx = canvas.getContext('2d');
    if (!ctx) return rect;

    let imageData: ImageData;
    try {
      imageData = ctx.getImageData(px, py, pw, ph);
    } catch {
      return rect;
    }

    const bounds = findContentBounds(imageData, SNAP_COLOR_THRESHOLD);
    if (!bounds) return rect;

    const minX = Math.max(0, bounds.minX - SNAP_PADDING_PX);
    const minY = Math.max(0, bounds.minY - SNAP_PADDING_PX);
    const maxX = Math.min(pw - 1, bounds.maxX + SNAP_PADDING_PX);
    const maxY = Math.min(ph - 1, bounds.maxY + SNAP_PADDING_PX);

    return {
      x: (px + minX) / canvas.width,
      y: (py + minY) / canvas.height,
      width: (maxX - minX + 1) / canvas.width,
      height: (maxY - minY + 1) / canvas.height,
    };
  }

  /** Detects horizontal bands of content (text lines) inside a drawn region and creates one
   *  annotation per band, each cropped to that line's own content. Falls back to a single box
   *  spanning the whole region when no distinct lines are found (e.g. a blank patch). */
  private autoSplitRegion(rect: Rect, documentId: string, labelId: string): void {
    const canvas = this.canvasEl()?.nativeElement;
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;

    const px = Math.round(rect.x * canvas.width);
    const py = Math.round(rect.y * canvas.height);
    const pw = Math.round(rect.width * canvas.width);
    const ph = Math.round(rect.height * canvas.height);
    if (pw < 3 || ph < 3) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let imageData: ImageData;
    try {
      imageData = ctx.getImageData(px, py, pw, ph);
    } catch {
      return;
    }

    const lines = findTextLineBounds(imageData, SNAP_COLOR_THRESHOLD);
    if (lines.length === 0) {
      lines.push({ minX: 0, minY: 0, maxX: pw - 1, maxY: ph - 1 });
    }

    const page = this.workspace.currentPage();
    for (const line of lines) {
      const minX = Math.max(0, line.minX - SNAP_PADDING_PX);
      const minY = Math.max(0, line.minY - SNAP_PADDING_PX);
      const maxX = Math.min(pw - 1, line.maxX + SNAP_PADDING_PX);
      const maxY = Math.min(ph - 1, line.maxY + SNAP_PADDING_PX);

      const width = (maxX - minX + 1) / canvas.width;
      const height = (maxY - minY + 1) / canvas.height;
      if (width <= MIN_BOX_FRACTION || height <= MIN_BOX_FRACTION) continue;

      this.annotationService.add({
        documentId,
        page,
        labelId,
        x: (px + minX) / canvas.width,
        y: (py + minY) / canvas.height,
        width,
        height,
        text: '',
        readingOrder: null,
      });
    }
  }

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
