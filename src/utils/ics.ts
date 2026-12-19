import * as FileSystem from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatIcsLocalDateTime(date: Date): string {
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}${pad2(date.getMinutes())}00`
  );
}

function parseStartTimeParts(rawTime?: string | null): { hours: number; minutes: number } {
  const trimmed = (rawTime ?? '').trim();
  if (!trimmed) return { hours: 9, minutes: 0 };

  // Handle "HH:mm" or "H:mm" (24-hour)
  const twentyFourMatch = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (twentyFourMatch) {
    const hours = Math.min(23, Math.max(0, Number(twentyFourMatch[1])));
    const minutes = Math.min(59, Math.max(0, Number(twentyFourMatch[2])));
    return { hours, minutes };
  }

  // Handle "h:mm AM/PM" or "h AM/PM"
  const twelveMatch = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i.exec(trimmed);
  if (twelveMatch) {
    let hours = Number(twelveMatch[1]) % 12;
    const minutes = twelveMatch[2] ? Math.min(59, Math.max(0, Number(twelveMatch[2]))) : 0;
    if (twelveMatch[3].toUpperCase() === 'PM') hours += 12;
    return { hours: Math.min(23, Math.max(0, hours)), minutes };
  }

  return { hours: 9, minutes: 0 };
}

export interface WorkOrderInviteInput {
  uid: string;
  workOrderNumber?: string | number | null;
  clientName: string;
  description?: string | null;
  serviceAddress?: string | null;
  scheduledDate?: string | null; // YYYY-MM-DD
  scheduledTime?: string | null; // e.g. "09:00" or "9:30 AM"
  durationMinutes?: number | null;
}

export function buildWorkOrderIcs(input: WorkOrderInviteInput): string {
  const datePart = (input.scheduledDate || new Date().toISOString().slice(0, 10)).split('T')[0];
  const [yStr, mStr, dStr] = datePart.split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = (Number(mStr) || 1) - 1;
  const day = Number(dStr) || 1;

  const { hours, minutes } = parseStartTimeParts(input.scheduledTime);
  const startDate = new Date(year, month, day, hours, minutes, 0);
  const durationMins = Math.max(15, Number(input.durationMinutes) || 120);
  const endDate = new Date(startDate.getTime() + durationMins * 60000);

  const nowStamp = formatIcsLocalDateTime(new Date());
  const dtStart = formatIcsLocalDateTime(startDate);
  const dtEnd = formatIcsLocalDateTime(endDate);

  const woLabel = input.workOrderNumber ? `WO #${input.workOrderNumber}` : 'Work Order';
  const summary = `${woLabel} - ${input.clientName}`;
  const descriptionParts = [input.description?.trim(), `Client: ${input.clientName}`].filter(Boolean);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Tekton//WorkOrderInvite//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${input.uid}@tekton.app`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(summary)}`,
  ];

  if (input.serviceAddress?.trim()) {
    lines.push(`LOCATION:${escapeIcsText(input.serviceAddress.trim())}`);
  }
  if (descriptionParts.length > 0) {
    lines.push(`DESCRIPTION:${escapeIcsText(descriptionParts.join('\n'))}`);
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}

function sanitizeIcsFilename(filename: string): string {
  const withoutExt = filename.trim().replace(/\.ics$/i, '');
  const safe = withoutExt.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return `${safe || 'work-order'}.ics`;
}

type ModernFileSystemModule = {
  Paths?: {
    cache?: { uri?: string };
    document?: { uri?: string };
  };
  File?: new (dir: unknown, name: string) => {
    uri: string;
    write: (content: string) => void;
  };
  cacheDirectory?: string | null;
  documentDirectory?: string | null;
  EncodingType?: { UTF8?: string };
  writeAsStringAsync?: (
    fileUri: string,
    content: string,
    options?: { encoding?: string }
  ) => Promise<void>;
};

async function writeIcsToLocalFile(safeName: string, icsContent: string): Promise<string> {
  const fsModule = FileSystem as unknown as ModernFileSystemModule;

  // Prefer Expo SDK 54+ FileSystem.Paths / File when present
  const modernDir = fsModule.Paths?.cache ?? fsModule.Paths?.document;
  if (modernDir && fsModule.File) {
    const file = new fsModule.File(modernDir, safeName);
    file.write(icsContent);
    return file.uri;
  }

  // Fallback for legacy expo-file-system APIs
  const baseDir = fsModule.cacheDirectory ?? fsModule.documentDirectory;
  if (!baseDir || !fsModule.writeAsStringAsync) {
    throw new Error('No local file directory available to save calendar invite.');
  }

  const normalizedDir = baseDir.endsWith('/') ? baseDir : `${baseDir}/`;
  const fileUri = `${normalizedDir}${safeName}`;
  await fsModule.writeAsStringAsync(fileUri, icsContent, {
    encoding: fsModule.EncodingType?.UTF8 ?? 'utf8',
  });
  return fileUri;
}

export async function shareOrDownloadIcs(filename: string, icsContent: string): Promise<void> {
  const safeName = sanitizeIcsFilename(filename);

  if (Platform.OS === 'web') {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return;
  }

  const fileUri = await writeIcsToLocalFile(safeName, icsContent);

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new Error('Sharing is not available on this device.');
  }

  await Sharing.shareAsync(fileUri, {
    mimeType: 'text/calendar',
    dialogTitle: 'Share Calendar Invite (.ics)',
    UTI: 'com.apple.ical.ics',
  });
}

export async function openIcsOnDevice(filename: string, icsContent: string): Promise<void> {
  const safeName = sanitizeIcsFilename(filename);

  if (Platform.OS === 'web') {
    await shareOrDownloadIcs(safeName, icsContent);
    return;
  }

  const fileUri = await writeIcsToLocalFile(safeName, icsContent);

  if (Platform.OS === 'android') {
    try {
      const contentUri = await getContentUriAsync(fileUri);
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: contentUri,
        type: 'text/calendar',
        flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
      });
      return;
    } catch {
      // Fall back to the share sheet if no calendar app handles VIEW
    }
  }

  await shareOrDownloadIcs(safeName, icsContent);
}