'use client';

import { useEffect } from 'react';
import { useUser, useRoleExtra } from '../../../context/UserContext';
import RegistrationApplications from '../../../views/RegistrationApplications';
import { useRouter } from 'next/navigation';

export default function UsersPage() {
  const { user } = useUser();
  const router = useRouter();

  // Superadmin-only "Users", or an admin whose role switches the Users page on.
  const canView = useRoleExtra('users_page');

  useEffect(() => {
    if (user && !canView) router.replace('/dashboard');
  }, [user, canView, router]);

  if (!user || !canView) return null;
  return <RegistrationApplications />;
}
