// Signed-in state for the sign-in gate (ADR-080). The token stays in secure storage
// (session.ts); this context only knows whether one is present and unexpired.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { signOut as apiSignOut } from './api';
import { disablePush } from './push';
import { forgetTrips } from './trips';
import { currentToken, onSessionChange } from './session';
import { clearWalletCache, installWalletCacheGuard } from './walletCache';

export type SessionStatus = 'loading' | 'signedIn' | 'signedOut';

type Auth = { status: SessionStatus; signOut: () => Promise<void> };

const AuthContext = createContext<Auth | null>(null);

/**
 * Sign-out: remove this phone's push registration while the session still works, revoke the
 * session on the server (best effort), then forget the token, trips and wallet.
 */
export async function signOutEverywhere() {
  await disablePush().catch(() => undefined);
  await apiSignOut();
  forgetTrips();
  await clearWalletCache();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  useEffect(() => {
    let active = true;
    const stopGuard = installWalletCacheGuard();
    const stop = onSessionChange((signedIn) => {
      if (!signedIn) forgetTrips();
      if (active) setStatus(signedIn ? 'signedIn' : 'signedOut');
    });
    void currentToken()
      .catch(() => null)
      .then((token) => {
        if (active) setStatus(token ? 'signedIn' : 'signedOut');
      });
    return () => {
      active = false;
      stop();
      stopGuard();
    };
  }, []);
  const value = useMemo<Auth>(() => ({ status, signOut: signOutEverywhere }), [status]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth outside AuthProvider');
  return value;
}
