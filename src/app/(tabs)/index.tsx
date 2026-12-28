import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';

import { ThemedText } from '@/components/themed-text';
import { Badge, Button, Card, EmptyState, Screen, TextField } from '@/components/ui';
import { useSession } from '@/context/session';
import { useSupabaseList } from '@/hooks/use-supabase-list';
import { useUserRole } from '@/hooks/use-user-role';
import { supabase } from '../../../lib/supabase';
import { errorMessage, formatMoney, pickString, type Row } from '@/utils/format';
import {
  exportSummarySpreadsheet,
  type ExportFormat,
  type JobReportExportRow,
  type PhotoExportRow,
  type SaveMode,
  type SummaryExportPayload,
  type TimeEntryExportRow,
} from '../../utils/exportSummary';

function extractPhotoUrls(row: Row): string[] {
  const candidates = [row.photo_urls, row.photos, row.image_urls, row.attachments];
  const urls: string[] = [];

  for (const field of candidates) {
    if (Array.isArray(field)) {
      for (const item of field) {
        if (typeof item === 'string' && item.trim()) {
          urls.push(item.trim());
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const candidate = obj.url ?? obj.publicUrl ?? obj.public_url ?? obj.storage_path;
          if (typeof candidate === 'string' && candidate.trim()) {
            urls.push(candidate.trim());
          }
        }
      }
    } else if (typeof field === 'string' && field.trim()) {
      for (const part of field.split(/[|,]/)) {
        if (part.trim()) urls.push(part.trim());
      }
    }
  }

  return Array.from(new Set(urls));
}

function parseStartNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

