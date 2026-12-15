import { useEffect, useState } from 'react';
import { useSession } from '@/context/session';
import { supabase } from '../../lib/supabase';

export type UserRoleInfo = {
  loading: boolean;
  isTech: boolean;
  isAdminTech: boolean;
  ownerUserId: string | null;
  technicianId: string | null;
  techName: string | null;
};

export function useUserRole(): UserRoleInfo {
  const { session } = useSession();
  const [state, setState] = useState<UserRoleInfo>({
    loading: true,
    isTech: false,
    isAdminTech: false,
    ownerUserId: null,
    technicianId: null,
    techName: null,
  });

  useEffect(() => {
    let active = true;
    async function checkRole() {
      const uid = session?.user.id;
      if (!uid) {
        if (active) {
          setState({ loading: false, isTech: false, isAdminTech: false, ownerUserId: null, technicianId: null, techName: null });
        }
        return;
      }
      const { data } = await supabase
        .from('technicians')
        .select('id, user_id, name, is_admin')
        .eq('auth_user_id', uid)
        .eq('active', true)
        .maybeSingle();

      if (!active) return;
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
    }
    void checkRole();
    return () => { active = false; };
  }, [session?.user.id]);

  return state;
}
