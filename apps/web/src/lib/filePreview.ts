export type FilePreviewModel =
  | { kind: "text"; text: string; language?: string }
  | { kind: "table"; rows: string[][]; sheet?: string }
  | { kind: "html"; html: string }
  | { kind: "slides"; slides: string[] };

const textDecoder = new TextDecoder("utf-8", { fatal: false });

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(value);
      value = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
    } else {
      value += character;
    }
  }
  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows.slice(0, 2_000).map((item) => item.slice(0, 200));
}

function sanitizeHtml(text: string) {
  const documentValue = new DOMParser().parseFromString(text, "text/html");
  documentValue.querySelectorAll("script,style,iframe,object,embed,link,meta,base,form").forEach((node) => node.remove());
  documentValue.querySelectorAll("*").forEach((element) => {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on") || ["src", "srcset", "poster", "action", "formaction"].includes(name)) {
        element.removeAttribute(attribute.name);
      }
      if (name === "href" && !attribute.value.startsWith("#")) element.removeAttribute(attribute.name);
      if (name === "style" && /url\s*\(|expression\s*\(/i.test(attribute.value)) element.removeAttribute(attribute.name);
    }
  });
  const policy = documentValue.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";
  documentValue.head.prepend(policy);
  return `<!doctype html>${documentValue.documentElement.outerHTML}`;
}

interface ZipEntry {
  method: number;
  compressedSize: number;
  localOffset: number;
}

