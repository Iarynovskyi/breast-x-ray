// Мінімальні типи для бібліотек без власних декларацій (лише те, що використовує MediScan).

declare module 'pdfmake' {
  interface FontFamily {
    normal: Uint8Array | string;
    bold: Uint8Array | string;
    italics: Uint8Array | string;
    bolditalics: Uint8Array | string;
  }
  interface OutputDocument {
    getBuffer(): Promise<Buffer>;
  }
  const pdfmake: {
    setFonts(fonts: Record<string, FontFamily>): void;
    setUrlAccessPolicy(fn: (url: string) => boolean): void;
    setLocalAccessPolicy(fn: (path: string) => boolean): void;
    createPdf(doc: Record<string, unknown>): OutputDocument;
  };
  export default pdfmake;
}

declare module 'wawoff2' {
  export function decompress(input: Uint8Array): Promise<Uint8Array>;
}
