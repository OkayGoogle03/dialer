import ExcelJS from 'exceljs';

export const LEAD_COLUMNS = ['name', 'phone', 'email', 'company', 'source', 'remarks'] as const;
export type LeadColumn = (typeof LEAD_COLUMNS)[number];
export type LeadRow = Partial<Record<LeadColumn, string>> & { row: number; extra?: Record<string, string> };
/** One of the company's own fields: a column headed with its name, in either language, fills it. */
export interface ExtraColumn { key: string; label: string; labelHi: string | null }
const heading = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

export const MAX_LEAD_ROWS = 5000;
export const MAX_LEAD_FILE_BYTES = 5 * 1024 * 1024;

const ALIASES: Record<string, LeadColumn> = {
  name: 'name', 'full name': 'name', 'customer name': 'name', customer: 'name',
  phone: 'phone', mobile: 'phone', 'mobile number': 'phone', 'mobile no': 'phone', 'phone number': 'phone', contact: 'phone', 'contact number': 'phone',
  email: 'email', 'email id': 'email', 'e-mail': 'email',
  company: 'company', organisation: 'company', organization: 'company',
  source: 'source', 'lead source': 'source',
  remarks: 'remarks', notes: 'remarks', remark: 'remarks',
};

export class LeadFileError extends Error {}

/** Splits CSV text into rows. Handles quotes, doubled quotes, line breaks inside quotes, a BOM, and , ; or tab as the separator. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].map((s) => ({ s, n: first.split(s).length })).sort((a, b) => b.n - a.n)[0].s;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Turns the table (first row = headers) into lead rows. Row numbers are the line numbers a person sees in the sheet. */
export function rowsFromTable(table: string[][], extra: ExtraColumn[] = []): LeadRow[] {
  const header = (table[0] ?? []).map((h) => ALIASES[h.trim().toLowerCase()]);
  // a standard heading wins over a field of the same name
  const own = (table[0] ?? []).map((h, i) => (header[i] ? undefined : extra.find((f) => heading(h) === heading(f.label) || (!!f.labelHi && heading(h) === heading(f.labelHi)))?.key));
  if (!header.includes('name') || !header.includes('phone')) throw new LeadFileError('The first row must have the column headings Name and Phone (Email, Company, Source and Remarks are optional).');
  const out: LeadRow[] = [];
  for (let r = 1; r < table.length; r++) {
    const cells = table[r];
    if (cells.every((c) => c.trim() === '')) continue;
    const lead: LeadRow = { row: r + 1 };
    header.forEach((col, i) => { if (col && !lead[col]) lead[col] = (cells[i] ?? '').trim(); });
    own.forEach((key, i) => { const value = (cells[i] ?? '').trim(); if (key && value && !lead.extra?.[key]) lead.extra = { ...lead.extra, [key]: value }; });
    out.push(lead);
    if (out.length > MAX_LEAD_ROWS) throw new LeadFileError(`A file can have at most ${MAX_LEAD_ROWS} leads. Split it and upload it in parts.`);
  }
  if (!out.length) throw new LeadFileError('The file has no lead rows.');
  return out;
}

const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String((v as { text: unknown }).text ?? '');
    if ('result' in v) return String((v as { result: unknown }).result ?? '');
    if (v instanceof Date) return v.toISOString();
  }
  return String(v);
};

export async function readLeadFile(name: string, buf: Buffer, extra: ExtraColumn[] = []): Promise<LeadRow[]> {
  if (/\.csv$/i.test(name)) return rowsFromTable(parseCsv(buf.toString('utf8')), extra);
  if (/\.xls$/i.test(name)) throw new LeadFileError('Legacy .xls files are not supported. Save the file as .xlsx or .csv.');
  if (!/\.xlsx$/i.test(name)) throw new LeadFileError('Only .xlsx and .csv files are supported.');
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) throw new LeadFileError('The file is not a valid .xlsx workbook.');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ExcelJS.Buffer); } catch { throw new LeadFileError('The workbook could not be read; it may be corrupted.'); }
  const ws = wb.worksheets[0];
  if (!ws) throw new LeadFileError('The workbook has no worksheets.');
  const table: string[][] = [];
  const rows = Math.min(ws.rowCount, MAX_LEAD_ROWS + 50);
  const cols = Math.min(ws.columnCount, 50);
  for (let r = 1; r <= rows; r++) {
    const line: string[] = [];
    for (let c = 1; c <= cols; c++) line.push(cellText(ws.getRow(r).getCell(c).value));
    table.push(line);
  }
  return rowsFromTable(table, extra);
}

/** A cell that starts with = + - @ would run as a formula when the CSV is opened in Excel, so it is made plain text. */
export const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
