import { useCallback, useEffect, useState } from 'react';
import { useSession } from '@/context/session';
import { supabase } from '../../lib/supabase';

export type UserRoleInfo = {
  loading: boolean;
  isTech: boolean;
  isAdminTech: boolean;
  ownerUserId: string | null;
  technicianId: string | null;
  techName: string | null;
  refreshRole: () => Promise<void>;
};

export function useUserRole(): UserRoleInfo {
  const { session } = useSession();
  const uid = session?.user.id ?? null;

  const [state, setState] = useState<Omit<UserRoleInfo, 'refreshRole'>>({
    loading: true,
    isTech: false,
    isAdminTech: false,
    ownerUserId: null,
    technicianId: null,
    techName: null,
  });

  const loadRole = useCallback(async (isMounted?: () => boolean) => {
    const canUpdate = () => (isMounted ? isMounted() : true);

    if (!uid) {
      if (canUpdate()) {
        setState({
          loading: false,
          isTech: false,
          isAdminTech: false,
          ownerUserId: null,
          technicianId: null,
          techName: null,
        });
      }
      return;
    }

    if (canUpdate()) {
      setState((prev) => ({ ...prev, loading: true }));
    }

    const { data } = await supabase
      .from('technicians')
      .select('id, user_id, name, is_admin')
      .eq('auth_user_id', uid)
      .eq('active', true)
      .maybeSingle();

    if (!canUpdate()) return;

    if (data && data.user_id !== uid) {
      const admin = Boolean(data.is_admin);
      setState({
        loading: false,
        isTech: !admin,
        isAdminTech: admin,
        ownerUserId: String(data.user_id),
        technicianId: String(data.id),
        techName: data.name ?? null,
      });
    } else {
      setState({
        loading: false,
        isTech: false,
        isAdminTech: false,
        ownerUserId: uid,
        technicianId: data ? String(data.id) : null,
        techName: data?.name ?? null,
      });
    }
  }, [uid]);

  useEffect(() => {
    let active = true;
    void loadRole(() => active);
    return () => {
      active = false;
    };
  }, [loadRole]);

  const refreshRole = useCallback(async () => {
    await loadRole();
  }, [loadRole]);

  return {
    ...state,
    refreshRole,
  };
}