import { Window } from 'happy-dom'

// documents.ts parses HTML/XML with DOMParser; tests run in Node, so borrow happy-dom's.
if (typeof globalThis.DOMParser === 'undefined') {
  const window = new Window()
  globalThis.DOMParser = window.DOMParser as unknown as typeof DOMParser
}

// pdfjs-dist references DOMMatrix at import time; text extraction never uses it.
if (typeof globalThis.DOMMatrix === 'undefined') {
  globalThis.DOMMatrix = class DOMMatrix {} as unknown as typeof DOMMatrix
}
