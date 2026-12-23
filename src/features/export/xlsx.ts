import type { ExportArtifact, ExportRecord } from "./types.ts";
import { parseExportDate, stripInvalidXmlChars } from "./text-safety.ts";
import { pollLines, pollTotal } from "./document-page.ts";
import { describeMediaCapture } from "./assets.ts";
import { buildStoreZip } from "./zip-store.ts";
import { normalizePostLanguage } from "./language.ts";

const ENCODER = new TextEncoder();

/** What a spreadsheet says about a post beyond the first columns. New ones go last, here too. */
export const CONTEXT_COLUMNS = ["createdAt", "authorId", "parentId", "quoteHandle", "quoteText", "poll", "communityNote", "altText"];

export function contextCells(record: ExportRecord): string[] {
  const { poll, quote } = record;
  const total = poll ? pollTotal(poll) : "";
  return [
    parseExportDate(record.createdAt)?.toISOString() ?? "",
    record.authorId ?? "",
    record.parentId ?? "",
    quote?.handle ?? "",
    quote?.text ?? "",
    poll ? `${pollLines(poll).join(" | ")}${total ? ` (${total})` : ""}` : "",
    record.birdwatch ?? "",
    record.media.map((media) => media.altText).filter(Boolean).join(" | ")
  ];
}

export function formatXlsx(records: readonly ExportRecord[]): ExportArtifact {
  const sheetRows: string[][] = [
    [
      "tweetId",
      "handle",
      "displayName",
      "capturedAt",
      "surface",
      "permalink",
      "language",
      "text",
      "mediaUrls",
      "mediaStatus",
      "mediaManifest",
      "textState",
      ...CONTEXT_COLUMNS
    ]
  ];
  for (const record of records) {
    const captures = record.media.map((media) => describeMediaCapture(media, record.capturedAt));
    sheetRows.push([
      record.tweetId ?? "",
      record.handle ?? "",
      record.displayName ?? "",
      record.capturedAt,
      record.surface,
      record.permalink ?? "",
      normalizePostLanguage(record.language) ?? "",
      record.text,
      captures.map((media) => media.sourceUrl).filter(Boolean).join("|"),
      captures.map((media) => media.status).join("|"),
      JSON.stringify(captures),
      record.textState ?? "",
      ...contextCells(record)
    ]);
  }

  const sheetXml = buildSheetXml(sheetRows);
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Tweets" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;

  const archive = buildStoreZip([
    { filename: "[Content_Types].xml", data: ENCODER.encode(contentTypesXml) },
    { filename: "_rels/.rels", data: ENCODER.encode(rootRelsXml) },
    { filename: "xl/_rels/workbook.xml.rels", data: ENCODER.encode(workbookRelsXml) },
    { filename: "xl/workbook.xml", data: ENCODER.encode(workbookXml) },
    { filename: "xl/worksheets/sheet1.xml", data: ENCODER.encode(sheetXml) }
  ]);

  return {
    filename: "tweets.xlsx",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    data: archive
  };
}

function buildSheetXml(rows: readonly string[][]): string {
  const xmlRows: string[] = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    const cells: string[] = [];
    for (let c = 0; c < row.length; c++) {
      const value = row[c] ?? "";
      const cellRef = `${columnLetter(c)}${r + 1}`;
      cells.push(`<c r="${cellRef}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`);
    }
    xmlRows.push(`<row r="${r + 1}">${cells.join("")}</row>`);
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows.join("")}</sheetData></worksheet>`;
}

function columnLetter(index: number): string {
  let label = "";
  let n = index;
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

function escapeXml(value: string): string {
  // XML 1.0 forbids most C0 controls outright; leaving one in produces a workbook that
  // Excel refuses to open with a generic "unreadable content" error.
  return stripInvalidXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
