import { useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Badge, Button, Card, EmptyState, Screen, TextField } from '@/components/ui';
import { useSession } from '@/context/session';
import { useUserRole } from '@/hooks/use-user-role';
import { useSupabaseList } from '@/hooks/use-supabase-list';
import { supabase } from '../../../lib/supabase';
import { errorMessage, formatMoney, pickString, type Row } from '@/utils/format';

type DraftItem = { item_type: string; description: string; quantity: string; unit_price: string };

export default function EstimatesScreen() {
  const { session } = useSession();
  const estimates = useSupabaseList('estimates');
  const clients = useSupabaseList('clients');
  const { ownerUserId } = useUserRole();
  const companyUserId = ownerUserId ?? session?.user.id;

  const [showForm, setShowForm] = useState(false);
  const [clientSearch, setClientSearch] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [serviceAddress, setServiceAddress] = useState('');
  const [description, setDescription] = useState('');
  const [suppliesEst, setSuppliesEst] = useState('');
  const [items, setItems] = useState<DraftItem[]>([{ item_type: 'Labor', description: '', quantity: '1', unit_price: '' }]);
  const [saving, setSaving] = useState(false);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [estItems, setEstItems] = useState<Row[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);

  const clientMap = new Map(clients.rows.map((c) => [String(c.id), c]));

  async function toggleItems(estId: string) {
    if (expandedId === estId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(estId);
    setLoadingItems(true);
    const { data } = await supabase.from('estimate_items').select('*').eq('estimate_id', estId);
    setEstItems((data ?? []) as Row[]);
    setLoadingItems(false);
  }

  function selectClient(c: Row) {
    setSelectedClientId(String(c.id));
    const addr = [pickString(c, ['address_1']), pickString(c, ['address_2'])].filter(Boolean).join(', ');
    setServiceAddress(addr);
  }

  function updateItem(idx: number, key: keyof DraftItem, val: string) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [key]: val } : it)));
  }

  const itemsTotal = items.reduce((sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.unit_price) || 0), 0);
  const grandTotal = itemsTotal + (Number(suppliesEst) || 0);

  function resetForm() {
    setClientSearch('');
    setSelectedClientId(null);
    setServiceAddress('');
    setDescription('');
    setSuppliesEst('');
    setItems([{ item_type: 'Labor', description: '', quantity: '1', unit_price: '' }]);
    setFormError(null);
  }

  async function onCreate() {
    if (!selectedClientId) {
      setFormError('Select a client above.');
      return;
    }
    if (!description.trim()) {
      setFormError('Enter a job description.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const { data: est, error: estErr } = await supabase
        .from('estimates')
        .insert({
          user_id: companyUserId,
          client_id: selectedClientId,
          service_address: serviceAddress.trim() || null,
          description: description.trim(),
          supplies_estimate: Number(suppliesEst) || 0,
          total_amount: grandTotal,
          status: 'draft',
        })
        .select()
        .single();
      if (estErr) throw estErr;

      const validItems = items
        .filter((it) => it.description.trim())
        .map((it) => {
          const qty = Number(it.quantity) || 1;
          const price = Number(it.unit_price) || 0;
          return {
            estimate_id: est.id,
            item_type: it.item_type,
            description: it.description.trim(),
            quantity: qty,
            unit_price: price,
          };
        });

      if (validItems.length > 0) {
        const { error: itemErr } = await supabase.from('estimate_items').insert(validItems);
        if (itemErr) throw itemErr;
      }
      resetForm();
      setShowForm(false);
      await estimates.refresh();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function convertToWorkOrder(est: Row) {
    const estId = String(est.id);
    setConvertingId(estId);
    try {
      const { data: wo, error: woErr } = await supabase
        .from('work_orders')
        .insert({
          user_id: companyUserId,
          estimate_id: estId,
          client_id: est.client_id,
          service_address: est.service_address,
          description: est.description,
          is_complete: false,
        })
        .select()
        .single();
      if (woErr) throw woErr;

      // Replace from here down through the estimates update:
      const { data: estItemsData, error: fetchItemsErr } = await supabase
        .from('estimate_items')
        .select('*')
        .eq('estimate_id', estId);
      if (fetchItemsErr) throw fetchItemsErr;

      if (estItemsData && estItemsData.length > 0) {
        const woItems = estItemsData.map((it) => ({
          work_order_id: wo.id,
          item_type: it.item_type,
          description: it.description,
          quantity: it.quantity,
          unit_price: it.unit_price,
        }));
        const { error: woItemsErr } = await supabase.from('work_order_items').insert(woItems);
        if (woItemsErr) throw woItemsErr;
      }

      const { error: estUpdateErr } = await supabase
        .from('estimates')
        .update({ status: 'approved' })
        .eq('id', estId);
      if (estUpdateErr) throw estUpdateErr;

      await estimates.refresh();
      Alert.alert(
        'Work Order Created',
        `Estimate #${est.estimate_number} converted to Work Order #${wo.work_order_number}.`,
      );
    } catch (err) {
      Alert.alert('Conversion Failed', errorMessage(err));
    } finally {
      setConvertingId(null);
    }
  }

  async function performDelete(est: Row) {
    const estId = String(est.id);
    setDeletingId(estId);
    try {
      const { error: itemsError } = await supabase
        .from('estimate_items')
        .delete()
        .eq('estimate_id', estId);
      if (itemsError) {
        Alert.alert('Delete Failed (Items)', errorMessage(itemsError));
        return;
      }

      const { data, error } = await supabase
        .from('estimates')
        .delete()
        .eq('id', estId)
        .select();
      if (error) {
        Alert.alert('Delete Failed', errorMessage(error));
        return;
      }
      if (!data || data.length === 0) {
        Alert.alert(
          'Nothing Deleted',
          'No matching estimate row was deleted (check RLS DELETE policies or ID).',
        );
        return;
      }

      await estimates.refresh();
    } finally {
      setDeletingId(null);
    }
  }

  function confirmDelete(est: Row) {
    const title = `Delete Estimate #${est.estimate_number ?? ''}?`;
    const message = 'This will permanently remove this estimate and its line items.';

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) {
        void performDelete(est);
      }
      return;
    }

    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void performDelete(est);
        },
      },
    ]);
  }

  async function emailEstimate(est: Row) {
    const client = clientMap.get(String(est.client_id));
    const recipient = client ? pickString(client, ['email_1', 'email_2']) : '';
    if (!recipient) {
      Alert.alert('No Email Address', 'Add an email address to this client in the Directory first.');
      return;
    }

    const estId = String(est.id);
    setSendingId(estId);
    try {
      const [{ data: itemsData }, { data: prof }] = await Promise.all([
        supabase.from('estimate_items').select('*').eq('estimate_id', estId),
        companyUserId
          ? supabase.from('company_profiles').select('*').eq('user_id', companyUserId).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      const bizName = prof?.company_name || 'Tekton Field Services';
      const bizContact = [prof?.phone, prof?.email, prof?.address].filter(Boolean).join(' • ');
      const logoHtml = prof?.logo_url
        ? `<img src="${prof.logo_url}" alt="${bizName}" style="width:56px;height:56px;border-radius:10px;object-fit:cover;margin-bottom:8px;" />`
        : '';

      const clientName = client
        ? pickString(client, ['business_name']) || pickString(client, ['contact_name'])
        : 'Valued Client';
      const rowsHtml = (itemsData ?? [])
        .map(
          (it) =>
            `<tr><td style="padding:6px;border-bottom:1px solid #eee;">${it.description}</td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right;">${it.quantity} x $${Number(it.unit_price).toFixed(2)}</td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right;">$${Number(it.line_total).toFixed(2)}</td></tr>`,
        )
        .join('');

      const supplies = Number(est.supplies_estimate) || 0;
      const suppliesRow =
        supplies > 0
          ? `<tr><td style="padding:6px;border-bottom:1px solid #eee;">Estimated Supplies & Materials</td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right;">1 x $${supplies.toFixed(2)}</td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right;">$${supplies.toFixed(2)}</td></tr>`
          : '';

      const html = [
        '<div style="font-family:sans-serif;max-width:600px;margin:auto;color:#1e293b;">',
        logoHtml,
        `<h2 style="color:#0f172a;margin:0;">${bizName}</h2>`,
        bizContact ? `<p style="margin:2px 0 8px 0;color:#64748b;font-size:13px;">${bizContact}</p>` : '',
        `<p style="margin-top:4px;color:#2563EB;font-weight:bold;">Estimate #${est.estimate_number ?? ''} • Status: ${String(est.status || 'draft').toUpperCase()}</p>`,
        `<p><strong>Prepared For:</strong> ${clientName}<br/><strong>Service Address:</strong> ${est.service_address || 'N/A'}</p>`,
        est.description ? `<p><strong>Scope of Work:</strong> ${est.description}</p>` : '',
        '<table style="width:100%;border-collapse:collapse;margin:16px 0;">',
        '<thead><tr style="background:#f8fafc;"><th style="padding:6px;text-align:left;">Description</th><th style="padding:6px;text-align:right;">Rate</th><th style="padding:6px;text-align:right;">Total</th></tr></thead>',
        `<tbody>${rowsHtml}${suppliesRow}</tbody>`,
        '</table>',
        `<p style="text-align:right;font-size:18px;"><strong>Estimated Total: $${Number(est.total_amount || 0).toFixed(2)}</strong></p>`,
        '<p style="color:#64748b;font-size:12px;">Reply to this email to approve or ask questions. Thank you for your business!</p>',
        '</div>',
      ].join('');

      const { data, error } = await supabase.functions.invoke('send-email', {
        body: {
          from: `${bizName} <estimates@mail.masterhandymen.net>`,
          ...(prof?.email ? { reply_to: prof.email } : {}),
          to: [recipient],
          subject: `${bizName} - Estimate #${est.estimate_number ?? ''} ($${Number(est.total_amount || 0).toFixed(2)})`,
          html,
        },
      });
      if (error) throw new Error(error.message || 'Failed to invoke send-email function');
      if (data?.error) throw new Error(data.error);

      Alert.alert('Estimate Emailed', `Sent Estimate #${est.estimate_number ?? ''} to ${recipient}`);
    } catch (err) {
      Alert.alert('Email Failed', errorMessage(err));
    } finally {
      setSendingId(null);
    }
  }

  return (
    <Screen
      refreshing={estimates.loading}
      onRefresh={() => {
        void estimates.refresh();
        void clients.refresh();
      }}>
      <View style={styles.header}>
        <ThemedText type="subtitle">Estimates</ThemedText>
        <Button
          label={showForm ? 'Cancel' : '+ New Estimate'}
          variant={showForm ? 'ghost' : 'primary'}
          onPress={() => {
            if (!showForm) void clients.refresh();
            setShowForm((v) => !v);
          }}
        />
      </View>

      {showForm ? (
        <Card>
          <TextField
            label="Search Client"
            placeholder="Type name, business, or address..."
            value={clientSearch}
            onChangeText={setClientSearch}
          />
          <View style={styles.chipRow}>
            {clients.rows
              .filter((c) => {
                const id = String(c.id);
                if (selectedClientId === id) return true;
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
                const label = pickString(c, ['business_name']) || pickString(c, ['contact_name']) || 'Client';
                const active = selectedClientId === id;
                return (
                  <Pressable key={id} onPress={() => selectClient(c)} style={[styles.chip, active && styles.chipActive]}>
                    <ThemedText type="smallBold" style={active ? styles.chipTextActive : undefined}>
                      {label}
                    </ThemedText>
                  </Pressable>
                );
              })}
          </View>
          <TextField
            label="Service Address"
            placeholder="123 Main St"
            value={serviceAddress}
            onChangeText={setServiceAddress}
          />
          <TextField
            label="Scope / Description"
            placeholder="Replace water heater & test pressure"
            value={description}
            onChangeText={setDescription}
          />
          <TextField
            label="Estimated Supplies ($)"
            keyboardType="decimal-pad"
            placeholder="0.00"
            value={suppliesEst}
            onChangeText={setSuppliesEst}
          />

          <ThemedText type="smallBold">Line Items</ThemedText>
          {items.map((it, idx) => (
            <View key={idx} style={styles.itemBox}>
              <TextField
                label={`Item #${idx + 1} Description`}
                placeholder="Labor or part"
                value={it.description}
                onChangeText={(v) => updateItem(idx, 'description', v)}
              />
              <View style={styles.row}>
                <View style={styles.half}>
                  <TextField
                    label="Qty"
                    keyboardType="decimal-pad"
                    value={it.quantity}
                    onChangeText={(v) => updateItem(idx, 'quantity', v)}
                  />
                </View>
                <View style={styles.half}>
                  <TextField
                    label="Unit Price ($)"
                    keyboardType="decimal-pad"
                    placeholder="95"
                    value={it.unit_price}
                    onChangeText={(v) => updateItem(idx, 'unit_price', v)}
                  />
                </View>
              </View>
            </View>
          ))}
          <Button
            label="+ Add Line Item"
            variant="ghost"
            onPress={() => setItems([...items, { item_type: 'Labor', description: '', quantity: '1', unit_price: '' }])}
          />
          <ThemedText type="smallBold">Total: {formatMoney(grandTotal)}</ThemedText>
          {formError ? (
            <ThemedText type="small" themeColor="danger">
              {formError}
            </ThemedText>
          ) : null}
          <Button label="Save Estimate" loading={saving} onPress={() => void onCreate()} />
        </Card>
      ) : null}

      {estimates.error ? <EmptyState title="Could not load estimates" detail={estimates.error} /> : null}
      {!estimates.error && !estimates.loading && estimates.rows.length === 0 ? (
        <EmptyState title="No estimates yet" detail="Create an estimate to price a job." />
      ) : null}

      {estimates.rows.map((row) => {
        const estId = String(row.id);
        const client = clientMap.get(String(row.client_id));
        const clientName = client
          ? pickString(client, ['business_name']) || pickString(client, ['contact_name'])
          : 'Client';
        const status = pickString(row, ['status']) || 'draft';
        const isApproved = status.toLowerCase() === 'approved';
        const isOpen = expandedId === estId;

        return (
          <Card key={estId}>
            <View style={styles.rowTop}>
              <ThemedText type="smallBold">
                #{String(row.estimate_number ?? '')} - {clientName}
              </ThemedText>
              <Badge label={status} />
            </View>
            {pickString(row, ['description']) ? (
              <ThemedText type="small">{pickString(row, ['description'])}</ThemedText>
            ) : null}
            {pickString(row, ['service_address']) ? (
              <ThemedText type="small" themeColor="textSecondary">
                {pickString(row, ['service_address'])}
              </ThemedText>
            ) : null}
            <ThemedText type="smallBold">{formatMoney(Number(row.total_amount) || 0)}</ThemedText>

            <View style={styles.btnGrid}>
              <Pressable style={styles.actionBtn} onPress={() => void toggleItems(estId)}>
                <ThemedText type="smallBold">{isOpen ? 'Hide Items' : 'View Items'}</ThemedText>
              </Pressable>

              {!isApproved ? (
                <Pressable
                  style={[styles.actionBtn, styles.blueBtn]}
                  disabled={sendingId === estId}
                  onPress={() => void emailEstimate(row)}>
                  <ThemedText type="smallBold" style={styles.blueBtnText}>
                    {sendingId === estId ? 'Sending...' : 'Email Estimate'}
                  </ThemedText>
                </Pressable>
              ) : null}

              {!isApproved ? (
                <Pressable
                  style={[styles.actionBtn, styles.blueBtn]}
                  disabled={convertingId === estId}
                  onPress={() => void convertToWorkOrder(row)}>
                  <ThemedText type="smallBold" style={styles.blueBtnText}>
                    {convertingId === estId ? 'Converting...' : 'Convert to Work Order'}
                  </ThemedText>
                </Pressable>
              ) : null}

              <Pressable
                style={[styles.actionBtn, styles.dangerBtn]}
                disabled={deletingId === estId}
                onPress={() => confirmDelete(row)}>
                <ThemedText type="smallBold" style={styles.dangerBtnText}>
                  {deletingId === estId ? 'Deleting...' : 'Delete'}
                </ThemedText>
              </Pressable>
            </View>

            {isOpen ? (
              <View style={styles.itemBox}>
                {loadingItems ? <ThemedText type="small">Loading items...</ThemedText> : null}
                {!loadingItems && estItems.length === 0 ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    No line items.
                  </ThemedText>
                ) : null}
                {estItems.map((it, i) => (
                  <ThemedText key={String(it.id ?? i)} type="small">
                    - {pickString(it, ['description'])} ({String(it.quantity)}x @{' '}
                    {formatMoney(Number(it.unit_price) || 0)}) = {formatMoney(Number(it.line_total) || 0)}
                  </ThemedText>
                ))}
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
  blueBtn: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  blueBtnText: { color: '#FFFFFF' },
  dangerBtn: { borderColor: '#FCA5A5' },
  dangerBtnText: { color: '#DC2626' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1' },
  chipActive: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  chipTextActive: { color: '#FFFFFF' },
  itemBox: { borderTopWidth: 1, borderColor: '#E2E8F0', paddingTop: 8, marginTop: 4, gap: 4 },
  row: { flexDirection: 'row', gap: 8 },
  half: { flex: 1 },
});