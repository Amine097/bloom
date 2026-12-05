// The pages of a PDF drawn as pictures (JPEG) with pdf.js, for ChatGPT: Codex cannot open a PDF, but
// it sees pictures. Two uses: sheets sent along with a Notebook prompt (sheetsOf in assistant-core.js,
// each page under its "PAGE n" label), and one picture per slide in a fiche's folder (fiche-run.js).
import { loadPdfjs } from "./viewer.js";
import { sheetsOf } from "./assistant-core.js";

const LONG_SIDE = 1400, LABEL = 40, QUALITY = 0.8;

/** Opens a PDF (a Blob); the caller ends with `doc.destroy()`. */
export async function openPdf(blob) {
  const pdf = await loadPdfjs();
  const bytes = new Uint8Array(await (blob.arrayBuffer ? blob.arrayBuffer() : new Response(blob).arrayBuffer()));
  return pdf.getDocument({ data: bytes, isEvalSupported: false, verbosity: 0 }).promise;
}

/** Pages `numbers` of `doc` under each other on one picture, each below its label when `label`. → Blob (JPEG) */
export async function drawPages(doc, numbers, { label = true } = {}) {
  const side = numbers.length > 1 ? LONG_SIDE * 0.8 : LONG_SIDE;
  const parts = [];
  for (const n of numbers) {
    const page = await doc.getPage(n), v = page.getViewport({ scale: 1 });
    parts.push({ page, n, view: page.getViewport({ scale: side / Math.max(v.width, v.height) }) });
  }
  const top = label ? LABEL : 0;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(Math.max(...parts.map(p => p.view.width)));
  canvas.height = Math.ceil(parts.reduce((h, p) => h + p.view.height + top, 0));
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let y = 0;
  for (const { page, n, view } of parts) {
    if (label) {
      ctx.fillStyle = "#222";
      ctx.fillRect(0, y, canvas.width, top);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 26px sans-serif";
      ctx.textBaseline = "middle";
      ctx.fillText(`PAGE ${n}`, 16, y + top / 2);
    }
    // a canvas of its own (pdf.js resets the one it draws on); "print": it does not wait for the
    // window to be on screen, as "display" does
    const own = document.createElement("canvas");
    own.width = Math.ceil(view.width);
    own.height = Math.ceil(view.height);
    await page.render({ canvasContext: own.getContext("2d", { alpha: false }), viewport: view, intent: "print" }).promise;
    ctx.drawImage(own, 0, y + top);
    own.width = own.height = 0; // frees its memory at once (WebKit keeps it otherwise)
    page.cleanup();
    y += top + Math.ceil(view.height);
  }
  const blob = await new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error("The page could not be drawn."))), "image/jpeg", QUALITY));
  canvas.width = canvas.height = 0;
  return blob;
}

/** Every page of the PDF on at most SHEETS_MAX pictures, in order; null when it is too long or cannot be drawn. */
export async function pdfSheets(blob) {
  let doc;
  try {
    doc = await openPdf(blob);
    const sheets = sheetsOf(doc.numPages);
    if (!sheets) return null;
    const out = [];
    for (const numbers of sheets) out.push(await drawPages(doc, numbers));
    return out;
  } catch (e) {
    console.warn(e);
    return null;
  } finally {
    doc?.destroy();
  }
}
