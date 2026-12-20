import type { Session } from '@supabase/supabase-js';
import { createContext, use, useEffect, useRef, useState, type PropsWithChildren } from 'react';

import { supabase } from '../../lib/supabase';
import { registerPushTokenForUser } from '../services/pushNotifications';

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
  const registeredTokenForUserRef = useRef<string | null>(null);
  const syncingPushForUserRef = useRef<string | null>(null);

  function resetAuthSyncRefs() {
    claimedForUserRef.current = null;
    registeredTokenForUserRef.current = null;
    syncingPushForUserRef.current = null;
  }

  async function syncPushToken(activeSession: Session | null) {
    const userId = activeSession?.user?.id ?? null;
    if (!userId) {
      registeredTokenForUserRef.current = null;
      syncingPushForUserRef.current = null;
      return;
    }
    if (
      registeredTokenForUserRef.current === userId ||
      syncingPushForUserRef.current === userId
    ) {
      return;
    }

    syncingPushForUserRef.current = userId;
    try {
      const token = await registerPushTokenForUser(userId);
      if (token) {
        registeredTokenForUserRef.current = userId;
      } else {
        registeredTokenForUserRef.current = null;
      }
    } catch (err) {
      registeredTokenForUserRef.current = null;
      console.warn('Push token registration skipped or failed:', err);
    } finally {
      if (syncingPushForUserRef.current === userId) {
        syncingPushForUserRef.current = null;
      }
    }
  }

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

    try {
      const { error } = await supabase.rpc('claim_technician_invite');
      if (error) {
        claimedForUserRef.current = null;
        console.warn('claim_technician_invite error:', error.message);
      }
    } catch (err) {
      claimedForUserRef.current = null;
      console.warn('claim_technician_invite threw:', err);
    }
  }

  useEffect(() => {
    let isMounted = true;

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!isMounted) return;
        setSession(data.session);
        setIsLoading(false);
        if (data.session) {
          void syncTechnicianInvite(data.session);
          void syncPushToken(data.session);
        } else {
          resetAuthSyncRefs();
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        console.warn('getSession failed:', err);
        setIsLoading(false);
      });

    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;
      setSession(nextSession);
      setIsLoading(false);

      if (event === 'SIGNED_OUT' || !nextSession?.user) {
        resetAuthSyncRefs();
        return;
      }

      void syncTechnicianInvite(nextSession);
      void syncPushToken(nextSession);
    });

    return () => {
      isMounted = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        isLoading,
        signOut: async () => {
          resetAuthSyncRefs();
          await supabase.auth.signOut();
        },
      }}>
      {children}
    </AuthContext.Provider>
  );
}