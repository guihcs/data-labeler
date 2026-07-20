export interface BoxAnnotation {
  id: string;
  documentId: string;
  /** 1-based page number; always 1 for images. */
  page: number;
  labelId: string;
  /** Normalized (0..1) position/size relative to the rendered page/image. */
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}