function zipDirectory(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let eocd = -1;
  for (let index = Math.max(0, bytes.length - 65_557); index <= bytes.length - 22; index += 1) {
    if (view.getUint32(index, true) === 0x06054b50) eocd = index;
  }
  if (eocd < 0) throw new Error("Invalid Office ZIP container");
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries = new Map<string, ZipEntry>();
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error("Invalid ZIP directory");
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = textDecoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    entries.set(name, { method, compressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function zipText(buffer: ArrayBuffer, entries: Map<string, ZipEntry>, name: string) {
  const entry = entries.get(name);
  if (!entry) return "";
  const view = new DataView(buffer);
  if (view.getUint32(entry.localOffset, true) !== 0x04034b50) throw new Error("Invalid ZIP entry");
  const nameLength = view.getUint16(entry.localOffset + 26, true);
  const extraLength = view.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const compressed = new Uint8Array(buffer, start, entry.compressedSize);
  if (entry.method === 0) return textDecoder.decode(compressed);
  if (entry.method !== 8 || typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot decompress this Office file");
  }
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return textDecoder.decode(await new Response(stream).arrayBuffer());
}

function xml(text: string) {
  return new DOMParser().parseFromString(text, "application/xml");
}

function excelColumn(reference: string) {
  const letters = reference.match(/^[A-Z]+/i)?.[0]?.toUpperCase() ?? "A";
  let value = 0;
  for (const letter of letters) value = value * 26 + letter.charCodeAt(0) - 64;
  return Math.max(0, value - 1);
}

async function previewXlsx(buffer: ArrayBuffer): Promise<FilePreviewModel> {
  const entries = zipDirectory(buffer);
  const sharedDocument = xml(await zipText(buffer, entries, "xl/sharedStrings.xml"));
  const shared = [...sharedDocument.getElementsByTagName("si")].map((item) =>
    [...item.getElementsByTagName("t")].map((node) => node.textContent ?? "").join(""),
  );
  const sheetName = [...entries.keys()].filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)).sort()[0];
  if (!sheetName) throw new Error("Workbook has no worksheet");
  const sheet = xml(await zipText(buffer, entries, sheetName));
  const rows: string[][] = [];
  for (const rowNode of [...sheet.getElementsByTagName("row")].slice(0, 2_000)) {
    const row: string[] = [];
    for (const cell of [...rowNode.getElementsByTagName("c")].slice(0, 200)) {
      const index = excelColumn(cell.getAttribute("r") ?? "A1");
      const type = cell.getAttribute("t");
      const raw = cell.getElementsByTagName("v")[0]?.textContent ??
        [...cell.getElementsByTagName("t")].map((node) => node.textContent ?? "").join("");
      row[index] = type === "s" ? (shared[Number(raw)] ?? raw) : raw;
    }
    rows.push(Array.from({ length: Math.min(Math.max(row.length, 1), 200) }, (_, index) => row[index] ?? ""));
  }
  return { kind: "table", rows, sheet: sheetName.split("/").pop() };
}

async function previewDocx(buffer: ArrayBuffer): Promise<FilePreviewModel> {
  const entries = zipDirectory(buffer);
  const documentValue = xml(await zipText(buffer, entries, "word/document.xml"));
  const paragraphs = [...documentValue.getElementsByTagName("w:p")].map((paragraph) =>
    [...paragraph.getElementsByTagName("w:t")].map((node) => node.textContent ?? "").join(""),
  );
  return { kind: "text", text: paragraphs.join("\n").trim(), language: "document" };
}

async function previewPptx(buffer: ArrayBuffer): Promise<FilePreviewModel> {
  const entries = zipDirectory(buffer);
  const names = [...entries.keys()]
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((left, right) => Number(left.match(/\d+/)?.[0]) - Number(right.match(/\d+/)?.[0]));
  const slides: string[] = [];
  for (const name of names.slice(0, 300)) {
    const slide = xml(await zipText(buffer, entries, name));
    slides.push([...slide.getElementsByTagName("a:t")].map((node) => node.textContent ?? "").join("\n"));
  }
  return { kind: "slides", slides };
}

function printableLegacyText(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const ascii = textDecoder.decode(bytes).match(/[\x20-\x7e\u4e00-\u9fff]{4,}/g) ?? [];
  const utf16 = new TextDecoder("utf-16le").decode(bytes).match(/[\x20-\x7e\u4e00-\u9fff]{4,}/g) ?? [];
  return [...new Set([...utf16, ...ascii])].slice(0, 5_000).join("\n");
}

export async function buildFilePreview(name: string, mimeType: string, buffer: ArrayBuffer): Promise<FilePreviewModel> {
  const extension = name.toLocaleLowerCase().split(".").pop() ?? "";
  if (buffer.byteLength > 25 * 1024 * 1024) throw new Error("Preview is limited to 25 MiB");
  if (extension === "xlsx") return previewXlsx(buffer);
  if (extension === "docx") return previewDocx(buffer);
  if (extension === "pptx") return previewPptx(buffer);
  if (["xls", "doc", "ppt"].includes(extension)) {
    return { kind: "text", text: printableLegacyText(buffer), language: `legacy-${extension}` };
  }
  const text = textDecoder.decode(buffer);
  if (extension === "csv" || mimeType.includes("csv")) return { kind: "table", rows: parseCsv(text) };
  if (extension === "json" || mimeType.includes("json")) {
    return { kind: "text", text: JSON.stringify(JSON.parse(text), null, 2), language: "json" };
  }
  if (extension === "html" || extension === "htm" || mimeType.includes("html")) {
    return { kind: "html", html: sanitizeHtml(text) };
  }
  if (["xml", "yaml", "yml", "md", "markdown", "txt"].includes(extension) || mimeType.startsWith("text/")) {
    return { kind: "text", text, language: extension || "text" };
  }
  throw new Error("No safe in-app preview is available for this file");
}

export function canPreviewFile(name: string, mimeType: string) {
  return /\.(?:csv|xlsx?|html?|xml|pptx?|docx?|json|ya?ml|md|markdown|txt|pdf|mp3|m4a|wav|wave|alac|flac|ogg|oga|opus|aac)$/i.test(name) ||
    /(?:text\/|audio\/|application\/pdf|json|xml|csv|officedocument|msword|ms-excel|ms-powerpoint)/i.test(mimeType);
}

export function isPdfPreview(name: string, mimeType: string) {
  return /\.pdf$/i.test(name) || mimeType.toLowerCase() === "application/pdf";
}

export function isAudioPreview(name: string, mimeType: string) {
  return /\.(?:mp3|m4a|wav|wave|alac|flac|ogg|oga|opus|aac)$/i.test(name) || mimeType.startsWith("audio/");
}
