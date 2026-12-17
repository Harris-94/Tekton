import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Calendar from 'expo-calendar';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { useState } from 'react';
import { Alert, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { SignaturePad } from '@/components/signature-pad';
import { ThemedText } from '@/components/themed-text';
import { Badge, Button, Card, EmptyState, Screen, TextField } from '@/components/ui';
import { useSession } from '@/context/session';
import { useSupabaseList } from '@/hooks/use-supabase-list';
import { useUserRole } from '@/hooks/use-user-role';
import { errorMessage, formatDateUS, formatTime12h, parseDateUS, pickString, type Row } from '@/utils/format';
import { supabase } from '../../../lib/supabase';

type DeviceCalendar = Awaited<ReturnType<typeof Calendar.getCalendarsAsync>>[number];

const PREFERRED_CAL_KEY = 'tekton_preferred_calendar_id';

const TIME_SLOTS = [
  { label: '8:00 AM', value: '08:00' },
  { label: '9:00 AM', value: '09:00' },
  { label: '10:00 AM', value: '10:00' },
  { label: '12:00 PM', value: '12:00' },
  { label: '2:00 PM', value: '14:00' },
  { label: '4:00 PM', value: '16:00' },
];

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

  const workOrders = useSupabaseList('work_orders');
  const clients = useSupabaseList('clients');
  const technicians = useSupabaseList('technicians');
  const timeEntries = useSupabaseList('time_entries');
  const invoices = useSupabaseList('invoices');

  const todayUS = formatDateUS(new Date().toISOString().slice(0, 10));

  const [showNew, setShowNew] = useState(false);
  const [clientSearch, setClientSearch] = useState('');
  const [clientId, setClientId] = useState<string | null>(null);
  const [techId, setTechId] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [desc, setDesc] = useState('');
  const [schedDate, setSchedDate] = useState(todayUS);
  const [schedTime, setSchedTime] = useState('09:00');
  const [durationMins, setDurationMins] = useState(120);
  const [savingNew, setSavingNew] = useState(false);

  const [clockingId, setClockingId] = useState<string | null>(null);
  const [deletingWoId, setDeletingWoId] = useState<string | null>(null);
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
  const [editTime, setEditTime] = useState('09:00');
  const [editDuration, setEditDuration] = useState(120);
  const [savingEdit, setSavingEdit] = useState(false);

  const [calModalVisible, setCalModalVisible] = useState(false);
  const [writableCals, setWritableCals] = useState<DeviceCalendar[]>([]);
  const [pendingCalJob, setPendingCalJob] = useState<{ wo: Row; clientName: string } | null>(null);

  const clientMap = new Map(clients.rows.map((c) => [String(c.id), c]));
  const techMap = new Map(technicians.rows.map((t) => [String(t.id), t]));
  const invoicedWoIds = new Set(invoices.rows.map((inv) => String(inv.work_order_id ?? '')).filter(Boolean));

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

  async function getGps() {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') throw new Error('Location permission is required to clock in/out.');
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  }

  async function openCalendarPicker(wo: Row, clientName: string, forcePicker = false) {
    try {
      const { status } = await Calendar.requestCalendarPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Needed', 'Allow calendar access to add scheduled jobs.');
        return;
      }
      const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
      const allowed = cals.filter((c) => c.allowsModifications);
      if (allowed.length === 0) {
        throw new Error('No writable calendars found. Ensure Outlook calendar sync is enabled in your phone Settings -> Accounts.');
      }

      if (!forcePicker) {
        const savedId = await AsyncStorage.getItem(PREFERRED_CAL_KEY);
        const match = savedId ? allowed.find((c) => c.id === savedId) : null;
        if (match) {
          await insertCalendarEvent(match, wo, clientName);
          return;
        }
      }

      setWritableCals(allowed);
      setPendingCalJob({ wo, clientName });
      setCalModalVisible(true);
    } catch (err) {
      Alert.alert('Calendar Error', errorMessage(err));
    }
  }

  async function insertCalendarEvent(cal: DeviceCalendar, wo: Row, clientName: string) {
    try {
      await AsyncStorage.setItem(PREFERRED_CAL_KEY, cal.id);
      const dateStr = pickString(wo, ['scheduled_date']) || new Date().toISOString().slice(0, 10);
      const timeStr = pickString(wo, ['scheduled_time']) || '09:00';
      const mins = Number(wo.duration_minutes) || 120;

      const [hh, mm] = timeStr.split(':').map((n) => Number(n) || 0);
      const [yyyy, mo, dd] = dateStr.split('-').map((n) => Number(n));
      const startDate = new Date(yyyy, mo - 1, dd, hh, mm, 0);
      const endDate = new Date(startDate.getTime() + mins * 60000);

      await Calendar.createEventAsync(cal.id, {
        title: `WO #${wo.work_order_number ?? ''} - ${clientName}`,
        startDate,
        endDate,
        location: pickString(wo, ['service_address']) || undefined,
        notes: pickString(wo, ['description']) || undefined,
      });

      setCalModalVisible(false);
      setPendingCalJob(null);
      Alert.alert(
        'Added to Calendar',
        `Added to "${cal.title}" (${cal.source?.name || cal.ownerAccount || 'Device'}) on ${formatDateUS(dateStr)} at ${formatTime12h(timeStr)}.`,
      );
    } catch (err) {
      Alert.alert('Calendar Error', errorMessage(err));
    }
  }

  async function handleClockIn(wo: Row) {
    const woId = String(wo.id);
    setClockingId(woId);
    try {
      const gps = await getGps();
      const { error } = await supabase.from('time_entries').insert({
        user_id: companyUserId,
        work_order_id: woId,
        technician_id: wo.technician_id || null,
        clock_in_at: new Date().toISOString(),
        clock_in_lat: gps.lat,
        clock_in_lng: gps.lng,
      });
      if (error) throw error;
      await timeEntries.refresh();
      Alert.alert('Clocked In', `GPS recorded (${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)})`);
    } catch (err) {
      Alert.alert('Clock In Error', errorMessage(err));
    } finally {
      setClockingId(null);
    }
  }

  async function handleClockOut(wo: Row, activeEntry: Row) {
    const woId = String(wo.id);
    setClockingId(woId);
    try {
      const gps = await getGps();
      const now = new Date();
      const start = new Date(String(activeEntry.clock_in_at));
      const hrs = Math.max(0.01, Math.round(((now.getTime() - start.getTime()) / 3600000) * 100) / 100);
      const { error } = await supabase
        .from('time_entries')
        .update({
          clock_out_at: now.toISOString(),
          clock_out_lat: gps.lat,
          clock_out_lng: gps.lng,
          total_hours: hrs,
        })
        .eq('id', String(activeEntry.id));
      if (error) throw error;
      await timeEntries.refresh();
      Alert.alert('Clocked Out', `Logged ${hrs} hrs at (${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)})`);
    } catch (err) {
      Alert.alert('Clock Out Error', errorMessage(err));
    } finally {
      setClockingId(null);
    }
  }

  function startEditWo(wo: Row) {
    setEditingWoId(String(wo.id));
    setEditAddress(pickString(wo, ['service_address']));
    setEditDesc(pickString(wo, ['description']));
    setEditDate(formatDateUS(wo.scheduled_date));
    setEditTime(pickString(wo, ['scheduled_time']) || '09:00');
    setEditDuration(Number(wo.duration_minutes) || 120);
  }

  async function saveEditWo(woId: string) {
    const isoDate = editDate.trim() ? parseDateUS(editDate) : null;
    if (editDate.trim() && !isoDate) {
      Alert.alert('Invalid Date', 'Enter the date as MM/DD/YYYY (e.g. 12/15/2026).');
      return;
    }
    setSavingEdit(true);
    try {
      const { error } = await supabase
        .from('work_orders')
        .update({
          service_address: editAddress.trim() || null,
          description: editDesc.trim() || null,
          scheduled_date: isoDate,
          scheduled_time: editTime || null,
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

  async function toggleWoDetails(woId: string) {
    if (openWoId === woId) {
      setOpenWoId(null);
      return;
    }
    setOpenWoId(woId);
    void technicians.refresh();
    const [itemsRes, repRes] = await Promise.all([
      supabase.from('work_order_items').select('*').eq('work_order_id', woId),
      supabase.from('job_reports').select('*').eq('work_order_id', woId),
    ]);
    const reps = (repRes.data ?? []) as Row[];
    setWoItems((itemsRes.data ?? []) as Row[]);
    setWoReport(reps.length > 0 ? reps[reps.length - 1] : null);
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
      const { error } = await supabase.from('work_orders').insert({
        user_id: companyUserId,
        client_id: clientId,
        technician_id: techId,
        service_address: address.trim() || null,
        description: desc.trim(),
        scheduled_date: isoDate,
        scheduled_time: schedTime,
        duration_minutes: durationMins,
        is_complete: false,
      });
      if (error) throw error;
      setShowNew(false);
      setDesc('');
      setClientId(null);
      setTechId(null);
      setClientSearch('');
      await workOrders.refresh();
    } catch (err) {
      Alert.alert('Error', errorMessage(err));
    } finally {
      setSavingNew(false);
    }
  }

  async function assignTech(woId: string, tId: string) {
    await supabase.from('work_orders').update({ technician_id: tId }).eq('id', woId);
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

          <ThemedText type="smallBold">Start Time</ThemedText>
          <View style={styles.chipRow}>
            {TIME_SLOTS.map((slot) => {
              const active = schedTime === slot.value;
              return (
                <Pressable key={slot.value} onPress={() => setSchedTime(slot.value)} style={[styles.chip, active && styles.chipActive]}>
                  <ThemedText type="smallBold" style={active ? styles.chipTextActive : undefined}>{slot.label}</ThemedText>
                </Pressable>
              );
            })}
          </View>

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
      {!workOrders.error && !workOrders.loading && workOrders.rows.length === 0 ? (
        <EmptyState title="No work orders yet" detail={isTech ? 'No jobs assigned to you yet.' : 'Convert an estimate or create one above.'} />
      ) : null}

      {workOrders.rows.map((wo) => {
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
              <Pressable style={styles.actionBtn} onPress={() => void toggleWoDetails(woId)}>
                <ThemedText type="smallBold">{openWoId === woId ? 'Hide Details' : 'View Details'}</ThemedText>
              </Pressable>

              {!done ? (
                <Pressable
                  style={[styles.actionBtn, styles.greenBtn]}
                  disabled={clockingId === woId}
                  onPress={() => void (activePunch ? handleClockOut(wo, activePunch) : handleClockIn(wo))}>
                  <ThemedText type="smallBold" style={styles.greenBtnText}>
                    {clockingId === woId ? 'Locating...' : activePunch ? 'Clock Out (GPS)' : 'Clock In (GPS)'}
                  </ThemedText>
                </Pressable>
              ) : null}

              {!done ? (
                <Pressable
                  style={styles.actionBtn}
                  onPress={() => void openCalendarPicker(wo, clientName, false)}
                  onLongPress={() => void openCalendarPicker(wo, clientName, true)}>
                  <ThemedText type="smallBold">Add to Calendar</ThemedText>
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

            {openWoId === woId ? (
              <View style={styles.reportBox}>
                <ThemedText type="small" themeColor="textSecondary">Scheduled: {schedDisplay}</ThemedText>
                {!done ? (
                  <Pressable onPress={() => void openCalendarPicker(wo, clientName, true)}>
                    <ThemedText type="linkPrimary">Switch Calendar Account (Outlook / Device)...</ThemedText>
                  </Pressable>
                ) : null}
                {woLogs.map((te, idx) => (
                  <ThemedText key={String(te.id ?? idx)} type="small" themeColor="textSecondary">
                    GPS Log: {te.total_hours ? `${te.total_hours} hrs` : 'In Progress'} ({Number(te.clock_in_lat || 0).toFixed(4)}, {Number(te.clock_in_lng || 0).toFixed(4)})
                  </ThemedText>
                ))}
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
                {!isTech && editingWoId !== woId ? (
                  <Button label="Edit Work Order" variant="ghost" onPress={() => startEditWo(wo)} />
                ) : null}
                {!isTech && editingWoId === woId ? (
                  <View style={styles.reportBox}>
                    <TextField label="Service Address" value={editAddress} onChangeText={setEditAddress} />
                    <TextField label="Description" value={editDesc} onChangeText={setEditDesc} />
                    <TextField label="Scheduled Date (MM/DD/YYYY)" placeholder="12/15/2026" value={editDate} onChangeText={setEditDate} />
                    <ThemedText type="smallBold">Start Time</ThemedText>
                    <View style={styles.chipRow}>
                      {TIME_SLOTS.map((slot) => {
                        const active = editTime === slot.value;
                        return (
                          <Pressable key={slot.value} onPress={() => setEditTime(slot.value)} style={[styles.chip, active && styles.chipActive]}>
                            <ThemedText type="smallBold" style={active ? styles.chipTextActive : undefined}>{slot.label}</ThemedText>
                          </Pressable>
                        );
                      })}
                    </View>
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
                    <Button label="Cancel" variant="ghost" onPress={() => setEditingWoId(null)} />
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

      <Modal visible={calModalVisible} transparent animationType="slide" onRequestClose={() => setCalModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <ThemedText type="smallBold" style={styles.modalTitle}>Choose Calendar</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Select which calendar account should receive this job (your choice will be remembered; long-press "Add to Calendar" anytime to switch).
            </ThemedText>
            <ScrollView style={styles.calList}>
              {writableCals.map((cal) => (
                <Pressable
                  key={cal.id}
                  style={styles.calOption}
                  onPress={() => {
                    if (pendingCalJob) {
                      void insertCalendarEvent(cal, pendingCalJob.wo, pendingCalJob.clientName);
                    }
                  }}>
                  <View style={[styles.calDot, { backgroundColor: cal.color || '#2563EB' }]} />
                  <View style={styles.calInfo}>
                    <ThemedText type="smallBold">{cal.title}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {cal.source?.name || cal.ownerAccount || 'Device Calendar'}
                    </ThemedText>
                  </View>
                </Pressable>
              ))}
            </ScrollView>
            <Button label="Cancel" variant="ghost" onPress={() => setCalModalVisible(false)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: 12 },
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
  greenBtnText: { color: '#FFFFFF' },
  dangerBtn: { borderColor: '#FCA5A5' },
  dangerBtnText: { color: '#DC2626' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 4 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1' },
  chipActive: { backgroundColor: '#16A34A', borderColor: '#16A34A' },
  chipTextActive: { color: '#FFFFFF' },
  reportBox: { borderTopWidth: 1, borderColor: '#E2E8F0', paddingTop: 8, marginTop: 4, gap: 6 },
  thumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 4 },
  thumb: { width: 64, height: 64, borderRadius: 8, backgroundColor: '#E2E8F0' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '70%',
    gap: 10,
  },
  modalTitle: { fontSize: 18 },
  calList: { marginVertical: 6 },
  calOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
  },
  calDot: { width: 14, height: 14, borderRadius: 7 },
  calInfo: { flex: 1, gap: 2 },
});