'use client';

import { useEffect } from 'react';
import { useUser } from '../../../context/UserContext';
import Settings from '../../../views/Settings';
import { useRouter } from 'next/navigation';

export default function SettingsPage() {
  const { user } = useUser();
  const router = useRouter();

  const perm = user?.systemRole?.permissions?.find(p => p.module === 'settings');
  const isDeactivated = perm?.actions?.includes('deactivate') ?? false;
  const canView = user?.role === 'superadmin' || !isDeactivated;

  useEffect(() => {
    if (user && !canView) router.replace('/dashboard');
  }, [user, canView, router]);

  if (!user || !canView) return null;
  return <Settings role={user.role} />;
}
