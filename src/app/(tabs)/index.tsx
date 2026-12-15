import { useEffect, useState } from 'react';
import { Alert, Image, StyleSheet, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

import { ThemedText } from '@/components/themed-text';
import { Badge, Button, Card, EmptyState, Screen, TextField } from '@/components/ui';
import { useSession } from '@/context/session';
import { useSupabaseList } from '@/hooks/use-supabase-list';
import { useUserRole } from '@/hooks/use-user-role';
import { supabase } from '../../../lib/supabase';
import { errorMessage, formatMoney, pickString, type Row } from '@/utils/format';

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

  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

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

      setLogoUrl(data.logo_url || null);
    }
  }

  useEffect(() => {
    void loadProfile();
  }, [session?.user.id, isTech]);

  async function pickLogo() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert('Permission Needed', 'Allow photo library access to pick a logo.'); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.5, allowsEditing: true, aspect: [1, 1] });
    if (res.canceled || !res.assets?.[0]) return;
    try {
      const uid = session?.user.id ?? 'anon';
      const resp = await fetch(res.assets[0].uri);
      const blob = await resp.blob();
      const path = `${uid}/logo_${Date.now()}.jpg`;
      const { error } = await supabase.storage.from('job-assets').upload(path, blob, { contentType: 'image/jpeg' });
      if (error) throw error;
      const { data } = supabase.storage.from('job-assets').getPublicUrl(path);
      setLogoUrl(data.publicUrl);
    } catch (err) { Alert.alert('Logo Upload Failed', errorMessage(err)); }
  }

  async function saveProfile() {
    if (!session?.user.id) return;
    setSavingProfile(true);
    try {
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
      });
      if (error) throw error;
      setShowProfile(false);
      Alert.alert('Saved', 'Company profile updated!');
    } catch (err) { Alert.alert('Save Error', errorMessage(err)); }
    finally { setSavingProfile(false); }
  }
  const paidInvoices = invoices.rows.filter((r) => Boolean(r.is_paid));
  const unpaidInvoices = invoices.rows.filter((r) => !r.is_paid);
  const totalRevenue = sumTotal(paidInvoices);
  const unpaidAmount = sumTotal(unpaidInvoices);

  const openWorkOrders = workOrders.rows.filter((r) => !r.is_complete);
  const pendingEstimates = estimates.rows.filter((r) => pickString(r, ['status']).toLowerCase() !== 'approved');
  const pendingEstValue = sumTotal(pendingEstimates);

  const activePunches = timeEntries.rows.filter((te) => !te.clock_out_at);
  const techMap = new Map(technicians.rows.map((t) => [String(t.id), t]));

  const loading = workOrders.loading || timeEntries.loading || (!isTech && (invoices.loading || estimates.loading));
  const anyError = workOrders.error ?? (!isTech ? (invoices.error ?? estimates.error) : null);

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

  return (
    <Screen refreshing={loading} onRefresh={refreshAll}>
      <View style={styles.headerRow}>
        {!isTech && logoUrl ? <Image source={{ uri: logoUrl }} style={styles.logo} /> : null}
        <View style={styles.headerText}>
          <ThemedText type="subtitle">{isTech ? `Welcome, ${techName || 'Technician'}` : companyName}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {session?.user.email ?? 'Signed in'} {isTech ? '• Field Technician' : ''}
          </ThemedText>
        </View>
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
          <Button label={logoUrl ? 'Change Company Logo' : '+ Upload Company Logo'} variant="ghost" onPress={() => void pickLogo()} />
          <TextField label="Company Name" value={companyName} onChangeText={setCompanyName} />
          <TextField label="Business Phone" keyboardType="phone-pad" placeholder="(555) 123-4567" value={companyPhone} onChangeText={setCompanyPhone} />
          <TextField label="Business Email" autoCapitalize="none" keyboardType="email-address" placeholder="billing@company.com" value={companyEmail} onChangeText={setCompanyEmail} />
          <TextField label="Business Address" placeholder="Denver, CO" value={companyAddress} onChangeText={setCompanyAddress} />
          <TextField label="Default Billable Rate ($/hr)" keyboardType="decimal-pad" value={defaultRate} onChangeText={setDefaultRate} />
          <TextField label="Payment Link" placeholder="https://pay.stripe.com/1234567890" value={paymentLink} onChangeText={setPaymentLink} />
          <Button label="Save Company Profile" loading={savingProfile} onPress={() => void saveProfile()} />
        </Card>
      ) : null}

      {activePunches.length > 0 ? (
        <Card>
          <View style={styles.rowTop}>
            <ThemedText type="smallBold">{isTech ? 'Your Active Shift' : 'Active Clocked-In Techs'}</ThemedText>
            <Badge label={`${activePunches.length} On-Site`} tone="warning" />
          </View>
          {activePunches.map((te, idx) => {
            const tech = te.technician_id ? techMap.get(String(te.technician_id)) : null;
            const name = tech ? pickString(tech, ['name']) : 'Technician';
            const started = te.clock_in_at ? new Date(String(te.clock_in_at)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
            return (
              <ThemedText key={String(te.id ?? idx)} type="small" themeColor="textSecondary">
                • {name} — clocked in at {started}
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
            <StatCard label="Collected Revenue" value={formatMoney(totalRevenue)} detail={`${paidInvoices.length} paid invoices`} />
            <StatCard label="Unpaid Balance" value={formatMoney(unpaidAmount)} detail={`${unpaidInvoices.length} unpaid invoices`} />
            <StatCard label="Pending Estimates" value={String(pendingEstimates.length)} detail={`${formatMoney(pendingEstValue)} pipeline`} />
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
      <ThemedText type="small" themeColor="textSecondary">{label}</ThemedText>
      <ThemedText type="subtitle">{value}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">{detail}</ThemedText>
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
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  grid: { gap: 12 },
  stat: { minHeight: 100, justifyContent: 'center' },
});
