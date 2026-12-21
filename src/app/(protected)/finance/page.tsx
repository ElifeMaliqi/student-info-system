'use client';

import { useEffect } from 'react';
import { useUser } from '../../../context/UserContext';
import Finance from '../../../views/Finance';
import { useRouter } from 'next/navigation';

export default function FinancePage() {
  const { user } = useUser();
  const router = useRouter();

  const perm = user?.systemRole?.permissions?.find(p => p.module === 'finance');
  const isDeactivated = perm?.actions?.includes('deactivate') ?? false;
  const canView = !isDeactivated && (user?.role === 'admin' || user?.role === 'superadmin');

  useEffect(() => {
    if (user && !canView) router.replace('/dashboard');
  }, [user, canView, router]);

  if (!user || !canView) return null;
  return <Finance />;
}
