export type DocumentKind = 'pdf' | 'image';

export interface LoadedDocument {
  id: string;
  name: string;
  path: string;
  kind: DocumentKind;
  file: File;
  /** Object URL for direct rendering (images) or download/debug use. */
  url: string;
  /** 1 for images; number of pages for PDFs. */
  pageCount: number;
}
