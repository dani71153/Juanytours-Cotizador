PDF.js 6.5.438, Mozilla Foundation, Apache-2.0 (see LICENSE).
Source: https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz

The original legacy/build modules are retained. The .js copies wrap each module
in an IIFE, replace import.meta.url with document.currentScript?.src and expose
the final exports as globalThis.pdfjsLib / globalThis.pdfjsWorker. This allows
the app to read local PDFs even when index.html is opened via file://, without
fetching modules or running a cross-origin worker. Both scripts load on demand.
Only text extraction is used; no PDF JavaScript is executed.
