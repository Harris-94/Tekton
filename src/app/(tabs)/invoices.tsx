import { useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Badge, Card, EmptyState, Screen, TextField } from '@/components/ui';
import { useSession } from '@/context/session';
import { useSupabaseList } from '@/hooks/use-supabase-list';
import { useUserRole } from '@/hooks/use-user-role';
import { errorMessage, formatDateUS, formatMoney, pickString, type Row } from '@/utils/format';
import { supabase } from '../../../lib/supabase';

export default function InvoicesScreen() {
  const { session } = useSession();
  const { ownerUserId } = useUserRole();
  const companyUserId = ownerUserId ?? session?.user.id;

  const invoices = useSupabaseList('invoices');
  const clients = useSupabaseList('clients');
  const workOrders = useSupabaseList('work_orders');

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [lineItems, setLineItems] = useState<Row[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [testEmail, setTestEmail] = useState('');
  const [itemizedBill, setItemizedBill] = useState(false);

  const clientMap = new Map(clients.rows.map((c) => [String(c.id), c]));
  const workOrderMap = new Map(workOrders.rows.map((wo) => [String(wo.id), wo]));

  function getInvoiceDescription(inv: Row): string {
    const direct = pickString(inv, ['description', 'notes']);
    if (direct) return direct;
    const wo = inv.work_order_id ? workOrderMap.get(String(inv.work_order_id)) : undefined;
    return wo ? pickString(wo, ['description']) : '';
  }

  const total = invoices.rows.reduce((sum, r) => sum + (Number(r.total_amount) || 0), 0);
  const unpaid = invoices.rows.filter((r) => !r.is_paid);
  const unpaidTotal = unpaid.reduce((sum, r) => sum + (Number(r.total_amount) || 0), 0);

  async function toggleExpand(invId: string) {
    if (expandedId === invId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(invId);
    setLoadingItems(true);
    const { data } = await supabase.from('invoice_items').select('*').eq('invoice_id', invId);
    setLineItems((data ?? []) as Row[]);
    setLoadingItems(false);
  }

  async function togglePaid(inv: Row) {
    const invId = String(inv.id);
    const nextPaid = !inv.is_paid;
    const today = new Date().toISOString().slice(0, 10);
    setTogglingId(invId);
    try {
      const { error } = await supabase
        .from('invoices')
        .update({ is_paid: nextPaid, paid_date: nextPaid ? today : null })
        .eq('id', invId);
      if (error) throw error;
      await invoices.refresh();
    } catch (err) {
      Alert.alert('Update Failed', errorMessage(err));
    } finally {
      setTogglingId(null);
    }
  }

  async function performDelete(inv: Row) {
    const invId = String(inv.id);
    setDeletingId(invId);
    try {
      const { error: itemsError } = await supabase
        .from('invoice_items')
        .delete()
        .eq('invoice_id', invId);
      if (itemsError) {
        Alert.alert('Delete Failed (Items)', errorMessage(itemsError));
        return;
      }

      const { data, error } = await supabase
        .from('invoices')
        .delete()
        .eq('id', invId)
        .select();
      if (error) {
        Alert.alert('Delete Failed', errorMessage(error));
        return;
      }
      if (!data || data.length === 0) {
        Alert.alert(
          'Nothing Deleted',
          'No matching invoice row was deleted (check RLS DELETE policies or ID).',
        );
        return;
      }

      await invoices.refresh();
    } finally {
      setDeletingId(null);
    }
  }

  function confirmDelete(inv: Row) {
    const title = `Delete Invoice #${inv.invoice_number}?`;
    const message = 'This will permanently remove this invoice and its line items.';

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) {
        void performDelete(inv);
      }
      return;
    }

    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void performDelete(inv);
        },
      },
    ]);
  }

  async function emailInvoice(inv: Row) {
    const client = clientMap.get(String(inv.client_id));
    const recipient = testEmail.trim() || (client ? pickString(client, ['email_1', 'email_2']) : '');
    if (!recipient) {
      Alert.alert('No Email Address', 'Add an email on the client or enter an email redirect at the top.');
      return;
    }

    const invId = String(inv.id);
    setSendingId(invId);
    try {
      const [{ data: items }, { data: prof }] = await Promise.all([
        supabase.from('invoice_items').select('*').eq('invoice_id', invId),
        companyUserId
          ? supabase.from('company_profiles').select('*').eq('user_id', companyUserId).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      const bizName = prof?.company_name || 'Tekton Field Services';
      const bizContact = [prof?.phone, prof?.email, prof?.address].filter(Boolean).join(' • ');
      const logoUrl = String(prof?.logo_url || '').trim();
      const logoHtml = logoUrl
        ? `<img src="${logoUrl}" alt="${bizName}" style="max-height:56px;max-width:180px;object-fit:contain;display:block;margin-bottom:8px;" />`
        : '';

      const clientName = client
        ? pickString(client, ['business_name']) || pickString(client, ['contact_name'])
        : 'Valued Client';
      const invDescription = getInvoiceDescription(inv);
      const totalAmount = Number(inv.total_amount || 0);
      const rawItems = items ?? [];
      const isItemized = Boolean(itemizedBill);

      const effectiveItems = isItemized
        ? rawItems
        : [
            {
              description: invDescription || 'Lump Sum Services',
              quantity: 1,
              unit_price: totalAmount,
              line_total: totalAmount,
            },
          ];

      const rowsHtml = effectiveItems
        .map(
          (it) =>
            `<tr><td style="padding:6px;border-bottom:1px solid #eee;">${it.description ?? ''}</td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right;">$${Number(it.line_total ?? totalAmount).toFixed(2)}</td></tr>`,
        )
        .join('');

      const rawPayLink = String(prof?.payment_link || '').trim().replace(/\/+$/, '');
      const paymentUrl =
        !inv.is_paid && rawPayLink
          ? rawPayLink.toLowerCase().includes('paypal.me')
            ? `${rawPayLink}/${totalAmount.toFixed(2)}`
            : rawPayLink
          : '';

      const payButtonHtml = paymentUrl
        ? `<div style="margin:20px 0;text-align:right;"><a href="${paymentUrl}" style="display:inline-block;background:#F97316;color:#ffffff;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:8px;font-size:15px;">Pay Invoice Online ($${totalAmount.toFixed(2)})</a></div>`
        : '';

      const formattedBillDate = formatDateUS(inv.bill_date);

      const html = [
        '<div style="font-family:sans-serif;max-width:600px;margin:auto;color:#1e293b;">',
        logoHtml,
        `<h2 style="color:#0f172a;margin:0;">${bizName}</h2>`,
        bizContact ? `<p style="margin:2px 0 8px 0;color:#64748b;font-size:13px;">${bizContact}</p>` : '',
        `<p style="margin-top:4px;color:#f97316;font-weight:bold;">Invoice #${inv.invoice_number} • Bill Date: ${formattedBillDate}</p>`,
        `<p><strong>Bill To:</strong> ${clientName}<br/><strong>Service Address:</strong> ${inv.service_address || 'N/A'}${invDescription ? `<br/><strong>Description:</strong> ${invDescription}` : ''}</p>`,
        '<table style="width:100%;border-collapse:collapse;margin:16px 0;">',
        '<thead><tr style="background:#f8fafc;"><th style="padding:6px;text-align:left;">Description</th><th style="padding:6px;text-align:right;">Total</th></tr></thead>',
        `<tbody>${rowsHtml}</tbody>`,
        '</table>',
        `<p style="text-align:right;font-size:18px;"><strong>Total Due: $${totalAmount.toFixed(2)}</strong></p>`,
        payButtonHtml,
        `<p style="color:#64748b;font-size:12px;">Status: ${inv.is_paid ? 'PAID' : 'UNPAID'} • Thank you for your business!</p>`,
        '</div>',
      ].join('');

      const { data, error } = await supabase.functions.invoke('send-email', {
        body: {
          from: `${bizName} <invoices@mail.masterhandymen.net>`,
          ...(prof?.email ? { reply_to: prof.email } : {}),
          to: [recipient],
          subject: `${bizName} - Invoice #${inv.invoice_number} ($${totalAmount.toFixed(2)})`,
          html,
          pdfData: {
            bizName,
            bizContact,
            logoUrl,
            invoiceNumber: inv.invoice_number ?? '',
            billDate: formattedBillDate,
            isPaid: Boolean(inv.is_paid),
            isItemized,
            clientName,
            serviceAddress: inv.service_address || '',
            description: invDescription,
            items: effectiveItems,
            rawItems,
            totalAmount,
            paymentUrl,
          },
        },
      });

      if (error) throw new Error(error.message || 'Failed to invoke send-email function');
      if (data?.error) throw new Error(data.error);

      Alert.alert('Invoice Emailed', `Sent Invoice #${inv.invoice_number} to ${recipient}`);
    } catch (err) {
      Alert.alert('Email Failed', errorMessage(err));
    } finally {
      setSendingId(null);
    }
  }

  return (
    <Screen
      refreshing={invoices.loading}
      onRefresh={() => {
        void invoices.refresh();
        void clients.refresh();
        void workOrders.refresh();
      }}>
      <View style={styles.header}>
        <ThemedText type="subtitle">Invoices</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {invoices.rows.length} total • {formatMoney(total)}
        </ThemedText>
      </View>

      <Card>
        <ThemedText type="small" themeColor="textSecondary">
          Unpaid Balance
        </ThemedText>
        <ThemedText type="smallBold">
          {unpaid.length} invoices • {formatMoney(unpaidTotal)}
        </ThemedText>
        <TextField
          label="Email Redirect (optional)"
          autoCapitalize="none"
          keyboardType="email-address"
          placeholder="redirect-email@example.com"
          value={testEmail}
          onChangeText={setTestEmail}
        />
        <View style={styles.toggleRow}>
          <View style={styles.toggleCopy}>
            <ThemedText type="smallBold">Billing Format</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {itemizedBill
                ? 'Itemized Bill: Line-item subtotals shown on PDF/email'
                : 'Lump Sum Bill: Line-item subtotals hidden'}
            </ThemedText>
          </View>
          <Pressable
  onPress={() => setItemizedBill((v) => !v)}
  style={[
    styles.toggleBtn,
    itemizedBill ? styles.toggleBtnActive : styles.toggleBtnInactive,
  ]}>
  <ThemedText
    type="smallBold"
    style={itemizedBill ? styles.toggleBtnTextActive : styles.toggleBtnTextInactive}>
    {itemizedBill ? 'Itemized: ON' : 'Lump Sum: ON'}
  </ThemedText>
</Pressable>
        </View>
      </Card>

      {invoices.error ? <EmptyState title="Could not load invoices" detail={invoices.error} /> : null}
      {!invoices.error && !invoices.loading && invoices.rows.length === 0 ? (
        <EmptyState title="No invoices yet" detail="Complete a Work Order and tap Generate Invoice." />
      ) : null}

      {invoices.rows.map((inv) => {
        const invId = String(inv.id);
        const paid = Boolean(inv.is_paid);
        const client = clientMap.get(String(inv.client_id));
        const clientName = client
          ? pickString(client, ['business_name']) || pickString(client, ['contact_name'])
          : 'Client';
        const invDescription = getInvoiceDescription(inv);
        const isOpen = expandedId === invId;

        return (
          <Card key={invId}>
            <View style={styles.rowTop}>
              <ThemedText type="smallBold">
                INV #{String(inv.invoice_number ?? '')} - {clientName}
              </ThemedText>
              <Badge label={paid ? 'Paid' : 'Unpaid'} tone={paid ? 'success' : 'warning'} />
            </View>
            <ThemedText type="smallBold">{formatMoney(Number(inv.total_amount) || 0)}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Billed: {formatDateUS(inv.bill_date) || 'N/A'}{' '}
              {paid && inv.paid_date ? `• Paid: ${formatDateUS(inv.paid_date)}` : ''}
            </ThemedText>
            {pickString(inv, ['service_address']) ? (
              <ThemedText type="small" themeColor="textSecondary">
                {pickString(inv, ['service_address'])}
              </ThemedText>
            ) : null}
            {invDescription ? (
              <ThemedText type="small" themeColor="textSecondary">
                {invDescription}
              </ThemedText>
            ) : null}

            <View style={styles.btnGrid}>
              <Pressable style={styles.actionBtn} onPress={() => void toggleExpand(invId)}>
                <ThemedText type="smallBold">{isOpen ? 'Hide Items' : 'View Items'}</ThemedText>
              </Pressable>

              <Pressable
                style={[styles.actionBtn, !paid && styles.primaryBtn]}
                disabled={togglingId === invId}
                onPress={() => void togglePaid(inv)}>
                <ThemedText type="smallBold" style={!paid ? styles.primaryBtnText : undefined}>
                  {togglingId === invId ? 'Updating...' : paid ? 'Mark Unpaid' : 'Mark Paid'}
                </ThemedText>
              </Pressable>

              <Pressable
                style={[styles.actionBtn, styles.primaryBtn]}
                disabled={sendingId === invId}
                onPress={() => void emailInvoice(inv)}>
                <ThemedText type="smallBold" style={styles.primaryBtnText}>
                  {sendingId === invId ? 'Sending...' : 'Email Invoice'}
                </ThemedText>
              </Pressable>

              <Pressable
                style={[styles.actionBtn, styles.dangerBtn]}
                disabled={deletingId === invId}
                onPress={() => confirmDelete(inv)}>
                <ThemedText type="smallBold" style={styles.dangerBtnText}>
                  {deletingId === invId ? 'Deleting...' : 'Delete'}
                </ThemedText>
              </Pressable>
            </View>

            {isOpen ? (
              <View style={styles.itemsBox}>
                {loadingItems ? <ThemedText type="small">Loading items...</ThemedText> : null}
                {!loadingItems && lineItems.length === 0 ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    No line items recorded.
                  </ThemedText>
                ) : null}
                {lineItems.map((it, idx) => (
                  <View key={String(it.id ?? idx)} style={styles.itemLine}>
                    <ThemedText type="small">
                      {pickString(it, ['description'])} ({String(it.quantity)}x)
                    </ThemedText>
                    <ThemedText type="smallBold">{formatMoney(Number(it.line_total) || 0)}</ThemedText>
                  </View>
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
  header: { gap: 4 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
  },
  toggleCopy: { flex: 1, gap: 2 },
  toggleBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  toggleBtnActive: {
    backgroundColor: '#F97316',
    borderColor: '#F97316',
  },
  toggleBtnInactive: {
    backgroundColor: '#F8FAFC',
    borderColor: '#CBD5E1',
  },
  toggleBtnTextActive: {
    color: '#FFFFFF',
  },
  toggleBtnTextInactive: {
    color: '#0F172A',
  },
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
  primaryBtn: { backgroundColor: '#F97316', borderColor: '#F97316' },
  primaryBtnText: { color: '#FFFFFF' },
  dangerBtn: { borderColor: '#FCA5A5' },
  dangerBtnText: { color: '#DC2626' },
  itemsBox: { borderTopWidth: 1, borderColor: '#E2E8F0', paddingTop: 8, marginTop: 6, gap: 4 },
  itemLine: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
});