export type Row = Record<string, unknown>;

export function asString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

export function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/[^0-9.-]/g, ''));
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return 0;
}

export function pickString(row: Row, keys: string[]): string {
  for (const key of keys) {
    const value = asString(row[key]);
    if (value) {
      return value;
    }
  }
  return '';
}

export function pickAmount(row: Row): number {
  return asNumber(row.amount ?? row.total ?? row.total_amount ?? row.grand_total ?? row.balance);
}

export function rowTitle(row: Row, fallback: string): string {
  return (
    pickString(row, [
      'title',
      'name',
      'number',
      'invoice_number',
      'estimate_number',
      'work_order_number',
      'wo_number',
      'description',
    ]) || fallback
  );
}

export function isPaidInvoice(row: Row): boolean {
  const status = pickString(row, ['status', 'payment_status']).toLowerCase();
  if (['paid', 'complete', 'completed'].includes(status)) {
    return true;
  }
  return row.paid === true || Boolean(row.paid_at);
}

export function isActiveWorkOrder(row: Row): boolean {
  const status = pickString(row, ['status']).toLowerCase();
  if (!status) {
    return true;
  }
  return !['completed', 'complete', 'done', 'cancelled', 'canceled', 'closed', 'archived'].includes(
    status,
  );
}

export function formatMoney(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    Number.isFinite(value) ? value : 0,
  );
}

export function formatDate(value: unknown): string {
  const raw = asString(value);
  if (!raw) {
    return '';
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    return raw;
  }
  return date.toLocaleDateString();
}

export function formatDateUS(value: unknown): string {
  const raw = asString(value);
  if (!raw) {
    return '';
  }
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[2]}/${match[3]}/${match[1]}`;
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    return raw;
  }
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${mm}/${dd}/${yyyy}`;
}

export function parseDateUS(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const match = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) {
    return null;
  }
  const mm = match[1].padStart(2, '0');
  const dd = match[2].padStart(2, '0');
  const yyyy = match[3];
  const check = new Date(`${yyyy}-${mm}-${dd}T00:00:00`);
  if (Number.isNaN(check.getTime())) {
    return null;
  }
  return `${yyyy}-${mm}-${dd}`;
}

export function formatTime12h(time24: unknown): string {
  const raw = asString(time24);
  if (!raw || !raw.includes(':')) {
    return '';
  }
  const [hStr, mStr] = raw.split(':');
  const h = Number(hStr);
  if (!Number.isFinite(h)) {
    return raw;
  }
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${hour12}:${mStr.padStart(2, '0')} ${suffix}`;
}

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}