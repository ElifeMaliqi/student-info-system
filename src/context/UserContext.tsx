'use client';

import { createContext, useContext, useEffect, useState, useRef, useCallback, ReactNode } from 'react';
import { User, Role, SystemRole } from '../types';

const TOKEN_KEY = 'fma_sis_token';
// The superadmin's own token while they impersonate someone (see data-client).
const IMPERSONATOR_KEY = 'fma_sis_impersonator_token';

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

function removeToken() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(IMPERSONATOR_KEY);
}

/**
 * An impersonation session that is no longer valid (expired after 1 hour, or the
 * user was removed) falls back to the superadmin's own session instead of
 * logging them out. Returns true when a saved token was put back.
 */
function restoreImpersonator(): boolean {
  if (typeof window === 'undefined') return false;
  const own = localStorage.getItem(IMPERSONATOR_KEY);
  if (!own) return false;
  localStorage.setItem(TOKEN_KEY, own);
  localStorage.removeItem(IMPERSONATOR_KEY);
  return true;
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function fetchUserData(_userId: string): Promise<User | null> {
  const headers = authHeaders();

  // Profile + system role + permissions for the *authenticated* user. The server
  // derives the user id from the session token, so no id is sent from the client.
  const resp = await fetch('/api/rpc', {
    method: 'POST',
    headers,
    body: JSON.stringify({ fn: 'get_user_context', args: {} }),
  });

  if (!resp.ok) return null;
  const result = await resp.json();
  const row = result.data;
  if (!row) return null;

  const parseActions = (a: unknown): string[] => {
    if (Array.isArray(a)) return a as string[];
    if (typeof a === 'string') {
      try { const p = JSON.parse(a); return Array.isArray(p) ? p : []; } catch { return []; }
    }
    return [];
  };

  let systemRole: SystemRole | undefined;
  if (row.sr_id) {
    const rawPerms: Array<{ id: string; module: string; actions: unknown }> = row.sr_permissions || [];
    systemRole = {
      id: row.sr_id,
      name: row.sr_name,
      description: row.sr_description || '',
      isSystemRole: !!row.sr_is_system_role,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      permissions: rawPerms.map(p => ({
        id: p.id,
        roleId: row.sr_id,
        module: p.module,
        actions: parseActions(p.actions),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    };
  }

  return {
    id: row.id,
    email: row.email || '',
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role as Role,
    avatar: row.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${row.email || row.id}`,
    mustChangePassword: !!row.must_change_password,
    systemRole,
  };
}

export interface Impersonator {
  id: string;
  name: string;
}

type SessionInfo = { user: { id: string; email: string }; impersonator: Impersonator | null };

/** 'invalid' = the server answered that the token is not (or no longer) valid. */
async function fetchSession(token: string | null): Promise<SessionInfo | 'invalid' | null> {
  if (!token) return 'invalid';
  try {
    const resp = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    const user = json?.data?.session?.user;
    if (!user) return 'invalid';
    return { user, impersonator: json?.data?.impersonator ?? null };
  } catch {
    return null;
  }
}

/**
 * The current session, 'invalid' when the server says there is none, or null
 * when the check itself failed (network error, server error, or the request was
 * cut off by a page reload). Only 'invalid' may sign the user out.
 */
async function validateSession(): Promise<SessionInfo | 'invalid' | null> {
  let token = getToken();
  let session = await fetchSession(token);
  if (session === 'invalid' && restoreImpersonator()) {
    token = getToken();
    session = await fetchSession(token);
  }
  if (!session || session === 'invalid') return session;
  // A saved superadmin token with no impersonation running is left over
  // (e.g. someone else signed in on this browser); drop it. Skipped if the token
  // changed meanwhile (an impersonation was just started).
  if (!session.impersonator && getToken() === token && typeof window !== 'undefined') {
    localStorage.removeItem(IMPERSONATOR_KEY);
  }
  return session;
}

interface UserContextType {
  user: User | null;
  /** The superadmin behind this session while they impersonate `user`. */
  impersonator: Impersonator | null;
  ready: boolean;
  setUser: (user: User | null) => void;
  reloadUser: () => Promise<void>;
}

const UserContext = createContext<UserContextType>({
  user: null,
  impersonator: null,
  ready: false,
  setUser: () => {},
  reloadUser: async () => {},
});

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [impersonator, setImpersonator] = useState<Impersonator | null>(null);
  const [ready, setReady] = useState(false);
  const userRef = useRef<User | null>(null);

  useEffect(() => { userRef.current = user; }, [user]);

  const reloadUser = useCallback(async () => {
    const session = await validateSession();
    if (session === 'invalid') {
      removeToken();
      setImpersonator(null);
      setUser(null);
      return;
    }
    // The check failed (e.g. cut off by navigation): keep the current state.
    if (!session) return;
    const appUser = await fetchUserData(session.user.id).catch(() => null);
    if (!appUser) return;
    setImpersonator(session.impersonator);
    setUser(appUser);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      let session = await validateSession();
      if (cancelled) return;
      // One retry when the check itself failed, before showing the login page.
      if (session === null) {
        await new Promise((r) => setTimeout(r, 1500));
        if (cancelled) return;
        session = await validateSession();
        if (cancelled) return;
      }

      if (session === 'invalid') {
        removeToken();
        setImpersonator(null);
        setUser(null);
        setReady(true);
        return;
      }
      if (!session) {
        // Still couldn't check: show the login page but keep the token, so the
        // next load signs the user straight back in.
        setUser(null);
        setReady(true);
        return;
      }

      const appUser = await fetchUserData(session.user.id).catch(() => null);
      if (cancelled) return;
      setImpersonator(session.impersonator);
      setUser(appUser);
      setReady(true);
    }

    void boot();

    const onVisible = () => {
      if (document.visibilityState === 'visible') void reloadUser();
    };
    document.addEventListener('visibilitychange', onVisible);

    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('sis_permissions_update');
      bc.onmessage = () => void reloadUser();
    } catch {}

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      bc?.close();
    };
  }, [reloadUser]);

  return (
    <UserContext.Provider value={{ user, impersonator, ready, setUser, reloadUser }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  return useContext(UserContext);
}

/**
 * Whether the signed-in person may use a superadmin feature: superadmins always,
 * admins when their custom role (Settings > Roles) switches the extra on.
 * Keys match ROLE_EXTRAS in src/server/module-permissions.ts.
 */
export function useRoleExtra(extra: string): boolean {
  const { user } = useContext(UserContext);
  if (user?.role === 'superadmin') return true;
  if (user?.role !== 'admin') return false;
  return !!user.systemRole?.permissions?.find(p => p.module === 'extras')?.actions.includes(extra);
}

export function useModulePermissions(module: string) {
  const { user } = useContext(UserContext);
  const perm = user?.systemRole?.permissions?.find(p => p.module === module);

  if (!perm || perm.actions.length === 0) {
    return { isDeactivated: false, isOverridden: false, canCreate: true, canUpdate: true, canDelete: true };
  }

  if (perm.actions.includes('deactivate')) {
    return { isDeactivated: true, isOverridden: true, canCreate: false, canUpdate: false, canDelete: false };
  }

  return {
    isDeactivated: false,
    isOverridden: true,
    canCreate: perm.actions.includes('create'),
    canUpdate: perm.actions.includes('update'),
    canDelete: perm.actions.includes('delete'),
  };
}
