import * as XLSX from 'xlsx';
import { Platform } from 'react-native';

export type ExportFormat = 'xlsx' | 'csv_sheets' | 'csv_cells';
export type SaveMode = 'save_as' | 'update_existing';
export type MergeStrategy = 'replace_sheet' | 'upsert_by_key';

export interface JobReportExportRow {
  report_id?: string;
  work_order_id: string;
  title?: string;
  status?: string;
  technician_name?: string;
  technician_email?: string;
  customer_name?: string;
  scheduled_for?: string;
  completed_at?: string;
  invoice_number?: string;
  invoice_status?: string;
  invoice_total?: number | string;
  summary_notes?: string;
  photo_count: number;
  photo_urls: string; // Pipe-delimited URLs (" | ") for spreadsheet readability
}

export interface PhotoExportRow {
  work_order_id: string;
  caption?: string;
  storage_path?: string;
  url?: string;
  uploaded_at?: string;
}

export interface TimeEntryExportRow {
  id: string;
  company_id?: string;
  work_order_id?: string;
  technician_id?: string;
  technician_name?: string;
  technician_email?: string;
  clock_in_at?: string;
  clock_out_at?: string;
  break_minutes?: number;
  hours_worked?: number;
  entry_type?: string;
  status?: string;
  hourly_rate?: number; // Admin-only; omitted unless includePayRates is true
  estimated_pay?: number; // Admin-only; omitted unless includePayRates is true
  notes?: string;
}

export interface SummaryExportPayload {
  companyName: string;
  exportedAtIso: string;
  timezone?: string;
  isTech?: boolean;
  includePayRates?: boolean;
  kpis: Record<string, string | number>[];
  jobReports: JobReportExportRow[];
  photos?: PhotoExportRow[];
  timeEntries: TimeEntryExportRow[];
  workOrders: Record<string, unknown>[];
  workOrderItems?: Record<string, unknown>[];
  invoices: Record<string, unknown>[];
  invoiceItems?: Record<string, unknown>[];
  estimates: Record<string, unknown>[];
  estimateItems?: Record<string, unknown>[];
  clients?: Record<string, unknown>[];
  technicians?: Record<string, unknown>[];
}

export interface ExportResult {
  status: 'saved' | 'fallback' | 'cancelled' | 'error';
  fileName: string;
  message?: string;
}

const SHEET_KEY_COLUMNS: Record<string, string[]> = {
  'Job Reports': ['report_id', 'work_order_id'],
  'Time Entries': ['id'],
  'Work Orders': ['id'],
  'Work Order Items': ['id'],
  Invoices: ['id'],
  'Invoice Items': ['id'],
  Estimates: ['id'],
  'Estimate Items': ['id'],
  Photos: ['work_order_id', 'url', 'storage_path'],
  Directory: ['directory_type', 'id'],
};

function sanitizeSheetRows(rows: Record<string, unknown>[] | undefined): Record<string, unknown>[] {
  if (!rows || rows.length === 0) {
    return [{ note: 'No records' }];
  }
  return rows;
}