export default function SummaryScreen() {
  const { session, signOut } = useSession();
  const { isTech, isAdminTech, ownerUserId, techName } = useUserRole();
  const companyUserId = ownerUserId ?? session?.user.id;
  const invoices = useSupabaseList('invoices');
  const workOrders = useSupabaseList('work_orders');
  const estimates = useSupabaseList('estimates');
  const timeEntries = useSupabaseList('time_entries');
  const technicians = useSupabaseList('technicians');

  const [showProfile, setShowProfile] = useState(false);
  const [companyName, setCompanyName] = useState('Tekton Field Services');
  const [companyPhone, setCompanyPhone] = useState('');
  const [companyEmail, setCompanyEmail] = useState('');
  const [companyAddress, setCompanyAddress] = useState('');
  const [defaultRate, setDefaultRate] = useState('95');
  const [paymentLink, setPaymentLink] = useState('');
  const [woStartNumber, setWoStartNumber] = useState('');
  const [invoiceStartNumber, setInvoiceStartNumber] = useState('');

  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [exportFormat, setExportFormat] = useState<ExportFormat>('xlsx');
  const [saveMode, setSaveMode] = useState<SaveMode>('save_as');
  const [includePayRates, setIncludePayRates] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  async function loadProfile() {
    if (!companyUserId || isTech) return;
    const { data } = await supabase
      .from('company_profiles')
      .select('*')
      .eq('user_id', companyUserId)
      .maybeSingle();

    if (data) {
      setCompanyName(data.company_name || 'Tekton Field Services');
      setCompanyPhone(data.phone || '');
      setCompanyEmail(data.email || '');
      setCompanyAddress(data.address || '');
      setDefaultRate(String(data.default_billable_rate ?? 95));
      setPaymentLink(data.payment_link ?? '');
      setWoStartNumber(
        data.work_order_start_number ? String(data.work_order_start_number) : ''
      );
      setInvoiceStartNumber(
        data.invoice_start_number ? String(data.invoice_start_number) : ''
      );

      setLogoUrl(data.logo_url || null);
    }
  }

  useEffect(() => {
    void loadProfile();
  }, [session?.user.id, isTech]);

  async function pickLogo() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission Needed', 'Allow photo library access to pick a logo.');
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      quality: 0.5,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (res.canceled || !res.assets?.[0]) return;
    try {
      const uid = session?.user.id ?? 'anon';
      const resp = await fetch(res.assets[0].uri);
      const blob = await resp.blob();
      const path = `${uid}/logo_${Date.now()}.jpg`;
      const { error } = await supabase.storage
        .from('job-assets')
        .upload(path, blob, { contentType: 'image/jpeg' });
      if (error) throw error;
      const { data } = supabase.storage.from('job-assets').getPublicUrl(path);
      setLogoUrl(data.publicUrl);
    } catch (err) {
      Alert.alert('Logo Upload Failed', errorMessage(err));
    }
  }

  async function saveProfile() {
    if (!session?.user.id) return;
    setSavingProfile(true);
    try {
      const parsedWoStart = parseStartNumber(woStartNumber);
      const parsedInvoiceStart = parseStartNumber(invoiceStartNumber);

      const { error } = await supabase.from('company_profiles').upsert({
        user_id: session.user.id,
        company_name: companyName.trim() || 'Tekton Field Services',
        phone: companyPhone.trim() || null,
        email: companyEmail.trim() || null,
        address: companyAddress.trim() || null,
        default_billable_rate: Number(defaultRate) || 95,
        logo_url: logoUrl,
        updated_at: new Date().toISOString(),
        payment_link: paymentLink.trim() || null,
        work_order_start_number: parsedWoStart,
        invoice_start_number: parsedInvoiceStart,
      });
      if (error) throw error;
      setWoStartNumber(parsedWoStart > 0 ? String(parsedWoStart) : '');
      setInvoiceStartNumber(parsedInvoiceStart > 0 ? String(parsedInvoiceStart) : '');
      setShowProfile(false);
      Alert.alert('Saved', 'Company profile updated!');
    } catch (err) {
      Alert.alert('Save Error', errorMessage(err));
    } finally {
      setSavingProfile(false);
    }
  }

  const paidInvoices = invoices.rows.filter((r) => Boolean(r.is_paid));
  const unpaidInvoices = invoices.rows.filter((r) => !r.is_paid);
  const totalRevenue = sumTotal(paidInvoices);
  const unpaidAmount = sumTotal(unpaidInvoices);

  const openWorkOrders = workOrders.rows.filter((r) => !r.is_complete);
  const pendingEstimates = estimates.rows.filter(
    (r) => pickString(r, ['status']).toLowerCase() !== 'approved'
  );
  const pendingEstValue = sumTotal(pendingEstimates);

  const activePunches = timeEntries.rows.filter((te) => !te.clock_out_at);
  const techMap = new Map(technicians.rows.map((t) => [String(t.id), t]));

  const loading =
    workOrders.loading ||
    timeEntries.loading ||
    (!isTech && (invoices.loading || estimates.loading));
  const anyError =
    workOrders.error ?? (!isTech ? (invoices.error ?? estimates.error) : null);

  function refreshAll() {
    void workOrders.refresh();
    void timeEntries.refresh();
    void technicians.refresh();
    if (!isTech) {
      void loadProfile();
      void invoices.refresh();
      void estimates.refresh();
    }
  }

  async function buildExportPayload(): Promise<SummaryExportPayload> {
    if (!companyUserId) {
      throw new Error('Missing company account context for export.');
    }

    const exportedAtIso = new Date().toISOString();
    const timezone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Denver';

    const invoiceById = new Map(invoices.rows.map((inv) => [String(inv.id), inv]));
    const workOrderById = new Map(workOrders.rows.map((wo) => [String(wo.id), wo]));

    // Fetch supplemental tables not already loaded by useSupabaseList
    const [jobReportsRes, clientsRes, woItemsRes, invItemsRes, estItemsRes] =
      await Promise.all([
        supabase.from('job_reports').select('*').limit(2000),
        isTech
          ? Promise.resolve({ data: [] as Row[], error: null })
          : supabase.from('clients').select('*').limit(2000),
        supabase.from('work_order_items').select('*').limit(5000),
        isTech
          ? Promise.resolve({ data: [] as Row[], error: null })
          : supabase.from('invoice_items').select('*').limit(5000),
        isTech
          ? Promise.resolve({ data: [] as Row[], error: null })
          : supabase.from('estimate_items').select('*').limit(5000),
      ]);

    const jobReportRows = (jobReportsRes.data ?? []) as Row[];
    const clientRows = (clientsRes.data ?? []) as Row[];
    const clientMap = new Map(clientRows.map((c) => [String(c.id), c]));

    const photos: PhotoExportRow[] = [];
    const jobReports: JobReportExportRow[] = (
      jobReportRows.length > 0 ? jobReportRows : workOrders.rows
    ).map((row) => {
      const workOrderId = String(row.work_order_id ?? row.id ?? '');
      const wo = workOrderById.get(workOrderId) ?? row;
      const techId = String(row.technician_id ?? wo.technician_id ?? '');
      const tech = techMap.get(techId);
      const clientId = String(wo.client_id ?? row.client_id ?? '');
      const client = clientMap.get(clientId);
      const invoiceId = String(wo.invoice_id ?? row.invoice_id ?? '');
      const inv = invoiceById.get(invoiceId);

      const urls = Array.from(
        new Set([...extractPhotoUrls(row), ...extractPhotoUrls(wo)])
      );
      for (const url of urls) {
        photos.push({
          work_order_id: workOrderId,
          caption: pickString(row, ['title', 'summary', 'notes']) || undefined,
          storage_path: url.startsWith('http') ? undefined : url,
          url: url.startsWith('http') ? url : undefined,
          uploaded_at: pickString(row, ['created_at', 'updated_at']) || undefined,
        });
      }

      return {
        report_id: jobReportRows.length > 0 ? String(row.id ?? '') : undefined,
        work_order_id: workOrderId,
        title: pickString(row, ['title']) || pickString(wo, ['title', 'summary']),
        status: pickString(row, ['status']) || (wo.is_complete ? 'completed' : 'open'),
        technician_name: tech ? pickString(tech, ['name']) : '',
        technician_email: tech ? pickString(tech, ['email']) : '',
        customer_name: client ? pickString(client, ['name', 'company_name']) : '',
        scheduled_for: pickString(wo, ['scheduled_at', 'scheduled_for']),
        completed_at: pickString(row, ['completed_at']) || pickString(wo, ['completed_at']),
        invoice_number: inv ? pickString(inv, ['invoice_number', 'number', 'id']) : '',
        invoice_status: inv ? (inv.is_paid ? 'paid' : 'unpaid') : '',
        invoice_total: inv ? Number(inv.total_amount ?? 0) : '',
        summary_notes: pickString(row, ['notes', 'summary', 'description']),
        photo_count: urls.length,
        photo_urls: urls.join(' | '),
      };
    });

    const formattedTimeEntries: TimeEntryExportRow[] = timeEntries.rows.map((te) => {
      const techId = String(te.technician_id ?? '');
      const tech = techMap.get(techId);
      const hours =
        te.hours_worked !== undefined && te.hours_worked !== null
          ? Number(te.hours_worked)
          : undefined;
      const rate =
        te.hourly_rate !== undefined && te.hourly_rate !== null
          ? Number(te.hourly_rate)
          : Number(defaultRate) || undefined;

      return {
        id: String(te.id ?? ''),
        company_id: String(companyUserId),
        work_order_id: te.work_order_id ? String(te.work_order_id) : undefined,
        technician_id: techId || undefined,
        technician_name: tech ? pickString(tech, ['name']) : '',
        technician_email: tech ? pickString(tech, ['email']) : '',
        clock_in_at: te.clock_in_at ? String(te.clock_in_at) : undefined,
        clock_out_at: te.clock_out_at ? String(te.clock_out_at) : undefined,
        break_minutes: Number(te.break_minutes ?? 0),
        hours_worked: hours,
        entry_type: pickString(te, ['entry_type', 'type']) || 'labor',
        status: pickString(te, ['status']) || (te.clock_out_at ? 'completed' : 'active'),
        hourly_rate: rate,
        estimated_pay:
          hours !== undefined && rate !== undefined ? Number((hours * rate).toFixed(2)) : undefined,
        notes: pickString(te, ['notes']),
      };
    });

    const kpis = isTech
      ? [
          { metric: 'Assigned Jobs', value: workOrders.rows.length },
          { metric: 'Open Work Orders', value: openWorkOrders.length },
          { metric: 'Active Shifts', value: activePunches.length },
        ]
      : [
          { metric: 'Open Work Orders', value: openWorkOrders.length },
          { metric: 'Total Work Orders', value: workOrders.rows.length },
          { metric: 'Collected Revenue', value: totalRevenue },
          { metric: 'Paid Invoices', value: paidInvoices.length },
          { metric: 'Unpaid Balance', value: unpaidAmount },
          { metric: 'Unpaid Invoices', value: unpaidInvoices.length },
          { metric: 'Pending Estimates', value: pendingEstimates.length },
          { metric: 'Pending Estimate Value', value: pendingEstValue },
        ];

    return {
      companyName: companyName || 'Tekton Field Services',
      exportedAtIso,
      timezone,
      isTech,
      includePayRates: !isTech && !isAdminTech && includePayRates,
      kpis,
      jobReports,
      photos,
      timeEntries: formattedTimeEntries,
      workOrders: workOrders.rows as Record<string, unknown>[],
      workOrderItems: (woItemsRes.data ?? []) as Record<string, unknown>[],
      invoices: invoices.rows as Record<string, unknown>[],
      invoiceItems: (invItemsRes.data ?? []) as Record<string, unknown>[],
      estimates: estimates.rows as Record<string, unknown>[],
      estimateItems: (estItemsRes.data ?? []) as Record<string, unknown>[],
      clients: clientRows as Record<string, unknown>[],
      technicians: technicians.rows as Record<string, unknown>[],
    };
  }

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    setExportStatus(null);
    try {
      const payload = await buildExportPayload();
      const result = await exportSummarySpreadsheet(payload, exportFormat, saveMode);
      if (result.status === 'cancelled') {
        setExportStatus('Export cancelled.');
      } else if (
        Platform.OS === 'web' &&
        exportFormat !== 'xlsx' &&
        saveMode === 'update_existing' &&
        result.status === 'saved'
      ) {
        setExportStatus('CSV replaces the picked file rather than merging sections.');
      } else {
        setExportStatus(result.message ?? `Exported ${result.fileName}`);
      }
    } catch (err) {
      const msg = errorMessage(err);
      setExportStatus(msg);
      Alert.alert('Export Failed', msg);
    } finally {
      setExporting(false);
    }
  }

  return (
    <Screen refreshing={loading} onRefresh={refreshAll}>
      <View style={styles.headerRow}>
        {!isTech && logoUrl ? <Image source={{ uri: logoUrl }} style={styles.logo} /> : null}
        <View style={styles.headerText}>
          <ThemedText type="subtitle">
            {isTech ? `Welcome, ${techName || 'Technician'}` : companyName}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {session?.user.email ?? 'Signed in'} {isTech ? '• Field Technician' : ''}
          </ThemedText>
        </View>
      </View>

      <View style={styles.exportToolbar}>
        <View style={styles.exportGroup}>
          <ThemedText type="small" themeColor="textSecondary">Format</ThemedText>
          <View style={styles.pillRow}>
            {(
              [
                { key: 'xlsx', label: 'Excel (.xlsx)' },
                { key: 'csv_sheets', label: 'CSV (Sections)' },
              ] as const
            ).map((opt) => {
              const active = exportFormat === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => setExportFormat(opt.key)}
                  style={[styles.pill, active && styles.pillActive]}
                >
                  <ThemedText type="small" style={active ? styles.pillTextActive : undefined}>
                    {opt.label}
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>
        </View>

        {Platform.OS === 'web' ? (
          <View style={styles.exportGroup}>
            <ThemedText type="small" themeColor="textSecondary">File</ThemedText>
            <View style={styles.pillRow}>
              <Pressable
                onPress={() => setSaveMode('save_as')}
                style={[styles.pill, saveMode === 'save_as' && styles.pillActive]}
              >
                <ThemedText
                  type="small"
                  style={saveMode === 'save_as' ? styles.pillTextActive : undefined}
                >
                  Save As
                </ThemedText>
              </Pressable>
              <Pressable
                onPress={() => setSaveMode('update_existing')}
                style={[styles.pill, saveMode === 'update_existing' && styles.pillActive]}
              >
                <ThemedText
                  type="small"
                  style={saveMode === 'update_existing' ? styles.pillTextActive : undefined}
                >
                  Update Existing
                </ThemedText>
              </Pressable>
            </View>
          </View>
        ) : null}

        {!isTech && !isAdminTech ? (
          <Pressable
            onPress={() => setIncludePayRates((v) => !v)}
            style={[styles.pill, includePayRates && styles.pillActive]}
          >
            <ThemedText type="small" style={includePayRates ? styles.pillTextActive : undefined}>
              {includePayRates ? 'Pay Rates: On' : 'Pay Rates: Off'}
            </ThemedText>
          </Pressable>
        ) : null}

        <Pressable
          onPress={() => void handleExport()}
          disabled={exporting || !companyUserId}
          style={[styles.exportBtn, (exporting || !companyUserId) && styles.exportBtnDisabled]}
        >
          {exporting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <ThemedText type="small" style={styles.exportBtnText}>
              Export
            </ThemedText>
          )}
        </Pressable>

        {Platform.OS !== 'web' ? (
          <ThemedText type="small" themeColor="textSecondary" style={styles.exportHint}>
            iOS/Android: export file support is web-only for now (merge requires desktop browser).
          </ThemedText>
        ) : null}

        {exportStatus ? (
          <ThemedText type="small" themeColor="textSecondary" style={styles.exportStatus}>
            {exportStatus}
          </ThemedText>
        ) : null}
      </View>

      {!isTech && !isAdminTech ? (
        <Button
          label={showProfile ? 'Close Company Settings' : 'Company Profile & Branding'}
          variant="ghost"
          onPress={() => setShowProfile((v) => !v)}
        />
      ) : null}

      {!isTech && !isAdminTech && showProfile ? (
        <Card>
          <ThemedText type="smallBold">Company Profile</ThemedText>
          <Button
            label={logoUrl ? 'Change Company Logo' : '+ Upload Company Logo'}
            variant="ghost"
            onPress={() => void pickLogo()}
          />
          <TextField label="Company Name" value={companyName} onChangeText={setCompanyName} />
          <TextField
            label="Business Phone"
            keyboardType="phone-pad"
            placeholder="(555) 123-4567"
            value={companyPhone}
            onChangeText={setCompanyPhone}
          />
          <TextField
            label="Business Email"
            autoCapitalize="none"
            keyboardType="email-address"
            placeholder="billing@company.com"
            value={companyEmail}
            onChangeText={setCompanyEmail}
          />
          <TextField
            label="Business Address"
            placeholder="Denver, CO"
            value={companyAddress}
            onChangeText={setCompanyAddress}
          />
          <TextField
            label="Default Billable Rate ($/hr)"
            keyboardType="decimal-pad"
            value={defaultRate}
            onChangeText={setDefaultRate}
          />
          <TextField
            label="Work Order Start Number (blank = 0)"
            keyboardType="number-pad"
            placeholder="0"
            value={woStartNumber}
            onChangeText={setWoStartNumber}
          />
          <TextField
            label="Invoice Start Number (blank = 0)"
            keyboardType="number-pad"
            placeholder="0"
            value={invoiceStartNumber}
            onChangeText={setInvoiceStartNumber}
          />
          <TextField
            label="Payment Link"
            placeholder="https://pay.stripe.com/1234567890"
            value={paymentLink}
            onChangeText={setPaymentLink}
          />
          <Button
            label="Save Company Profile"
            loading={savingProfile}
            onPress={() => void saveProfile()}
          />
        </Card>
      ) : null}

      {activePunches.length > 0 ? (
        <Card>
          <View style={styles.rowTop}>
            <ThemedText type="smallBold">
              {isTech ? 'Your Active Shift' : 'Active Clocked-In Techs'}
            </ThemedText>
            <Badge label={`${activePunches.length} On-Site`} tone="warning" />
          </View>
          {activePunches.map((te, idx) => {
            const tech = te.technician_id ? techMap.get(String(te.technician_id)) : null;
            const name = tech ? pickString(tech, ['name']) : 'Technician';
            const started = te.clock_in_at
              ? new Date(String(te.clock_in_at)).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : '';
            return (
              <ThemedText key={String(te.id ?? idx)} type="small" themeColor="textSecondary">
                - {name} — clocked in at {started}
              </ThemedText>
            );
          })}
        </Card>
      ) : null}

      <View style={styles.grid}>
        <StatCard
          label={isTech ? 'Your Assigned Jobs' : 'Open Work Orders'}
          value={String(openWorkOrders.length)}
          detail={`${workOrders.rows.length} total jobs`}
        />
        {!isTech ? (
          <>
            <StatCard
              label="Collected Revenue"
              value={formatMoney(totalRevenue)}
              detail={`${paidInvoices.length} paid invoices`}
            />
            <StatCard
              label="Unpaid Balance"
              value={formatMoney(unpaidAmount)}
              detail={`${unpaidInvoices.length} unpaid invoices`}
            />
            <StatCard
              label="Pending Estimates"
              value={String(pendingEstimates.length)}
              detail={`${formatMoney(pendingEstValue)} pipeline`}
            />
          </>
        ) : null}
      </View>

      {anyError ? <EmptyState title="Could not load dashboard" detail={anyError} /> : null}

      <Button label="Sign Out" variant="secondary" onPress={() => void signOut()} />
    </Screen>
  );
}

function StatCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card style={styles.stat}>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
      <ThemedText type="subtitle">{value}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {detail}
      </ThemedText>
    </Card>
  );
}

function sumTotal(rows: Row[]) {
  return rows.reduce((sum, r) => sum + (Number(r.total_amount) || 0), 0);
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerText: { flex: 1, gap: 2 },
  logo: { width: 48, height: 48, borderRadius: 10, backgroundColor: '#0F172A' },
  exportToolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  exportGroup: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pillRow: { flexDirection: 'row', gap: 4 },
  pill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  pillActive: { borderColor: '#2563EB', backgroundColor: '#DBEAFE' },
  pillTextActive: { color: '#1D4ED8', fontWeight: '600' },
  exportBtn: {
    marginLeft: 'auto',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 6,
    backgroundColor: '#0F172A',
  },
  exportBtnDisabled: { opacity: 0.5 },
  exportBtnText: { color: '#FFFFFF', fontWeight: '600' },
  exportHint: { width: '100%', fontSize: 12 },
  exportStatus: { width: '100%' },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  grid: { gap: 12 },
  stat: { minHeight: 100, justifyContent: 'center' },
});