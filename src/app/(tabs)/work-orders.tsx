import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Alert, Image, Platform, Pressable, StyleSheet, View } from 'react-native';

import { SignaturePad } from '@/components/signature-pad';
import { ThemedText } from '@/components/themed-text';
import { Badge, Button, Card, EmptyState, Screen, TextField } from '@/components/ui';
import { useSession } from '@/context/session';
import { useSupabaseList } from '@/hooks/use-supabase-list';
import { useUserRole } from '@/hooks/use-user-role';
import { clockInWithLocation } from '@/services/timeTracking';
import { buildWorkOrderIcs, openIcsOnDevice, shareOrDownloadIcs } from '@/utils/ics';
import { errorMessage, formatDateUS, formatTime12h, parseDateUS, pickString, type Row } from '@/utils/format';
import { getClockInLocation } from '@/utils/location';
import { supabase } from '../../../lib/supabase';

const DURATIONS = [
  { label: '1 hr', minutes: 60 },
  { label: '2 hrs', minutes: 120 },
  { label: '3 hrs', minutes: 180 },
  { label: '4 hrs', minutes: 240 },
];

export default function WorkOrdersScreen() {
  const { session } = useSession();
  const { isTech, ownerUserId } = useUserRole();
  const companyUserId = ownerUserId ?? session?.user.id;
  const currentUserId = session?.user.id ?? null;

  const workOrders = useSupabaseList('work_orders');
  const clients = useSupabaseList('clients');
  const technicians = useSupabaseList('technicians');
  const timeEntries = useSupabaseList('time_entries');
  const invoices = useSupabaseList('invoices');

  const todayUS = formatDateUS(new Date().toISOString().slice(0, 10));

  const [techFilter, setTechFilter] = useState<string>('ALL');

  const [showNew, setShowNew] = useState(false);
  const [clientSearch, setClientSearch] = useState('');
  const [clientId, setClientId] = useState<string | null>(null);
  const [techId, setTechId] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [desc, setDesc] = useState('');
  const [schedDate, setSchedDate] = useState(todayUS);
  const [customStartTime, setCustomStartTime] = useState('9:00 AM');
  const [durationMins, setDurationMins] = useState(120);
  const [savingNew, setSavingNew] = useState(false);

  const [clockingId, setClockingId] = useState<string | null>(null);
  const [clockError, setClockError] = useState<string | null>(null);
  const [deletingWoId, setDeletingWoId] = useState<string | null>(null);
  const [invitingWoId, setInvitingWoId] = useState<string | null>(null);
  const [openingIcsWoId, setOpeningIcsWoId] = useState<string | null>(null);
  const [reportWoId, setReportWoId] = useState<string | null>(null);
  const [jobDate, setJobDate] = useState(todayUS);
  const [hoursWorked, setHoursWorked] = useState('');
  const [actualSupplies, setActualSupplies] = useState('');
  const [workPerformed, setWorkPerformed] = useState('');
  const [photoUris, setPhotoUris] = useState<string[]>([]);
  const [signatureSvg, setSignatureSvg] = useState<string | null>(null);
  const [savingReport, setSavingReport] = useState(false);
  const [invoicingId, setInvoicingId] = useState<string | null>(null);
  const [openWoId, setOpenWoId] = useState<string | null>(null);
  const [woItems, setWoItems] = useState<Row[]>([]);
  const [woReport, setWoReport] = useState<Row | null>(null);

  const [editingWoId, setEditingWoId] = useState<string | null>(null);
  const [editAddress, setEditAddress] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editCustomTime, setEditCustomTime] = useState('9:00 AM');
  const [editDuration, setEditDuration] = useState(120);
  const [savingEdit, setSavingEdit] = useState(false);

  const clientMap = new Map(clients.rows.map((c) => [String(c.id), c]));
  const techMap = new Map(technicians.rows.map((t) => [String(t.id), t]));
  const invoicedWoIds = new Set(invoices.rows.map((inv) => String(inv.work_order_id ?? '')).filter(Boolean));

  const visibleWorkOrders = isTech
    ? workOrders.rows
    : workOrders.rows.filter((wo) => {
        if (techFilter === 'ALL') return true;
        if (techFilter === 'UNASSIGNED') return !wo.technician_id;
        return String(wo.technician_id ?? '') === techFilter;
      });

  async function pickPhoto(useCamera: boolean) {
    const perm = useCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission Needed', 'Allow camera/photo access to attach job photos.');
      return;
    }
    const res = useCamera
      ? await ImagePicker.launchCameraAsync({ quality: 0.4, allowsEditing: false })
      : await ImagePicker.launchImageLibraryAsync({ quality: 0.4, allowsMultipleSelection: true });
    if (!res.canceled && res.assets) {
      setPhotoUris((prev) => [...prev, ...res.assets.map((a) => a.uri)]);
    }
  }

  async function uploadAssets(woId: string) {
    const uid = companyUserId ?? 'anon';
    const uploadedPhotos: string[] = [];
    for (let i = 0; i < photoUris.length; i++) {
      const resp = await fetch(photoUris[i]);
      const blob = await resp.blob();
      const path = `${uid}/${woId}/photo_${Date.now()}_${i}.jpg`;
      const { error } = await supabase.storage.from('job-assets').upload(path, blob, { contentType: 'image/jpeg' });
      if (!error) {
        const { data } = supabase.storage.from('job-assets').getPublicUrl(path);
        uploadedPhotos.push(data.publicUrl);
      }
    }
    let sigUrl: string | null = null;
    if (signatureSvg) {
      const sigPath = `${uid}/${woId}/sig_${Date.now()}.svg`;
      const { error } = await supabase.storage.from('job-assets').upload(sigPath, signatureSvg, { contentType: 'image/svg+xml' });
      if (!error) {
        sigUrl = supabase.storage.from('job-assets').getPublicUrl(sigPath).data.publicUrl;
      }
    }
    return { uploadedPhotos, sigUrl };
  }

  function buildWorkOrderCalendarFile(wo: Row, clientName: string) {
    const woId = String(wo.id);
    const dateStr = pickString(wo, ['scheduled_date']) || new Date().toISOString().slice(0, 10);
    const timeStr = pickString(wo, ['scheduled_time']) || '9:00 AM';
    const mins = Number(wo.duration_minutes) || 120;

    const icsContent = buildWorkOrderIcs({
      uid: woId,
      workOrderNumber: wo.work_order_number as string | number | null,
      clientName,
      description: pickString(wo, ['description']),
      serviceAddress: pickString(wo, ['service_address']),
      scheduledDate: dateStr,
      scheduledTime: timeStr,
      durationMinutes: mins,
    });

    const fileName = `WO-${String(wo.work_order_number ?? woId.slice(0, 8))}.ics`;
    return { fileName, icsContent };
  }

  async function handleSendCalendarInvite(wo: Row, clientName: string) {
    const woId = String(wo.id);
    setInvitingWoId(woId);
    try {
      const { fileName, icsContent } = buildWorkOrderCalendarFile(wo, clientName);
      await shareOrDownloadIcs(fileName, icsContent);
    } catch (err) {
      Alert.alert('Calendar Invite Error', errorMessage(err));
    } finally {
      setInvitingWoId(null);
    }
  }

  async function handleOpenCalendarFile(wo: Row, clientName: string) {
    const woId = String(wo.id);
    setOpeningIcsWoId(woId);
    try {
      const { fileName, icsContent } = buildWorkOrderCalendarFile(wo, clientName);
      await openIcsOnDevice(fileName, icsContent);
    } catch (err) {
      Alert.alert('Calendar File Error', errorMessage(err));
    } finally {
      setOpeningIcsWoId(null);
    }
  }

  async function handleClockIn(wo: Row) {
    const woId = String(wo.id);
    if (clockingId === woId) return;
    setClockError(null);
    setClockingId(woId);
    try {
      if (!companyUserId || !currentUserId) {
        throw new Error('Missing company or user session; please reload and try again.');
      }
      const created = await clockInWithLocation({
        companyUserId,
        userId: currentUserId,
        workOrderId: woId,
      });
      await timeEntries.refresh();
      const recordedAddress =
        pickString(created as Row, ['clock_in_address']) ||
        `${Number((created as Row).clock_in_latitude ?? 0).toFixed(4)}, ${Number((created as Row).clock_in_longitude ?? 0).toFixed(4)}`;
      Alert.alert('Clocked In', `Recorded at ${recordedAddress}`);
    } catch (err) {
      const msg = errorMessage(err);
      setClockError(msg);
      Alert.alert('Clock In Error', msg);
    } finally {
      setClockingId(null);
    }
  }

  async function handleClockOut(wo: Row, activeEntry: Row) {
    const woId = String(wo.id);
    if (clockingId === woId) return;
    setClockError(null);
    setClockingId(woId);
    try {
      const loc = await getClockInLocation();
      const now = new Date();
      const startRaw = activeEntry.clock_in_at ?? activeEntry.clocked_in_at;
      const start = new Date(String(startRaw));
      const hrs = Math.max(0.01, Math.round(((now.getTime() - start.getTime()) / 3600000) * 100) / 100);
      const { error } = await supabase
        .from('time_entries')
        .update({
          clock_out_at: now.toISOString(),
          clock_out_latitude: loc.latitude,
          clock_out_longitude: loc.longitude,
          clock_out_address: loc.address,
          total_hours: hrs,
        })
        .eq('id', String(activeEntry.id));
      if (error) throw error;
      await timeEntries.refresh();
      Alert.alert('Clocked Out', `Logged ${hrs} hrs at ${loc.address}`);
    } catch (err) {
      const msg = errorMessage(err);
      setClockError(msg);
      Alert.alert('Clock Out Error', msg);
    } finally {
      setClockingId(null);
    }
  }

  function startEditWo(wo: Row) {
    const woId = String(wo.id);
    if (editingWoId === woId) {
      setEditingWoId(null);
      return;
    }
    const existingTime = pickString(wo, ['scheduled_time']);
    setEditingWoId(woId);
    setEditAddress(pickString(wo, ['service_address']));
    setEditDesc(pickString(wo, ['description']));
    setEditDate(formatDateUS(wo.scheduled_date));
    setEditCustomTime(existingTime ? formatTime12h(existingTime) : '9:00 AM');
    setEditDuration(Number(wo.duration_minutes) || 120);
    if (openWoId !== woId) {
      void loadWoRecords(woId);
    }
  }

  async function saveEditWo(woId: string) {
    const isoDate = editDate.trim() ? parseDateUS(editDate) : null;
    if (editDate.trim() && !isoDate) {
      Alert.alert('Invalid Date', 'Enter the date as MM/DD/YYYY (e.g. 12/15/2026).');
      return;
    }
    setSavingEdit(true);
    try {
      const trimmedTime = editCustomTime.trim();
      const { error } = await supabase
        .from('work_orders')
        .update({
          service_address: editAddress.trim() || null,
          description: editDesc.trim() || null,
          scheduled_date: isoDate,
          scheduled_time: trimmedTime || null,
          duration_minutes: editDuration,
        })
        .eq('id', woId);
      if (error) throw error;
      setEditingWoId(null);
      await workOrders.refresh();
    } catch (err) {
      Alert.alert('Save Failed', errorMessage(err));
    } finally {
      setSavingEdit(false);
    }
  }

  async function loadWoRecords(woId: string) {
    void technicians.refresh();
    const [itemsRes, repRes] = await Promise.all([
      supabase.from('work_order_items').select('*').eq('work_order_id', woId),
      supabase.from('job_reports').select('*').eq('work_order_id', woId),
    ]);
    const reps = (repRes.data ?? []) as Row[];
    setWoItems((itemsRes.data ?? []) as Row[]);
    setWoReport(reps.length > 0 ? reps[reps.length - 1] : null);
  }

  async function toggleWoRecords(woId: string) {
    if (openWoId === woId) {
      setOpenWoId(null);
      return;
    }
    setOpenWoId(woId);
    await loadWoRecords(woId);
  }

  async function onCreateWo() {
    if (!clientId || !desc.trim()) {
      Alert.alert('Missing Info', 'Select a client and enter a description.');
      return;
    }
    const isoDate = schedDate.trim() ? parseDateUS(schedDate) : null;
    if (schedDate.trim() && !isoDate) {
      Alert.alert('Invalid Date', 'Enter the scheduled date as MM/DD/YYYY (e.g. 12/15/2026).');
      return;
    }
    setSavingNew(true);
    try {
      const trimmedTime = customStartTime.trim() || '9:00 AM';
      const { error } = await supabase.from('work_orders').insert({
        user_id: companyUserId,
        client_id: clientId,
        technician_id: techId,
        service_address: address.trim() || null,
        description: desc.trim(),
        scheduled_date: isoDate,
        scheduled_time: trimmedTime,
        duration_minutes: durationMins,
        is_complete: false,
      });
      if (error) throw error;
      setShowNew(false);
      setDesc('');
      setClientId(null);
      setTechId(null);
      setClientSearch('');
      setCustomStartTime('9:00 AM');
      await workOrders.refresh();
    } catch (err) {
      Alert.alert('Error', errorMessage(err));
    } finally {
      setSavingNew(false);
    }
  }

  async function assignTech(woId: string, tId: string) {
    const { error } = await supabase
      .from('work_orders')
      .update({ technician_id: tId })
      .eq('id', woId);
    if (error) {
      Alert.alert('Assignment Failed', errorMessage(error));
      return;
    }
    await workOrders.refresh();
  }

  async function submitReport(wo: Row) {
    if (!workPerformed.trim()) {
      Alert.alert('Missing Notes', 'Describe the work performed.');
      return;
    }
    const isoJobDate = jobDate.trim() ? parseDateUS(jobDate) : new Date().toISOString().slice(0, 10);
    if (!isoJobDate) {
      Alert.alert('Invalid Date', 'Enter the job date as MM/DD/YYYY.');
      return;
    }
    setSavingReport(true);
    try {
      const woId = String(wo.id);
      const { uploadedPhotos, sigUrl } = await uploadAssets(woId);
      const { error: repErr } = await supabase.from('job_reports').insert({
        user_id: companyUserId,
        work_order_id: woId,
        technician_id: wo.technician_id || null,
        job_date: isoJobDate,
        hours_worked: Number(hoursWorked) || 0,
        actual_supplies_cost: Number(actualSupplies) || 0,
        work_performed: workPerformed.trim(),
        photo_urls: uploadedPhotos,
        customer_signature_url: sigUrl,
      });
      if (repErr) throw repErr;
      await supabase.from('work_orders').update({ is_complete: true }).eq('id', woId);
      setReportWoId(null);
      setHoursWorked('');
      setActualSupplies('');
      setWorkPerformed('');
      setPhotoUris([]);
      setSignatureSvg(null);
      await workOrders.refresh();
      Alert.alert('Job Completed', `Work Order #${wo.work_order_number} marked complete!`);
    } catch (err) {
      Alert.alert('Report Error', errorMessage(err));
    } finally {
      setSavingReport(false);
    }
  }

  async function generateInvoice(wo: Row) {
    const woId = String(wo.id);
    if (invoicedWoIds.has(woId)) {
      Alert.alert('Already Invoiced', `Work Order #${wo.work_order_number ?? ''} already has an invoice.`);
      return;
    }
    setInvoicingId(woId);
    try {
      const [{ data: reps, error: repFetchErr }, { data: prof }] = await Promise.all([
        supabase.from('job_reports').select('*').eq('work_order_id', woId),
        companyUserId
          ? supabase.from('company_profiles').select('default_billable_rate').eq('user_id', companyUserId).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      if (repFetchErr) throw repFetchErr;
      const rep = reps && reps.length > 0 ? reps[reps.length - 1] : null;
      const tech = wo.technician_id ? techMap.get(String(wo.technician_id)) : null;
      const fallbackRate = Number(prof?.default_billable_rate) || 95;
      const rate = Number(tech?.billable_rate) || fallbackRate;
      const hours = Number(rep?.hours_worked) || 0;
      const supplies = Number(rep?.actual_supplies_cost) || 0;
      const laborCost = hours * rate;
      const total = laborCost + supplies;
      const today = new Date().toISOString().slice(0, 10);

      const { data: inv, error: invErr } = await supabase
        .from('invoices')
        .insert({
          user_id: companyUserId,
          work_order_id: woId,
          client_id: wo.client_id,
          service_address: wo.service_address,
          description: wo.description || null,
          job_date: rep?.job_date || wo.scheduled_date || today,
          bill_date: today,
          supplies_cost: supplies,
          labor_cost: laborCost,
          total_amount: total,
          is_paid: false,
        })
        .select()
        .single();
      if (invErr) throw invErr;

      const itemsToInsert = [];
      if (hours > 0) {
        itemsToInsert.push({
          invoice_id: inv.id,
          item_type: 'Labor',
          description: rep?.work_performed || wo.description || 'Field Labor',
          quantity: hours,
          unit_price: rate,
        });
      }
      if (supplies > 0) {
        itemsToInsert.push({
          invoice_id: inv.id,
          item_type: 'Material',
          description: 'Actual Supplies / Materials',
          quantity: 1,
          unit_price: supplies,
        });
      }
      if (itemsToInsert.length > 0) {
        const { error: itemErr } = await supabase.from('invoice_items').insert(itemsToInsert);
        if (itemErr) throw itemErr;
      }

      await invoices.refresh();
      Alert.alert('Invoice Generated', `Invoice #${inv.invoice_number} created for $${total.toFixed(2)}!`);
    } catch (err) {
      Alert.alert('Invoice Error', errorMessage(err));
    } finally {
      setInvoicingId(null);
    }
  }

  async function performDeleteWo(wo: Row) {
    const woId = String(wo.id);
    setDeletingWoId(woId);
    try {
      const [itemsRes, logsRes, reportsRes] = await Promise.all([
        supabase.from('work_order_items').delete().eq('work_order_id', woId),
        supabase.from('time_entries').delete().eq('work_order_id', woId),
        supabase.from('job_reports').delete().eq('work_order_id', woId),
      ]);
      const childErr = itemsRes.error || logsRes.error || reportsRes.error;
      if (childErr) {
        Alert.alert('Delete Failed (Related Records)', errorMessage(childErr));
        return;
      }

      const { data, error } = await supabase
        .from('work_orders')
        .delete()
        .eq('id', woId)
        .select();
      if (error) {
        Alert.alert('Delete Failed', errorMessage(error));
        return;
      }
      if (!data || data.length === 0) {
        Alert.alert(
          'Nothing Deleted',
          'No matching work order row was deleted (check RLS DELETE policies, linked invoices, or ID).',
        );
        return;
      }

      await workOrders.refresh();
    } finally {
      setDeletingWoId(null);
    }
  }

  function confirmDeleteWo(wo: Row) {
    const title = `Delete Work Order #${wo.work_order_number ?? ''}?`;
    const message = 'This will permanently remove this work order, its line items, time logs, and job reports.';

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) {
        void performDeleteWo(wo);
      }
      return;
    }

    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void performDeleteWo(wo);
        },
      },
    ]);
  }

  return (
    <Screen
      refreshing={workOrders.loading}
      onRefresh={() => {
        void workOrders.refresh();
        void clients.refresh();
        void technicians.refresh();
        void timeEntries.refresh();
        void invoices.refresh();
      }}>
      <View style={styles.header}>
        <ThemedText type="subtitle">{isTech ? 'My Assigned Jobs' : 'Work Orders'}</ThemedText>
        {!isTech ? (
          <Button
            label={showNew ? 'Cancel' : '+ New Work Order'}
            variant={showNew ? 'ghost' : 'primary'}
            onPress={() => {
              if (!showNew) {
                void clients.refresh();
                void technicians.refresh();
              }
              setShowNew((v) => !v);
            }}
          />
        ) : null}
      </View>

      {clockError ? (
        <ThemedText type="small" style={styles.errorText}>
          {clockError}
        </ThemedText>
      ) : null}

      {!isTech ? (
        <View style={styles.filterBox}>
          <ThemedText type="smallBold">Filter by Technician</ThemedText>
          <View style={styles.chipRow}>
            <Pressable
              onPress={() => setTechFilter('ALL')}
              style={[styles.chip, techFilter === 'ALL' && styles.chipActive]}>
              <ThemedText type="smallBold" style={techFilter === 'ALL' ? styles.chipTextActive : undefined}>
                All Techs
              </ThemedText>
            </Pressable>
            <Pressable
              onPress={() => setTechFilter('UNASSIGNED')}
              style={[styles.chip, techFilter === 'UNASSIGNED' && styles.chipActive]}>
              <ThemedText type="smallBold" style={techFilter === 'UNASSIGNED' ? styles.chipTextActive : undefined}>
                Unassigned
              </ThemedText>
            </Pressable>
            {technicians.rows.map((t) => {
              const tId = String(t.id);
              const active = techFilter === tId;
              return (
                <Pressable
                  key={tId}
                  onPress={() => setTechFilter(tId)}
                  style={[styles.chip, active && styles.chipActive]}>
                  <ThemedText type="smallBold" style={active ? styles.chipTextActive : undefined}>
                    {pickString(t, ['name']) || 'Tech'}
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {!isTech && showNew ? (
        <Card>
          <TextField label="Search Client" placeholder="Type name, business, or address..." value={clientSearch} onChangeText={setClientSearch} />
          <View style={styles.chipRow}>
            {clients.rows
              .filter((c) => {
                const id = String(c.id);
                if (clientId === id) return true;
                const q = clientSearch.trim().toLowerCase();
                if (!q) return false;
                return [pickString(c, ['business_name']), pickString(c, ['contact_name']), pickString(c, ['address_1'])]
                  .join(' ')
                  .toLowerCase()
                  .includes(q);
              })
              .slice(0, 8)
              .map((c) => {
                const id = String(c.id);
                const active = clientId === id;
                return (
                  <Pressable
                    key={id}
                    onPress={() => {
                      setClientId(id);
                      setAddress([pickString(c, ['address_1']), pickString(c, ['address_2'])].filter(Boolean).join(', '));
                    }}
                    style={[styles.chip, active && styles.chipActive]}>
                    <ThemedText type="smallBold" style={active ? styles.chipTextActive : undefined}>
                      {pickString(c, ['business_name']) || pickString(c, ['contact_name']) || 'Client'}
                    </ThemedText>
                  </Pressable>
                );
              })}
          </View>
          <TextField label="Service Address" value={address} onChangeText={setAddress} />
          <TextField label="Description" placeholder="Scope of work" value={desc} onChangeText={setDesc} />
          <TextField label="Scheduled Date (MM/DD/YYYY)" placeholder="12/15/2026" value={schedDate} onChangeText={setSchedDate} />

          <ThemedText type="smallBold">Custom Start Time</ThemedText>
          <View style={styles.chipRow}>
            <Pressable style={[styles.chip, styles.chipActive]}>
              <ThemedText type="smallBold" style={styles.chipTextActive}>Custom</ThemedText>
            </Pressable>
          </View>
          <TextField
            label="Start Time"
            placeholder="e.g. 9:30 AM or 13:15"
            value={customStartTime}
            onChangeText={setCustomStartTime}
          />

          <ThemedText type="smallBold">Estimated Duration</ThemedText>
          <View style={styles.chipRow}>
            {DURATIONS.map((d) => {
              const active = durationMins === d.minutes;
              return (
                <Pressable key={d.minutes} onPress={() => setDurationMins(d.minutes)} style={[styles.chip, active && styles.chipActive]}>
                  <ThemedText type="smallBold" style={active ? styles.chipTextActive : undefined}>{d.label}</ThemedText>
                </Pressable>
              );
            })}
          </View>

          <Button label="Save Work Order" loading={savingNew} onPress={() => void onCreateWo()} />
        </Card>
      ) : null}

      {workOrders.error ? <EmptyState title="Could not load work orders" detail={workOrders.error} /> : null}
      {!workOrders.error && !workOrders.loading && visibleWorkOrders.length === 0 ? (
        <EmptyState
          title="No work orders yet"
          detail={
            isTech
              ? 'No jobs assigned to you yet.'
              : techFilter !== 'ALL'
                ? 'No work orders match the selected technician filter.'
                : 'Convert an estimate or create one above.'
          }
        />
      ) : null}

      {visibleWorkOrders.map((wo) => {
        const woId = String(wo.id);
        const client = clientMap.get(String(wo.client_id));
        const clientName = client ? pickString(client, ['business_name']) || pickString(client, ['contact_name']) : 'Client';
        const tech = wo.technician_id ? techMap.get(String(wo.technician_id)) : null;
        const done = Boolean(wo.is_complete);
        const isInvoiced = invoicedWoIds.has(woId);
        const woLogs = timeEntries.rows.filter((te) => String(te.work_order_id) === woId);
        const activePunch = woLogs.find((te) => !te.clock_out_at);
        const loggedHrs = woLogs.reduce((sum, te) => sum + (Number(te.total_hours) || 0), 0);
        const savedPhotos = Array.isArray(woReport?.photo_urls) ? (woReport.photo_urls as string[]) : [];
        const schedDisplay = wo.scheduled_date
          ? `${formatDateUS(wo.scheduled_date)}${wo.scheduled_time ? ` at ${formatTime12h(wo.scheduled_time)}` : ''}`
          : 'Unscheduled';
        const isClockingThisWo = clockingId === woId;

        return (
          <Card key={woId}>
            <View style={styles.rowTop}>
              <ThemedText type="smallBold">WO #{String(wo.work_order_number ?? '')} - {clientName}</ThemedText>
              <Badge label={done ? 'Completed' : activePunch ? 'Clocked In' : 'Open'} tone={done ? 'neutral' : 'warning'} />
            </View>
            {pickString(wo, ['description']) ? <ThemedText type="small">{pickString(wo, ['description'])}</ThemedText> : null}
            {pickString(wo, ['service_address']) ? <ThemedText type="small" themeColor="textSecondary">{pickString(wo, ['service_address'])}</ThemedText> : null}
            <ThemedText type="small" themeColor="textSecondary">Scheduled: {schedDisplay}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Tech: {tech ? pickString(tech, ['name']) : 'Unassigned'} {loggedHrs > 0 ? `• ${loggedHrs.toFixed(2)} hrs logged` : ''}
            </ThemedText>

            {!isTech && !done && technicians.rows.length > 0 ? (
              <View style={styles.chipRow}>
                {technicians.rows.map((t) => {
                  const tId = String(t.id);
                  const active = String(wo.technician_id) === tId;
                  return (
                    <Pressable key={tId} onPress={() => void assignTech(woId, tId)} style={[styles.chip, active && styles.chipActive]}>
                      <ThemedText type="smallBold" style={active ? styles.chipTextActive : undefined}>{pickString(t, ['name'])}</ThemedText>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <View style={styles.btnGrid}>
              {!done ? (
                <Pressable
                  style={[
                    styles.actionBtn,
                    activePunch ? styles.clockOutBtn : styles.greenBtn,
                    isClockingThisWo && styles.btnDisabled,
                  ]}
                  disabled={isClockingThisWo}
                  onPress={() => void (activePunch ? handleClockOut(wo, activePunch) : handleClockIn(wo))}>
                  {isClockingThisWo ? (
                    <View style={styles.loadingRow}>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                      <ThemedText type="smallBold" style={styles.greenBtnText}>Locating...</ThemedText>
                    </View>
                  ) : (
                    <ThemedText type="smallBold" style={styles.greenBtnText}>
                      {activePunch ? 'Clock Out (Address)' : 'Clock In (Address)'}
                    </ThemedText>
                  )}
                </Pressable>
              ) : null}

              {!done && reportWoId !== woId ? (
                <Pressable
                  style={[styles.actionBtn, styles.greenBtn]}
                  onPress={() => {
                    setReportWoId(woId);
                    setJobDate(todayUS);
                    setWorkPerformed(pickString(wo, ['description']));
                    setPhotoUris([]);
                    setSignatureSvg(null);
                    if (loggedHrs > 0) setHoursWorked(loggedHrs.toFixed(2));
                  }}>
                  <ThemedText type="smallBold" style={styles.greenBtnText}>Complete Job</ThemedText>
                </Pressable>
              ) : null}

              {!done ? (
                <Pressable
                  style={styles.actionBtn}
                  disabled={openingIcsWoId === woId}
                  onPress={() => void handleOpenCalendarFile(wo, clientName)}>
                  <ThemedText type="smallBold">
                    {openingIcsWoId === woId ? 'Opening...' : 'Add to Calendar'}
                  </ThemedText>
                </Pressable>
              ) : null}

              {!done ? (
                <Pressable
                  style={styles.actionBtn}
                  disabled={invitingWoId === woId}
                  onPress={() => void handleSendCalendarInvite(wo, clientName)}>
                  <ThemedText type="smallBold">
                    {invitingWoId === woId ? 'Preparing...' : 'Send Calendar Invite'}
                  </ThemedText>
                </Pressable>
              ) : null}

              {!isTech ? (
                <Pressable style={styles.actionBtn} onPress={() => startEditWo(wo)}>
                  <ThemedText type="smallBold">
                    {editingWoId === woId ? 'Close Editor' : 'Edit Work Order'}
                  </ThemedText>
                </Pressable>
              ) : null}

              {done && !isTech ? (
                <Pressable
                  style={[styles.actionBtn, !isInvoiced && styles.greenBtn]}
                  disabled={invoicingId === woId || isInvoiced}
                  onPress={() => void generateInvoice(wo)}>
                  <ThemedText type="smallBold" style={!isInvoiced ? styles.greenBtnText : undefined}>
                    {invoicingId === woId ? 'Creating...' : isInvoiced ? 'Invoiced ✓' : 'Generate Invoice'}
                  </ThemedText>
                </Pressable>
              ) : null}

              {!isTech ? (
                <Pressable
                  style={[styles.actionBtn, styles.dangerBtn]}
                  disabled={deletingWoId === woId}
                  onPress={() => confirmDeleteWo(wo)}>
                  <ThemedText type="smallBold" style={styles.dangerBtnText}>
                    {deletingWoId === woId ? 'Deleting...' : 'Delete'}
                  </ThemedText>
                </Pressable>
              ) : null}
            </View>

            {!isTech && editingWoId === woId ? (
              <View style={styles.reportBox}>
                <TextField label="Service Address" value={editAddress} onChangeText={setEditAddress} />
                <TextField label="Description" value={editDesc} onChangeText={setEditDesc} />
                <TextField label="Scheduled Date (MM/DD/YYYY)" placeholder="12/15/2026" value={editDate} onChangeText={setEditDate} />

                <ThemedText type="smallBold">Custom Start Time</ThemedText>
                <View style={styles.chipRow}>
                  <Pressable style={[styles.chip, styles.chipActive]}>
                    <ThemedText type="smallBold" style={styles.chipTextActive}>Custom</ThemedText>
                  </Pressable>
                </View>
                <TextField
                  label="Start Time"
                  placeholder="e.g. 9:30 AM or 13:15"
                  value={editCustomTime}
                  onChangeText={setEditCustomTime}
                />

                <ThemedText type="smallBold">Duration</ThemedText>
                <View style={styles.chipRow}>
                  {DURATIONS.map((d) => {
                    const active = editDuration === d.minutes;
                    return (
                      <Pressable key={d.minutes} onPress={() => setEditDuration(d.minutes)} style={[styles.chip, active && styles.chipActive]}>
                        <ThemedText type="smallBold" style={active ? styles.chipTextActive : undefined}>{d.label}</ThemedText>
                      </Pressable>
                    );
                  })}
                </View>

                <Button label="Save Changes" loading={savingEdit} onPress={() => void saveEditWo(woId)} />
                <Button
                  label={openWoId === woId ? 'Hide Logs, Items & Report' : 'Show Logs, Items & Report'}
                  variant="ghost"
                  onPress={() => void toggleWoRecords(woId)}
                />
                <Button label="Cancel" variant="ghost" onPress={() => setEditingWoId(null)} />
              </View>
            ) : null}

            {openWoId === woId ? (
              <View style={styles.reportBox}>
                <ThemedText type="small" themeColor="textSecondary">Scheduled: {schedDisplay}</ThemedText>
                {!done ? (
                  <Pressable onPress={() => void handleOpenCalendarFile(wo, clientName)}>
                    <ThemedText type="linkPrimary">Add to Calendar on Device...</ThemedText>
                  </Pressable>
                ) : null}
                {!done ? (
                  <Pressable onPress={() => void handleSendCalendarInvite(wo, clientName)}>
                    <ThemedText type="linkPrimary">Export / Send .ics Calendar Invite...</ThemedText>
                  </Pressable>
                ) : null}
                {woLogs.map((te, idx) => {
                  const inLoc =
                    pickString(te, ['clock_in_address']) ||
                    `${Number(te.clock_in_latitude ?? te.clock_in_lat ?? 0).toFixed(4)}, ${Number(te.clock_in_longitude ?? te.clock_in_lng ?? 0).toFixed(4)}`;
                  const outLoc = te.clock_out_at
                    ? pickString(te, ['clock_out_address']) ||
                      `${Number(te.clock_out_latitude ?? te.clock_out_lat ?? 0).toFixed(4)}, ${Number(te.clock_out_longitude ?? te.clock_out_lng ?? 0).toFixed(4)}`
                    : null;
                  return (
                    <ThemedText key={String(te.id ?? idx)} type="small" themeColor="textSecondary">
                      Time Log: {te.total_hours ? `${te.total_hours} hrs` : 'In Progress'} • In: {inLoc}
                      {outLoc ? ` • Out: ${outLoc}` : ''}
                    </ThemedText>
                  );
                })}
                {woItems.map((it, i) => (
                  <ThemedText key={String(it.id ?? i)} type="small">• {pickString(it, ['description'])} ({String(it.quantity)}x) = ${Number(it.line_total || 0).toFixed(2)}</ThemedText>
                ))}
                {woReport ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    Report ({formatDateUS(woReport.job_date)}): {String(woReport.hours_worked ?? 0)} hrs • ${Number(woReport.actual_supplies_cost || 0).toFixed(2)} supplies — {pickString(woReport, ['work_performed'])} {woReport.customer_signature_url ? '(Signed ✓)' : ''}
                  </ThemedText>
                ) : null}
                {savedPhotos.length > 0 ? (
                  <View style={styles.thumbRow}>
                    {savedPhotos.map((uri, i) => <Image key={i} source={{ uri }} style={styles.thumb} />)}
                  </View>
                ) : null}
              </View>
            ) : null}

            {reportWoId === woId ? (
              <View style={styles.reportBox}>
                <TextField label="Job Date (MM/DD/YYYY)" placeholder="12/15/2026" value={jobDate} onChangeText={setJobDate} />
                <TextField label="Hours Worked" keyboardType="decimal-pad" placeholder="2.5" value={hoursWorked} onChangeText={setHoursWorked} />
                <TextField label="Actual Supplies Cost ($)" keyboardType="decimal-pad" placeholder="45.00" value={actualSupplies} onChangeText={setActualSupplies} />
                <TextField label="Work Performed" placeholder="Notes on completed work" value={workPerformed} onChangeText={setWorkPerformed} />

                <ThemedText type="smallBold">Job Photos ({photoUris.length})</ThemedText>
                <View style={styles.chipRow}>
                  <Button label="Take Photo" variant="ghost" onPress={() => void pickPhoto(true)} />
                  <Button label="From Gallery" variant="ghost" onPress={() => void pickPhoto(false)} />
                </View>
                {photoUris.length > 0 ? (
                  <View style={styles.thumbRow}>
                    {photoUris.map((uri, i) => <Image key={i} source={{ uri }} style={styles.thumb} />)}
                  </View>
                ) : null}

                <SignaturePad onChangeSvg={setSignatureSvg} />

                <Button label="Submit Job Report" loading={savingReport} onPress={() => void submitReport(wo)} />
                <Button label="Cancel" variant="ghost" onPress={() => setReportWoId(null)} />
              </View>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: 12 },
  filterBox: { gap: 4, marginTop: 4 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  btnGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  actionBtn: {
    width: '48%',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  greenBtn: { backgroundColor: '#16A34A', borderColor: '#16A34A' },
  clockOutBtn: { backgroundColor: '#D97706', borderColor: '#D97706' },
  greenBtnText: { color: '#FFFFFF' },
  btnDisabled: { opacity: 0.6 },
  errorText: { color: '#DC2626', marginTop: 4 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dangerBtn: { borderColor: '#FCA5A5' },
  dangerBtnText: { color: '#DC2626' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 4 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1' },
  chipActive: { backgroundColor: '#16A34A', borderColor: '#16A34A' },
  chipTextActive: { color: '#FFFFFF' },
  reportBox: { borderTopWidth: 1, borderColor: '#E2E8F0', paddingTop: 8, marginTop: 4, gap: 6 },
  thumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 4 },
  thumb: { width: 64, height: 64, borderRadius: 8, backgroundColor: '#E2E8F0' },
});
