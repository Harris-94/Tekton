import type { Session } from '@supabase/supabase-js';
import { createContext, use, useEffect, useRef, useState, type PropsWithChildren } from 'react';

import { supabase } from '../../lib/supabase';

type AuthContextValue = {
  session: Session | null;
  isLoading: boolean;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function useSession() {
  const value = use(AuthContext);
  if (!value) {
    throw new Error('useSession must be used within a SessionProvider');
  }
  return value;
}

export function SessionProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const claimedForUserRef = useRef<string | null>(null);

  async function syncTechnicianInvite(activeSession: Session | null) {
    const userId = activeSession?.user?.id ?? null;
    if (!userId) {
      claimedForUserRef.current = null;
      return;
    }
    if (claimedForUserRef.current === userId) {
      return;
    }
    claimedForUserRef.current = userId;

    const { error } = await supabase.rpc('claim_technician_invite');
    if (error) {
      console.warn('claim_technician_invite error:', error.message);
    }
  }

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setIsLoading(false);
      if (data.session) {
        void syncTechnicianInvite(data.session);
      }
    });

    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      void syncTechnicianInvite(nextSession);
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        isLoading,
        signOut: async () => {
          claimedForUserRef.current = null;
          await supabase.auth.signOut();
        },
      }}>
      {children}
    </AuthContext.Provider>
  );
}