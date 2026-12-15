import { useCallback, useEffect, useState } from 'react';

import { supabase } from '../../lib/supabase';
import { errorMessage, type Row } from '@/utils/format';

export function useSupabaseList(table: string) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);

    const ordered = await supabase.from(table).select('*').order('created_at', { ascending: false });
    const result = ordered.error
      ? await supabase.from(table).select('*')
      : ordered;

    if (result.error) {
      setRows([]);
      setError(errorMessage(result.error));
    } else {
      setRows((result.data ?? []) as Row[]);
    }
    setLoading(false);
  }, [table]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { rows, loading, error, refresh };
}

export async function insertRow(table: string, payload: Row, userId?: string) {
  const withUser = userId ? { ...payload, user_id: userId } : payload;
  const first = await supabase.from(table).insert(withUser).select().maybeSingle();

  if (first.error && userId && /user_id/i.test(first.error.message)) {
    return supabase.from(table).insert(payload).select().maybeSingle();
  }

  return first;
}