function sanitizeTimeEntries(
  entries: TimeEntryExportRow[],
  isTech: boolean,
  includePayRates: boolean
): Record<string, unknown>[] {
  if (isTech || entries.length === 0) {
    return [{ note: isTech ? 'Restricted to admin/owner' : 'No records' }];
  }

  return entries.map((entry) => {
    const base: Record<string, unknown> = {
      id: entry.id,
      company_id: entry.company_id ?? '',
      work_order_id: entry.work_order_id ?? '',
      technician_id: entry.technician_id ?? '',
      technician_name: entry.technician_name ?? '',
      technician_email: entry.technician_email ?? '',
      clock_in_at: entry.clock_in_at ?? '',
      clock_out_at: entry.clock_out_at ?? '',
      break_minutes: entry.break_minutes ?? 0,
      hours_worked: entry.hours_worked ?? '',
      entry_type: entry.entry_type ?? '',
      status: entry.status ?? '',
      notes: entry.notes ?? '',
    };

    if (includePayRates) {
      base.hourly_rate = entry.hourly_rate ?? '';
      base.estimated_pay = entry.estimated_pay ?? '';
    }

    return base;
  });
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  const needsQuotes = /[",\n\r]/.test(str);
  const escaped = str.replace(/"/g, '""');
  return needsQuotes ? `"${escaped}"` : escaped;
}

function rowsToCsv(rows: Record<string, unknown>[]): string {
  const safeRows = sanitizeSheetRows(rows);
  const headers = Array.from(
    safeRows.reduce((set, row) => {
      Object.keys(row).forEach((k) => set.add(k));
      return set;
    }, new Set<string>())
  );

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...safeRows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
  ];
  return lines.join('\r\n');
}

function applyBasicSheetFormatting(ws: XLSX.WorkSheet, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const headers = Array.from(
    rows.reduce((set, r) => {
      Object.keys(r).forEach((k) => set.add(k));
      return set;
    }, new Set<string>())
  );

  ws['!cols'] = headers.map((h) => {
    const maxLen = rows.reduce((acc, r) => {
      const v = r[h];
      const len = v === null || v === undefined ? 0 : String(v).length;
      return Math.max(acc, len);
    }, h.length);
    return { wch: Math.min(Math.max(maxLen + 2, 12), 48) };
  });
}

function buildRowKey(row: Record<string, unknown>, keyCols: string[]): string | null {
  const parts = keyCols
    .map((col) => {
      const val = row[col];
      return val === undefined || val === null ? '' : String(val).trim();
    })
    .filter(Boolean);
  return parts.length > 0 ? parts.join('::') : null;
}

function mergeSheetRows(
  existingRows: Record<string, unknown>[],
  incomingRows: Record<string, unknown>[],
  sheetName: string,
  strategy: MergeStrategy = 'upsert_by_key'
): Record<string, unknown>[] {
  const cleanIncoming = sanitizeSheetRows(incomingRows);
  if (strategy === 'replace_sheet') {
    return cleanIncoming;
  }

  const keyCols = SHEET_KEY_COLUMNS[sheetName];
  if (!keyCols) {
    return cleanIncoming;
  }

  const filteredExisting = existingRows.filter(
    (r) => !(Object.keys(r).length === 1 && r.note === 'No records')
  );

  const merged = new Map<string, Record<string, unknown>>();
  const unkeyedExisting: Record<string, unknown>[] = [];

  for (const row of filteredExisting) {
    const key = buildRowKey(row, keyCols);
    if (key) {
      merged.set(key, { ...row });
    } else {
      unkeyedExisting.push(row);
    }
  }

  for (const row of cleanIncoming) {
    if (Object.keys(row).length === 1 && row.note === 'No records') continue;
    const key = buildRowKey(row, keyCols);
    if (key) {
      const prev = merged.get(key) ?? {};
      merged.set(key, { ...prev, ...row });
    } else {
      unkeyedExisting.push(row);
    }
  }

  const combined = [...merged.values(), ...unkeyedExisting];
  return combined.length > 0 ? combined : cleanIncoming;
}

function buildPreparedSheets(payload: SummaryExportPayload): Array<{
  name: string;
  rows: Record<string, unknown>[];
  mode: MergeStrategy;
}> {
  const isTech = Boolean(payload.isTech);
  const includePayRates = Boolean(payload.includePayRates) && !isTech;

  const directoryRows: Record<string, unknown>[] = isTech
    ? [{ note: 'Restricted to admin/owner' }]
    : [
        ...(payload.clients ?? []).map((c) => ({ directory_type: 'client', ...c })),
        ...(payload.technicians ?? []).map((t) => ({ directory_type: 'technician', ...t })),
      ];

  const photoRows: Record<string, unknown>[] = (payload.photos ?? []).map((p) => ({
    work_order_id: p.work_order_id,
    caption: p.caption ?? '',
    storage_path: p.storage_path ?? '',
    url: p.url ?? '',
    uploaded_at: p.uploaded_at ?? '',
  }));

  const timeEntryRows = sanitizeTimeEntries(payload.timeEntries, isTech, includePayRates);

  const sheets: Array<{ name: string; rows: Record<string, unknown>[]; mode: MergeStrategy }> = [
    {
      name: 'Summary',
      mode: 'replace_sheet',
      rows: [
        {
          company_name: payload.companyName,
          exported_at_iso: payload.exportedAtIso,
          timezone: payload.timezone ?? 'UTC',
          payroll_note: 'Draft timecard export; verify overtime/breaks/rates before payroll',
        },
        ...payload.kpis,
      ],
    },
    {
      name: 'Job Reports',
      mode: 'upsert_by_key',
      rows: payload.jobReports as unknown as Record<string, unknown>[],
    },
    { name: 'Photos', mode: 'upsert_by_key', rows: photoRows },
    { name: 'Time Entries', mode: 'upsert_by_key', rows: timeEntryRows },
    { name: 'Work Orders', mode: 'upsert_by_key', rows: payload.workOrders },
    { name: 'Work Order Items', mode: 'upsert_by_key', rows: payload.workOrderItems ?? [] },
  ];

  if (!isTech) {
    sheets.push(
      { name: 'Invoices', mode: 'upsert_by_key', rows: payload.invoices },
      { name: 'Invoice Items', mode: 'upsert_by_key', rows: payload.invoiceItems ?? [] },
      { name: 'Estimates', mode: 'upsert_by_key', rows: payload.estimates },
      { name: 'Estimate Items', mode: 'upsert_by_key', rows: payload.estimateItems ?? [] }
    );
  }

  sheets.push({ name: 'Directory', mode: 'upsert_by_key', rows: directoryRows });
  return sheets;
}

export function buildExportBytes(
  payload: SummaryExportPayload,
  format: ExportFormat
): { bytes: Uint8Array; extension: '.xlsx' | '.csv'; mime: string } {
  const isTech = Boolean(payload.isTech);
  const sheets = buildPreparedSheets(payload);

  if (format === 'xlsx') {
    const wb = XLSX.utils.book_new();

    for (const sheet of sheets) {
      const safeRows = sanitizeSheetRows(sheet.rows);
      const ws = XLSX.utils.json_to_sheet(safeRows);
      applyBasicSheetFormatting(ws, safeRows);
      XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
    }

    const written = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const bytes = written instanceof Uint8Array ? written : new Uint8Array(written as ArrayBuffer);

    return {
      bytes,
      extension: '.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  // CSV output for Sheets or Cells mode: keep sections clearly labeled and separated
  const sections: string[] = [];
  const pushSection = (title: string, rows: Record<string, unknown>[]) => {
    sections.push(`# ${title}\r\n${rowsToCsv(rows)}`);
  };

  const findRows = (name: string) => sheets.find((s) => s.name === name)?.rows ?? [];

  pushSection('SUMMARY', payload.kpis);
  pushSection('JOB_REPORTS', payload.jobReports as unknown as Record<string, unknown>[]);
  pushSection('PHOTOS', findRows('Photos'));
  pushSection('TIME_ENTRIES', findRows('Time Entries'));
  pushSection('WORK_ORDERS', payload.workOrders);

  if (!isTech) {
    pushSection('INVOICES', payload.invoices);
    pushSection('ESTIMATES', payload.estimates);
    pushSection('DIRECTORY', findRows('Directory'));
  }

  const csvText = `\uFEFF${sections.join('\r\n\r\n')}`;
  return {
    bytes: new TextEncoder().encode(csvText),
    extension: '.csv',
    mime: 'text/csv;charset=utf-8',
  };
}

export function buildExportFileName(
  companyName: string,
  format: ExportFormat,
  exportedAtIso: string
): string {
  const slug =
    companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'tekton';
  const datePart = exportedAtIso.slice(0, 10);
  const suffix = format === 'xlsx' ? 'xlsx' : format === 'csv_sheets' ? 'sheets.csv' : 'cells.csv';
  return `${slug}-export-${datePart}.${suffix}`;
}

interface PickerWritable {
  write: (data: Uint8Array | Blob | string) => Promise<void>;
  close: () => Promise<void>;
}

interface PickerFile {
  name: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

interface PickerFileHandle {
  getFile?: () => Promise<PickerFile>;
  createWritable: () => Promise<PickerWritable>;
}

interface SavePickerOptions {
  suggestedName?: string;
  startIn?: 'desktop' | 'documents' | 'downloads';
  types?: Array<{
    description: string;
    accept: Record<string, string[]>;
  }>;
}

interface OpenPickerOptions {
  multiple?: boolean;
  excludeAcceptAllOption?: boolean;
  types?: Array<{
    description: string;
    accept: Record<string, string[]>;
  }>;
}

type ShowSaveFilePickerFn = (options?: SavePickerOptions) => Promise<PickerFileHandle>;
type ShowOpenFilePickerFn = (options?: OpenPickerOptions) => Promise<PickerFileHandle[]>;

export async function mergeExistingXlsxWorkbook(
  payload: SummaryExportPayload,
  strategy: MergeStrategy = 'upsert_by_key'
): Promise<ExportResult> {
  const fileName = buildExportFileName(payload.companyName, 'xlsx', payload.exportedAtIso);

  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return {
      status: 'fallback',
      fileName,
      message: 'Merging an existing workbook is only supported on desktop web.',
    };
  }

  const openPicker = (window as unknown as { showOpenFilePicker?: ShowOpenFilePickerFn })
    .showOpenFilePicker;

  if (typeof openPicker !== 'function') {
    return {
      status: 'fallback',
      fileName,
      message: 'File picker not supported in this browser; use Save As instead.',
    };
  }

  let handle: PickerFileHandle;
  try {
    const [picked] = await openPicker({
      multiple: false,
      excludeAcceptAllOption: false,
      types: [
        {
          description: 'Excel Workbook (.xlsx)',
          accept: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
          },
        },
      ],
    });
    if (!picked) {
      return { status: 'cancelled', fileName, message: 'Export cancelled.' };
    }
    handle = picked;
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    if (name === 'AbortError') {
      return { status: 'cancelled', fileName, message: 'Export cancelled.' };
    }
    return { status: 'error', fileName, message: 'Could not open existing workbook.' };
  }

  if (typeof handle.getFile !== 'function') {
    return {
      status: 'error',
      fileName,
      message: 'Selected file handle could not be read.',
    };
  }

  const file = await handle.getFile();
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(new Uint8Array(buffer), { type: 'array' });

  const sheets = buildPreparedSheets(payload);
  for (const sheet of sheets) {
    const tabName = sheet.name.slice(0, 31);
    const existingWs = wb.Sheets[tabName];
    const existingRows = existingWs
      ? XLSX.utils.sheet_to_json<Record<string, unknown>>(existingWs, { defval: '' })
      : [];

    const mergedRows = mergeSheetRows(existingRows, sheet.rows, tabName, sheet.mode ?? strategy);
    const nextWs = XLSX.utils.json_to_sheet(mergedRows);
    applyBasicSheetFormatting(nextWs, mergedRows);
    wb.Sheets[tabName] = nextWs;

    if (!wb.SheetNames.includes(tabName)) {
      wb.SheetNames.push(tabName);
    }
  }

  const written = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const bytes = written instanceof Uint8Array ? written : new Uint8Array(written as ArrayBuffer);

  const writable = await handle.createWritable();
  await writable.write(bytes);
  await writable.close();

  return {
    status: 'saved',
    fileName: file.name,
    message: `Merged Tekton sheets into ${file.name}.`,
  };
}

export async function exportSummarySpreadsheet(
  payload: SummaryExportPayload,
  format: ExportFormat,
  saveMode: SaveMode = 'save_as'
): Promise<ExportResult> {
  if (Platform.OS === 'web' && format === 'xlsx' && saveMode === 'update_existing') {
    const mergeResult = await mergeExistingXlsxWorkbook(payload, 'upsert_by_key');
    if (mergeResult.status !== 'fallback') {
      return mergeResult;
    }
  }

  const fileName = buildExportFileName(payload.companyName, format, payload.exportedAtIso);
  const { bytes, extension, mime } = buildExportBytes(payload, format);

  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return {
      status: 'fallback',
      fileName,
      message: 'Native file saving requires expo-file-system + expo-sharing.',
    };
  }

  const picker = (window as unknown as { showSaveFilePicker?: ShowSaveFilePickerFn })
    .showSaveFilePicker;

  if (typeof picker === 'function') {
    try {
      const handle = await picker({
        suggestedName: saveMode === 'update_existing' ? undefined : fileName,
        startIn: 'documents',
        types: [
          {
            description: extension === '.xlsx' ? 'Excel Workbook (.xlsx)' : 'CSV Spreadsheet (.csv)',
            accept: { [mime]: [extension] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(bytes);
      await writable.close();
      return {
        status: 'saved',
        fileName,
        message:
          saveMode === 'update_existing'
            ? 'Updated existing file.'
            : 'Saved export file.',
      };
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      if (name === 'AbortError') {
        return { status: 'cancelled', fileName, message: 'Export cancelled.' };
      }
      // Fall through to standard browser download if picker fails
    }
  }

  const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);

  return {
    status: 'fallback',
    fileName,
    message: 'Downloaded via browser (file picker not supported in this browser).',
  };
}