import { useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Badge, Button, Card, EmptyState, Screen, SegmentedControl, TextField } from '@/components/ui';
import { useSession } from '@/context/session';
import { insertRow, useSupabaseList } from '@/hooks/use-supabase-list';
import { useUserRole } from '@/hooks/use-user-role';
import { supabase } from '../../../lib/supabase';
import { errorMessage, pickString, type Row } from '@/utils/format';

type DirectoryTab = 'clients' | 'technicians';

export default function DirectoryScreen() {
  const { session } = useSession();
  const { ownerUserId } = useUserRole();
  const companyUserId = ownerUserId ?? session?.user.id;

  const [view, setView] = useState<DirectoryTab>('clients');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [phone, setPhone] = useState('');
  const [contactName, setContactName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [email1, setEmail1] = useState('');
  const [address1, setAddress1] = useState('');
  const [address2, setAddress2] = useState('');
  const [notes, setNotes] = useState('');

  const [techName, setTechName] = useState('');
  const [techEmail, setTechEmail] = useState('');
  const [payRate, setPayRate] = useState('');
  const [billableRate, setBillableRate] = useState('');
  const [plumbingCert, setPlumbingCert] = useState(false);
  const [electricalCert, setElectricalCert] = useState(false);
  const [hvacCert, setHvacCert] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const clients = useSupabaseList('clients');
  const technicians = useSupabaseList('technicians');
  const active = view === 'clients' ? clients : technicians;
  const singular = view === 'clients' ? 'Client' : 'Technician';

  const q = search.trim().toLowerCase();
  const filteredRows = active.rows.filter((row) => {
    if (!q) return true;
    const hay = [
      pickString(row, ['business_name']),
      pickString(row, ['contact_name']),
      pickString(row, ['name']),
      pickString(row, ['phone']),
      pickString(row, ['email_1']),
      pickString(row, ['email']),
      pickString(row, ['address_1']),
      pickString(row, ['address_2']),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  function resetForm() {
    setEditingId(null);
    setPhone(''); setContactName(''); setBusinessName('');
    setEmail1(''); setAddress1(''); setAddress2(''); setNotes('');
    setTechName(''); setTechEmail(''); setPayRate(''); setBillableRate('');
    setPlumbingCert(false); setElectricalCert(false); setHvacCert(false); setIsAdmin(false);
    setFormError(null);
  }

  function startEditClient(row: Row) {
    resetForm();
    setEditingId(String(row.id));
    setContactName(pickString(row, ['contact_name']));
    setBusinessName(pickString(row, ['business_name']));
    setPhone(pickString(row, ['phone']));
    setEmail1(pickString(row, ['email_1']));
    setAddress1(pickString(row, ['address_1']));
    setAddress2(pickString(row, ['address_2']));
    setNotes(pickString(row, ['notes']));
    setShowForm(true);
  }

  function startEditTech(row: Row) {
    resetForm();
    setEditingId(String(row.id));
    setTechName(pickString(row, ['name']));
    setPhone(pickString(row, ['phone']));
    setTechEmail(pickString(row, ['email']));
    setPayRate(row.pay_rate != null ? String(row.pay_rate) : '');
    setBillableRate(row.billable_rate != null ? String(row.billable_rate) : '');
    setPlumbingCert(Boolean(row.plumbing_cert));
    setElectricalCert(Boolean(row.electrical_cert));
    setHvacCert(Boolean(row.hvac_cert));
    setIsAdmin(Boolean(row.is_admin));
    setShowForm(true);
  }

  async function onSave() {
    setFormError(null);
    if (view === 'clients') {
      if (!contactName.trim() && !businessName.trim()) {
        setFormError('Enter a contact name or business name.');
        return;
      }
      setSaving(true);
      const payload = {
        contact_name: contactName.trim() || null,
        business_name: businessName.trim() || null,
        phone: phone.trim() || null,
        email_1: email1.trim() || null,
        address_1: address1.trim() || null,
        address_2: address2.trim() || null,
        notes: notes.trim() || null,
      };
      try {
        if (editingId) {
          const { error } = await supabase.from('clients').update(payload).eq('id', editingId);
          if (error) throw error;
        } else {
          const { error } = await insertRow('clients', payload, companyUserId);
          if (error) throw error;
        }
        resetForm(); setShowForm(false); await clients.refresh();
      } catch (err) { setFormError(errorMessage(err)); }
      finally { setSaving(false); }
      return;
    }

    if (!techName.trim()) { setFormError('Enter a technician name.'); return; }
    setSaving(true);
    const payload = {
      name: techName.trim(),
      phone: phone.trim() || null,
      email: techEmail.trim() || null,
      pay_rate: payRate ? Number(payRate) : null,
      billable_rate: billableRate ? Number(billableRate) : null,
      plumbing_cert: plumbingCert,
      electrical_cert: electricalCert,
      hvac_cert: hvacCert,
      is_admin: isAdmin,
      active: true,
    };
    try {
      if (editingId) {
        const { error } = await supabase.from('technicians').update(payload).eq('id', editingId);
        if (error) throw error;
      } else {
        const { error } = await insertRow('technicians', payload, companyUserId);
        if (error) throw error;
      }
      resetForm(); setShowForm(false); await technicians.refresh();
    } catch (err) { setFormError(errorMessage(err)); }
    finally { setSaving(false); }
  }
  async function toggleTechAdmin(row: Row) {
    const id = String(row.id);
    const nextAdmin = !row.is_admin;
    const { error } = await supabase.from('technicians').update({ is_admin: nextAdmin }).eq('id', id);
    if (error) {
      Alert.alert('Update Failed', errorMessage(error));
      return;
    }
    await technicians.refresh();
  }

  function confirmDelete(row: Row) {
    const id = String(row.id);
    const label = view === 'clients'
      ? (pickString(row, ['business_name']) || pickString(row, ['contact_name']) || 'this client')
      : (pickString(row, ['name']) || 'this technician');
    const table = view === 'clients' ? 'clients' : 'technicians';

    const runDelete = async () => {
      const { error } = await supabase.from(table).delete().eq('id', id);
      if (error) {
        Alert.alert('Delete Failed', errorMessage(error));
        return;
      }
      if (editingId === id) { resetForm(); setShowForm(false); }
      await active.refresh();
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`Delete ${label}? This cannot be undone.`)) {
        void runDelete();
      }
      return;
    }

    Alert.alert(
      `Delete ${label}?`,
      'This will permanently remove this record.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void runDelete() },
      ],
    );
  }

  return (
    <Screen refreshing={active.loading} onRefresh={active.refresh}>
      <View style={styles.header}>
        <ThemedText type="subtitle">Directory ({filteredRows.length})</ThemedText>
        <SegmentedControl
          value={view}
          onChange={(next) => { setView(next as DirectoryTab); setSearch(''); setShowForm(false); resetForm(); }}
          options={[{ label: 'Clients', value: 'clients' }, { label: 'Technicians', value: 'technicians' }]}
        />
        <TextField
          label={`Search ${view}`}
          placeholder={view === 'clients' ? 'Name, business, phone, or address...' : 'Technician name...'}
          value={search}
          onChangeText={setSearch}
        />
        <Button
          label={showForm ? 'Cancel' : `+ Add ${singular}`}
          variant={showForm ? 'ghost' : 'primary'}
          onPress={() => {
            if (showForm) { resetForm(); setShowForm(false); }
            else { resetForm(); setShowForm(true); }
          }}
        />
      </View>

      {showForm && view === 'clients' ? (
        <Card>
          <ThemedText type="smallBold">{editingId ? 'Edit Client' : 'New Client'}</ThemedText>
          <TextField label="Contact Name" placeholder="Jane Doe" value={contactName} onChangeText={setContactName} />
          <TextField label="Business Name" placeholder="Oakwood Properties" value={businessName} onChangeText={setBusinessName} />
          <TextField label="Phone" keyboardType="phone-pad" placeholder="(555) 123-4567" value={phone} onChangeText={setPhone} />
          <TextField label="Email" autoCapitalize="none" keyboardType="email-address" placeholder="billing@example.com" value={email1} onChangeText={setEmail1} />
          <TextField label="Street Address" placeholder="123 Main St" value={address1} onChangeText={setAddress1} />
          <TextField label="City, State, Zip" placeholder="Denver, CO 80229" value={address2} onChangeText={setAddress2} />
          <TextField label="Notes" placeholder="Gate codes, billing notes..." value={notes} onChangeText={setNotes} />
          {formError ? <ThemedText type="small" themeColor="danger">{formError}</ThemedText> : null}
          <Button label={editingId ? 'Update Client' : 'Save Client'} loading={saving} onPress={() => void onSave()} />
        </Card>
      ) : null}

      {showForm && view === 'technicians' ? (
        <Card>
          <ThemedText type="smallBold">{editingId ? 'Edit Technician' : 'New Technician'}</ThemedText>
          <TextField label="Technician Name" placeholder="Mike Smith" value={techName} onChangeText={setTechName} />
          <TextField label="Phone" keyboardType="phone-pad" placeholder="(555) 987-6543" value={phone} onChangeText={setPhone} />
          <TextField label="Email" autoCapitalize="none" keyboardType="email-address" placeholder="mike@company.com" value={techEmail} onChangeText={setTechEmail} />
          <TextField label="Pay Rate ($/hr)" keyboardType="decimal-pad" placeholder="35" value={payRate} onChangeText={setPayRate} />
          <TextField label="Billable Rate ($/hr)" keyboardType="decimal-pad" placeholder="95" value={billableRate} onChangeText={setBillableRate} />
          <View style={styles.certRow}>
            {(['Plumbing', 'Electrical', 'HVAC'] as const).map((cert) => {
              const isOn = cert === 'Plumbing' ? plumbingCert : cert === 'Electrical' ? electricalCert : hvacCert;
              const toggle = cert === 'Plumbing' ? () => setPlumbingCert(!plumbingCert) : cert === 'Electrical' ? () => setElectricalCert(!electricalCert) : () => setHvacCert(!hvacCert);
              return (
                <Pressable key={cert} onPress={toggle} style={[styles.certChip, isOn && styles.certChipActive]}>
                  <ThemedText type="smallBold" style={isOn ? styles.certTextActive : undefined}>{isOn ? `✓ ${cert}` : cert}</ThemedText>
                </Pressable>
              );
            })}
            <Pressable onPress={() => setIsAdmin(!isAdmin)} style={[styles.certChip, isAdmin && styles.adminChipActive]}>
              <ThemedText type="smallBold" style={isAdmin ? styles.certTextActive : undefined}>{isAdmin ? '✓ Admin Access' : 'Admin Access'}</ThemedText>
            </Pressable>
          </View>
          {formError ? <ThemedText type="small" themeColor="danger">{formError}</ThemedText> : null}
          <Button label={editingId ? 'Update Technician' : 'Save Technician'} loading={saving} onPress={() => void onSave()} />
        </Card>
      ) : null}
      {active.error ? <EmptyState title={`Could not load ${view}`} detail={active.error} /> : null}
      {!active.error && !active.loading && filteredRows.length === 0 ? (
        <EmptyState title={`No matching ${view}`} detail={q ? 'Try a different search term.' : `Add a ${singular.toLowerCase()} to get started.`} />
      ) : null}

      {filteredRows.map((row, idx) => {
        if (view === 'clients') {
          const title = [pickString(row, ['business_name']), pickString(row, ['contact_name'])].filter(Boolean).join(' — ') || 'Client';
          const addr = [pickString(row, ['address_1']), pickString(row, ['address_2'])].filter(Boolean).join(', ');
          return (
            <Card key={String(row.id ?? idx)}>
              <ThemedText type="smallBold">{title}</ThemedText>
              {addr ? <ThemedText type="small" themeColor="textSecondary">{addr}</ThemedText> : null}
              {pickString(row, ['phone']) ? <ThemedText type="small" themeColor="textSecondary">{pickString(row, ['phone'])}</ThemedText> : null}
              {pickString(row, ['email_1']) ? <ThemedText type="small" themeColor="textSecondary">{pickString(row, ['email_1'])}</ThemedText> : null}
              {pickString(row, ['notes']) ? <ThemedText type="small" themeColor="textSecondary">{pickString(row, ['notes'])}</ThemedText> : null}
              <View style={styles.btnGrid}>
                <Pressable style={styles.actionBtn} onPress={() => startEditClient(row)}>
                  <ThemedText type="smallBold">Edit</ThemedText>
                </Pressable>
                <Pressable style={[styles.actionBtn, styles.dangerBtn]} onPress={() => confirmDelete(row)}>
                  <ThemedText type="smallBold" style={styles.dangerBtnText}>Delete</ThemedText>
                </Pressable>
              </View>
            </Card>
          );
        }

        const admin = Boolean(row.is_admin);
        const certs = [row.plumbing_cert && 'Plumbing', row.electrical_cert && 'Electrical', row.hvac_cert && 'HVAC'].filter(Boolean).join(' • ');
        return (
          <Card key={String(row.id ?? idx)}>
            <View style={styles.rowTop}>
              <ThemedText type="smallBold">{pickString(row, ['name']) || 'Technician'}</ThemedText>
              {admin ? <Badge label="Admin" tone="success" /> : null}
            </View>
            {row.billable_rate != null ? <ThemedText type="small" themeColor="textSecondary">${String(row.billable_rate)}/hr billable</ThemedText> : null}
            {certs ? <ThemedText type="small" themeColor="textSecondary">{certs}</ThemedText> : null}
            {pickString(row, ['phone']) ? <ThemedText type="small" themeColor="textSecondary">{pickString(row, ['phone'])}</ThemedText> : null}
            {pickString(row, ['email']) ? <ThemedText type="small" themeColor="textSecondary">{pickString(row, ['email'])}</ThemedText> : null}

            <View style={styles.btnGrid}>
              <Pressable style={styles.actionBtn} onPress={() => startEditTech(row)}>
                <ThemedText type="smallBold">Edit</ThemedText>
              </Pressable>
              <Pressable
                style={[styles.actionBtn, admin && styles.adminBtn]}
                onPress={() => void toggleTechAdmin(row)}>
                <ThemedText type="smallBold" style={admin ? styles.adminBtnText : undefined}>
                  {admin ? 'Admin: ON' : 'Make Admin'}
                </ThemedText>
              </Pressable>
              <Pressable style={[styles.actionBtn, styles.dangerBtn]} onPress={() => confirmDelete(row)}>
                <ThemedText type="smallBold" style={styles.dangerBtnText}>Delete</ThemedText>
              </Pressable>
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: 12 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  certRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 4 },
  certChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1' },
  certChipActive: { backgroundColor: '#F97316', borderColor: '#F97316' },
  adminChipActive: { backgroundColor: '#16A34A', borderColor: '#16A34A' },
  certTextActive: { color: '#FFFFFF' },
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
  adminBtn: { backgroundColor: '#16A34A', borderColor: '#16A34A' },
  adminBtnText: { color: '#FFFFFF' },
  dangerBtn: { borderColor: '#FCA5A5' },
  dangerBtnText: { color: '#DC2626' },
});
