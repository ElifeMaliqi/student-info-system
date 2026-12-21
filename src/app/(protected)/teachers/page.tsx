'use client';

import { useEffect } from 'react';
import { useUser } from '../../../context/UserContext';
import Teachers from '../../../views/Teachers';
import { useRouter } from 'next/navigation';

export default function TeachersPage() {
  const { user } = useUser();
  const router = useRouter();

  // Admin dashboard only. A custom role can switch it off or make it view only.
  const perm = user?.systemRole?.permissions?.find(p => p.module === 'teachers');
  const isDeactivated = perm?.actions?.includes('deactivate') ?? false;
  const canView = !isDeactivated && (user?.role === 'admin' || user?.role === 'superadmin');

  useEffect(() => {
    if (user && !canView) router.replace('/dashboard');
  }, [user, canView, router]);

  if (!user || !canView) return null;
  return <Teachers />;
}
