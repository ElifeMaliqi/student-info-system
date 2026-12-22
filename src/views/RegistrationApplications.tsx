'use client';

import { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { CheckCircle, XCircle, Clock, User, Mail, Phone, Calendar, MapPin, FileText, AlertCircle, Loader2, Archive, ArchiveRestore, Trash2, VenetianMask, Search, ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useModulePermissions, useUser } from '../context/UserContext';
import { api } from '../services/api';
import { RegistrationApplication, Class, UserWithRole, SystemRole } from '../types';
import { Skeleton } from '../components/Skeleton';
import { effectiveAge } from '../utils/age';
import { NoteField, EMPTY_NOTE, saveNote, useConfirm, useRecordNotes, RecordNotesButton, type NoteValue } from '../components/NoteField';
import { supabase } from '../lib/supabase';

const PAGE_SIZE = 25;

export default function RegistrationApplications() {
  const { t } = useLanguage();
  const { user } = useUser();
  const { isOverridden: permOverridden, canUpdate, canDelete } = useModulePermissions('registrations');
  const [applications, setApplications] = useState<RegistrationApplication[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedApp, setSelectedApp] = useState<RegistrationApplication | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'archived' | 'missing'>('all');
  const [roleTab, setRoleTab] = useState<'student' | 'teacher' | 'admin'>('student');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  // Admin accounts have no registration application, so the Admins tab lists their
  // profiles instead. Loaded the first time the tab opens. Only superadmins (and
  // admins whose role switches on the Users page) reach this page; giving roles
  // and impersonating stay superadmin-only.
  const isSuperadmin = user?.role === 'superadmin';
  const notesFor = useRecordNotes(['registration', 'account'], user?.role === 'admin' || isSuperadmin);
  const [admins, setAdmins] = useState<UserWithRole[] | null>(null);
  const [adminsError, setAdminsError] = useState('');
  const [enrolledEmails, setEnrolledEmails] = useState<Set<string>>(new Set());
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'approve' | 'reject' | 'archive' | null>(null);
  const [rejectNotes, setRejectNotes] = useState('');
  const [approveClasses, setApproveClasses] = useState<Class[]>([]);
  const [selectedClassId, setSelectedClassId] = useState('');
  const [loadingClasses, setLoadingClasses] = useState(false);
  const [archivedClasses, setArchivedClasses] = useState<{ classId: string; classTitle: string; programId: string | null }[]>([]);
  const [selectedRestoreClassIds, setSelectedRestoreClassIds] = useState<Set<string>>(new Set());
  // Optional admin note for the approve/reject step; fresh each time the step changes.
  const [note, setNote] = useState<NoteValue>(EMPTY_NOTE);
  const [confirmEl, ask] = useConfirm();

  useEffect(() => {
    loadApplications();
  }, []);

  useEffect(() => { setNote(EMPTY_NOTE); }, [confirmAction, selectedApp?.id]);

  // Any change to the search, filter or tab starts again from page 1.
  useEffect(() => { setPage(1); }, [search, filter, roleTab]);

  // Custom roles (Superadmin > Roles) a superadmin can give admins and teachers.
  const [customRoles, setCustomRoles] = useState<SystemRole[]>([]);
  const [teacherAccounts, setTeacherAccounts] = useState<Map<string, { id: string; roleId: string | null }>>(new Map());
  const [savingRoleFor, setSavingRoleFor] = useState<string | null>(null);
  useEffect(() => {
    if (!isSuperadmin) return;
    api.roles.getAll().then(roles => setCustomRoles(roles.filter(r => !r.isSystemRole))).catch(() => setCustomRoles([]));
  }, [isSuperadmin]);
  useEffect(() => {
    if (!isSuperadmin || roleTab !== 'teacher') return;
    api.users.getAll({ role: 'teacher' })
      .then(list => setTeacherAccounts(new Map(list.map(u => [u.email.toLowerCase(), { id: u.id, roleId: u.roleId ?? null }]))))
      .catch(() => setTeacherAccounts(new Map()));
  }, [isSuperadmin, roleTab]);

  const changeRole = async (userId: string, email: string, name: string, roleId: string) => {
    setSavingRoleFor(userId);
    try {
      await api.users.setSystemRole(userId, roleId || null);
      const roleName = customRoles.find(r => r.id === roleId)?.name || t('roles.default_access');
      await saveNote('people', `Role set – ${name}: ${roleName}`, null);
      setAdmins(prev => prev && prev.map(a => (a.id === userId ? { ...a, roleId: roleId || undefined } : a)));
      setTeacherAccounts(prev => new Map(prev).set(email.toLowerCase(), { id: userId, roleId: roleId || null }));
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to change the role');
    } finally {
      setSavingRoleFor(null);
    }
  };

  const rolePicker = (userId: string, email: string, name: string, roleId: string | null | undefined) => (
    <div className="mt-3 flex items-center gap-2 text-sm text-white/60" onClick={(e) => e.stopPropagation()}>
      <ShieldCheck className="w-4 h-4" />
      <span>{t('roles.picker_label')}</span>
      <select
        value={roleId || ''}
        disabled={savingRoleFor === userId}
        onChange={(e) => void changeRole(userId, email, name, e.target.value)}
        className="glass-select px-3 py-1.5 rounded-xl text-sm text-white disabled:opacity-50"
      >
        <option value="">{t('roles.default_access')}</option>
        {customRoles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      {savingRoleFor === userId && <Loader2 className="w-4 h-4 animate-spin" />}
    </div>
  );

  useEffect(() => {
    if (roleTab !== 'admin' || admins !== null) return;
    api.users.getAll({ role: 'admin' })
      .then(setAdmins)
      .catch((e) => { setAdmins([]); setAdminsError(e instanceof Error ? e.message : 'Failed to load admins'); });
  }, [roleTab, admins]);

  const loadApplications = async () => {
    try {
      setIsLoading(true);
      const [data, emails] = await Promise.all([
        api.registrations.getAll(),
        api.registrations.getEnrolledStudentEmails(),
      ]);
      setApplications(data);
      setEnrolledEmails(new Set(emails.map(e => e.toLowerCase())));
    } catch (error) {
      console.error('Failed to load applications:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const closeModal = () => {
    setSelectedApp(null);
    setConfirmAction(null);
    setRejectNotes('');
    setApproveClasses([]);
    setSelectedClassId('');
    setArchivedClasses([]);
    setSelectedRestoreClassIds(new Set());
  };

  const openApproveConfirm = async (app: RegistrationApplication, e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    setSelectedApp(app);
    setConfirmAction('approve');
    setSelectedClassId('');
    setArchivedClasses([]);
    setSelectedRestoreClassIds(new Set());
    if (app.role === 'student') {
      setLoadingClasses(true);
      try {
        const [classes, archived] = await Promise.all([
          app.program ? api.classes.getByProgram(app.program) : Promise.resolve([]),
          api.registrations.getArchivedClasses(app.email),
        ]);
        setApproveClasses(classes);
        setArchivedClasses(archived);
      } catch {
        setApproveClasses([]);
        setArchivedClasses([]);
      } finally {
        setLoadingClasses(false);
      }
    } else {
      setApproveClasses([]);
    }
  };

  const openRejectConfirm = (app: RegistrationApplication, e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    setSelectedApp(app);
    setRejectNotes('');
    setConfirmAction('reject');
  };

  const doApprove = async () => {
    if (!selectedApp) return;
    if (selectedApp.role === 'student' && approveClasses.length > 0 && !selectedClassId && selectedRestoreClassIds.size === 0) {
      alert('Please select a class for this student, or choose previous classes to restore.');
      return;
    }
    try {
      setProcessingId(selectedApp.id);
      await api.registrations.approve(
        selectedApp.id,
        selectedClassId || undefined,
        Array.from(selectedRestoreClassIds),
      );
      await saveNote('people', `Registration approved – ${selectedApp.firstName} ${selectedApp.lastName} (${selectedApp.role})`, note, { type: 'registration', id: selectedApp.id });
      await loadApplications();
      closeModal();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to approve application');
    } finally {
      setProcessingId(null);
    }
  };

  const doReject = async () => {
    if (!selectedApp) return;
    try {
      setProcessingId(selectedApp.id);
      await api.registrations.reject(selectedApp.id, rejectNotes);
      await saveNote('people', `Registration rejected – ${selectedApp.firstName} ${selectedApp.lastName} (${selectedApp.role})`, note, { type: 'registration', id: selectedApp.id });
      await loadApplications();
      closeModal();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to reject application');
    } finally {
      setProcessingId(null);
    }
  };

  const doArchive = async (app: RegistrationApplication, e?: { stopPropagation: () => void }) => {
    e?.stopPropagation();
    const name = `${app.firstName} ${app.lastName}`;
    const archiveNote = await ask({ title: `${t('registrations.archive')}?`, message: app.status === 'approved' ? t(app.role === 'student' ? 'registrations.archive_student_msg' : 'registrations.archive_account_msg').replace('{name}', name) : <strong className="text-white/80">{name}</strong>, confirmLabel: t('registrations.archive'), danger: false });
    if (!archiveNote) return;
    try {
      setProcessingId(app.id);
      await api.registrations.archive(app);
      await saveNote('people', `Registration archived – ${name} (${app.role})`, archiveNote, { type: 'registration', id: app.id });
      await loadApplications();
      if (selectedApp?.id === app.id) closeModal();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to archive application');
    } finally {
      setProcessingId(null);
    }
  };

  const doUnarchive = async (app: RegistrationApplication, e?: { stopPropagation: () => void }) => {
    e?.stopPropagation();
    const name = `${app.firstName} ${app.lastName}`;
    const unarchiveNote = await ask({ title: `${t('registrations.unarchive')}?`, message: <strong className="text-white/80">{name}</strong>, confirmLabel: t('registrations.unarchive'), danger: false });
    if (!unarchiveNote) return;
    try {
      setProcessingId(app.id);
      await api.registrations.unarchive(app);
      await saveNote('people', `Registration unarchived – ${name} (${app.role})`, unarchiveNote, { type: 'registration', id: app.id });
      await loadApplications();
      if (selectedApp?.id === app.id) closeModal();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to unarchive application');
    } finally {
      setProcessingId(null);
    }
  };

  const doDelete = async (app: RegistrationApplication, e?: { stopPropagation: () => void }) => {
    e?.stopPropagation();
    const deleteNote = await ask({ title: `${t('notes.delete')}?`, message: t('registrations.delete_confirm').replace('{name}', `${app.firstName} ${app.lastName}`), confirmLabel: t('notes.delete') });
    if (!deleteNote) return;
    try {
      setProcessingId(app.id);
      await api.registrations.deleteWithAccount(app);
      await saveNote('people', `Registration and account deleted – ${app.firstName} ${app.lastName} (${app.role})`, deleteNote);
      await loadApplications();
      if (selectedApp?.id === app.id) closeModal();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to delete');
    } finally {
      setProcessingId(null);
    }
  };

  // Superadmin only (the server checks too): archive keeps the admin's data but
  // blocks their access, delete removes the account and its data for good.
  const doArchiveAdmin = async (a: UserWithRole) => {
    const archive = !a.isArchived;
    const name = `${a.firstName} ${a.lastName}`;
    const label = archive ? t('registrations.archive') : t('registrations.unarchive');
    const adminNote = await ask({ title: `${label}?`, message: t(archive ? 'registrations.archive_account_msg' : 'registrations.unarchive_account_msg').replace('{name}', name), confirmLabel: label, danger: false });
    if (!adminNote) return;
    try {
      setProcessingId(a.id);
      await api.users.setArchived(a.id, archive);
      await saveNote('people', `Admin account ${archive ? 'archived' : 'unarchived'} – ${name}`, adminNote, { type: 'account', id: a.email.toLowerCase() });
      setAdmins(prev => prev && prev.map(x => (x.id === a.id ? { ...x, isArchived: archive } : x)));
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to change the account');
    } finally {
      setProcessingId(null);
    }
  };

  const doDeleteAdmin = async (a: UserWithRole) => {
    const name = `${a.firstName} ${a.lastName}`;
    const deleteNote = await ask({ title: `${t('notes.delete')}?`, message: t('registrations.delete_admin_confirm').replace('{name}', name), confirmLabel: t('notes.delete') });
    if (!deleteNote) return;
    try {
      setProcessingId(a.id);
      await api.users.deleteAdmin(a.id);
      await saveNote('people', `Admin account deleted – ${name}`, deleteNote);
      setAdmins(prev => prev && prev.filter(x => x.id !== a.id));
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to delete');
    } finally {
      setProcessingId(null);
    }
  };

  // Superadmin only: switch this browser to the user's account (the server checks
  // the role too). Logged on the server; full reload so nothing stays loaded as
  // the superadmin.
  const doImpersonate = async (key: string, target: { userId?: string; email?: string }, name: string, e?: { stopPropagation: () => void }) => {
    e?.stopPropagation();
    const confirmed = await ask({
      title: t('impersonate.confirm_title').replace('{name}', name),
      message: t('impersonate.confirm_msg'),
      confirmLabel: t('impersonate.button'),
      danger: false,
      withNote: false,
    });
    if (!confirmed) return;
    setProcessingId(key);
    const { error } = await supabase.auth.startImpersonation(target);
    if (error) {
      setProcessingId(null);
      alert(error.message);
      return;
    }
    window.location.assign('/dashboard');
  };

  // Students and teachers are listed separately; every filter works within the chosen group.
  const roleApps = applications.filter(a => a.role === roleTab);

  // Active = not archived. Archived = is_archived flag set.
  const activeApps = roleApps.filter(a => !a.isArchived);
  const archivedApps = roleApps.filter(a => a.isArchived);

  // For approved students, surface the records still missing a degree, a
  // location, or a class enrollment so admins can complete them.
  const getMissingInfo = (app: RegistrationApplication): string[] => {
    const missing: string[] = [];
    if (!app.program?.trim()) missing.push(t('registrations.missing_degree'));
    if (!app.location?.trim()) missing.push(t('registrations.missing_location'));
    if (!enrolledEmails.has((app.email || '').toLowerCase())) missing.push(t('registrations.missing_class'));
    return missing;
  };
  const isMissingInfo = (app: RegistrationApplication): boolean =>
    app.role === 'student' && app.status === 'approved' && getMissingInfo(app).length > 0;
  const missingInfoApps = activeApps.filter(isMissingInfo);

  const filteredApps = filter === 'archived'
    ? archivedApps
    : filter === 'missing'
    ? missingInfoApps
    : activeApps.filter(app => filter === 'all' || app.status === filter);

  // Search by name, email or phone, then show 25 users per page.
  const q = search.trim().toLowerCase();
  const matchesSearch = (u: { firstName?: string; lastName?: string; email?: string; phone?: string; secondaryPhone?: string }) =>
    !q || [`${u.firstName ?? ''} ${u.lastName ?? ''}`, u.email, u.phone, u.secondaryPhone]
      .some(v => (v ?? '').toLowerCase().includes(q));
  const searchedApps = filteredApps.filter(matchesSearch);
  const activeAdmins = (admins ?? []).filter(a => !a.isArchived);
  const archivedAdmins = (admins ?? []).filter(a => a.isArchived);
  const searchedAdmins = (filter === 'archived' ? archivedAdmins : activeAdmins).filter(matchesSearch);
  const total = roleTab === 'admin' ? searchedAdmins.length : searchedApps.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const firstShown = total === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const lastShown = Math.min(currentPage * PAGE_SIZE, total);
  const pagedApps = searchedApps.slice(firstShown - 1, lastShown);
  const pagedAdmins = searchedAdmins.slice(firstShown - 1, lastShown);

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'pending': return 'text-amber-400 bg-amber-400/10 border-amber-400/20';
      case 'approved': return 'text-emerald-400 bg-emerald-400/10 border-emerald-400/20';
      case 'rejected': return 'text-red-400 bg-red-400/10 border-red-400/20';
      default: return 'text-white/40 bg-white/5 border-white/10';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight mb-1">
            {t('nav.users')}
          </h1>
          <p className="text-white/50 text-sm">
            {t('registrations.desc')}
          </p>
        </div>

        {roleTab === 'admin' && <div className="flex flex-wrap gap-2">
          {(['all', 'archived'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-4 py-2 text-xs font-medium uppercase tracking-wider rounded-xl transition-all flex items-center gap-1.5 ${
                (filter === 'archived') === (f === 'archived')
                  ? 'bg-gradient-to-r from-[#fc0ce4] to-[#949ce4] text-white'
                  : 'bg-white/5 text-white/50 hover:text-white hover:bg-white/10'
              }`}
            >
              {f === 'archived' && <Archive className="w-3.5 h-3.5" />}
              {f === 'archived' ? t('registrations.archived') : t('registrations.active')} ({f === 'archived' ? archivedAdmins.length : activeAdmins.length})
            </button>
          ))}
        </div>}
        {roleTab !== 'admin' && <div className="flex flex-wrap gap-2">
          {(['all', 'pending', 'approved', 'rejected'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-4 py-2 text-xs font-medium uppercase tracking-wider rounded-xl transition-all ${
                filter === f
                  ? 'bg-gradient-to-r from-[#fc0ce4] to-[#949ce4] text-white'
                  : 'bg-white/5 text-white/50 hover:text-white hover:bg-white/10'
              }`}
            >
              {f === 'all' ? t('registrations.all') : f === 'pending' ? t('registrations.pending_filter') : f === 'approved' ? t('registrations.approved_filter') : t('registrations.rejected_filter')} ({activeApps.filter(a => f === 'all' || a.status === f).length})
            </button>
          ))}
          <button
            onClick={() => setFilter('missing')}
            className={`px-4 py-2 text-xs font-medium uppercase tracking-wider rounded-xl transition-all flex items-center gap-1.5 ${
              filter === 'missing'
                ? 'bg-gradient-to-r from-[#fc0ce4] to-[#949ce4] text-white'
                : 'bg-white/5 text-white/50 hover:text-white hover:bg-white/10'
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5" />
            {t('registrations.missing_info')} ({missingInfoApps.length})
          </button>
          <button
            onClick={() => setFilter('archived')}
            className={`px-4 py-2 text-xs font-medium uppercase tracking-wider rounded-xl transition-all flex items-center gap-1.5 ${
              filter === 'archived'
                ? 'bg-gradient-to-r from-[#fc0ce4] to-[#949ce4] text-white'
                : 'bg-white/5 text-white/50 hover:text-white hover:bg-white/10'
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            {t('registrations.archived')} ({archivedApps.length})
          </button>
        </div>}
      </div>

      <div className="flex flex-wrap gap-2">
        {(['student', 'teacher', 'admin'] as const).map((r) => (
          <button
            key={r}
            onClick={() => setRoleTab(r)}
            className={`px-4 py-2 text-xs font-medium uppercase tracking-wider rounded-xl transition-all ${
              roleTab === r
                ? 'bg-gradient-to-r from-[#fc0ce4] to-[#949ce4] text-white'
                : 'bg-white/5 text-white/50 hover:text-white hover:bg-white/10'
            }`}
          >
            {r === 'student' ? t('nav.students') : r === 'teacher' ? t('nav.teachers') : t('registrations.admins')}
          </button>
        ))}
      </div>

      <div className="relative w-full sm:w-72 group">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/30 group-focus-within:text-[#fc0ce4] transition-colors" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('registrations.search')}
          className="w-full bg-white/5 border border-white/5 rounded-xl py-2 pl-10 pr-4 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-[#fc0ce4]/40 focus:bg-[#fc0ce4]/5 focus:shadow-[0_0_15px_rgba(252,12,228,0.1)] transition-all"
        />
      </div>

      {roleTab === 'admin' ? (
        admins === null ? (
          <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-white/40" /></div>
        ) : searchedAdmins.length === 0 ? (
          <div className="glass-card p-12 rounded-2xl text-center">
            <AlertCircle className="w-12 h-12 text-white/20 mx-auto mb-4" />
            <p className="text-white/50">{adminsError || t('registrations.no_admins')}</p>
          </div>
        ) : (
          <div className="grid gap-4">
            {pagedAdmins.map((a) => (
              <div key={a.id} className="glass-card p-6 rounded-2xl">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#fc0ce4] to-[#949ce4] flex items-center justify-center flex-shrink-0">
                    <User className="w-6 h-6 text-white" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-2">
                      <h3 className="font-medium text-lg">{a.firstName} {a.lastName}</h3>
                      <span className="text-[10px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full border border-white/10 bg-white/5 text-white/70">
                        admin
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-sm text-white/60">
                      <Mail className="w-4 h-4" />
                      {a.email}
                    </div>
                    {a.createdAt && (
                      <div className="mt-2 text-xs text-white/40">
                        {t('registrations.created')} {new Date(a.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                      </div>
                    )}
                    {isSuperadmin && rolePicker(a.id, a.email, `${a.firstName} ${a.lastName}`, a.roleId)}
                  </div>
                  <RecordNotesButton
                    notes={notesFor('account', a.email?.toLowerCase())}
                    className="p-2 rounded-xl bg-[#949ce4]/10 text-[#949ce4] hover:bg-[#949ce4]/20 transition-colors flex items-center gap-1.5 text-xs font-medium"
                  />
                  {isSuperadmin && (
                    <button
                      onClick={(e) => doImpersonate(a.id, { userId: a.id }, `${a.firstName} ${a.lastName}`, e)}
                      disabled={!!processingId}
                      className="p-2 rounded-xl bg-white/5 text-white/40 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50"
                      title={t('impersonate.button')}
                    >
                      {processingId === a.id ? <Loader2 className="w-5 h-5 animate-spin" /> : <VenetianMask className="w-5 h-5" />}
                    </button>
                  )}
                  {isSuperadmin && (
                    <button
                      onClick={() => doArchiveAdmin(a)}
                      disabled={!!processingId}
                      className={a.isArchived
                        ? 'p-2 rounded-xl bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 transition-colors disabled:opacity-50'
                        : 'p-2 rounded-xl bg-white/5 text-white/40 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50'}
                      title={a.isArchived ? t('registrations.unarchive') : t('registrations.archive')}
                    >
                      {a.isArchived ? <ArchiveRestore className="w-5 h-5" /> : <Archive className="w-5 h-5" />}
                    </button>
                  )}
                  {isSuperadmin && (
                    <button
                      onClick={() => doDeleteAdmin(a)}
                      disabled={!!processingId}
                      className="p-2 rounded-xl bg-red-400/10 text-red-400 hover:bg-red-400/20 transition-colors disabled:opacity-50"
                      title={t('registrations.delete')}
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : isLoading ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="glass-card p-6 rounded-2xl">
              <Skeleton className="w-48 h-6 mb-4" />
              <div className="grid grid-cols-2 gap-4">
                <Skeleton className="w-full h-4" />
                <Skeleton className="w-full h-4" />
              </div>
            </div>
          ))}
        </div>
      ) : searchedApps.length === 0 ? (
        <div className="glass-card p-12 rounded-2xl text-center">
          <AlertCircle className="w-12 h-12 text-white/20 mx-auto mb-4" />
          <p className="text-white/50">{t('registrations.no_applications')}</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {pagedApps.map((app) => (
            <motion.div
              key={app.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="glass-card p-6 rounded-2xl hover:bg-white/5 transition-colors cursor-pointer"
              onClick={() => setSelectedApp(app)}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-4 flex-1">
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#fc0ce4] to-[#949ce4] flex items-center justify-center flex-shrink-0">
                    <User className="w-6 h-6 text-white" />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-2">
                      <h3 className="font-medium text-lg">
                        {app.firstName} {app.lastName}
                      </h3>
                      <span className={`text-[10px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full border ${getStatusColor(app.status)}`}>
                        {app.status}
                      </span>
                      <span className="text-[10px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full border border-white/10 bg-white/5 text-white/70">
                        {app.role}
                      </span>
                      {filter === 'missing' && getMissingInfo(app).map(label => (
                        <span key={label} className="text-[10px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full border border-amber-400/20 bg-amber-400/10 text-amber-400">
                          {label}
                        </span>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                      <div className="flex items-center gap-2 text-white/60">
                        <Mail className="w-4 h-4" />
                        {app.email}
                      </div>
                      {app.phone && (
                        <div className="flex items-center gap-2 text-white/60">
                          <Phone className="w-4 h-4" />
                          {app.phone}
                        </div>
                      )}
                      {app.secondaryPhone && (
                        <div className="flex items-center gap-2 text-white/60">
                          <Phone className="w-4 h-4" />
                          {app.secondaryPhone}
                        </div>
                      )}
                      {app.program && (
                        <div className="flex items-center gap-2 text-white/60">
                          <FileText className="w-4 h-4" />
                          {app.program}
                        </div>
                      )}
                      {app.location && (
                        <div className="flex items-center gap-2 text-white/60">
                          <MapPin className="w-4 h-4" />
                          {app.location}
                        </div>
                      )}
                    </div>

                    {app.createdAt && (
                      <div className="mt-2 text-xs text-white/40">
                        {t('registrations.applied')} {app.createdAt}
                      </div>
                    )}
                    {isSuperadmin && app.role === 'teacher' && (() => {
                      const account = teacherAccounts.get((app.email || '').toLowerCase());
                      return account ? rolePicker(account.id, app.email, `${app.firstName} ${app.lastName}`, account.roleId) : null;
                    })()}
                  </div>
                </div>

                <div className="flex gap-2">
                <RecordNotesButton
                  notes={[...notesFor('registration', app.id), ...notesFor('account', app.email?.toLowerCase())]}
                  className="p-2 rounded-xl bg-[#949ce4]/10 text-[#949ce4] hover:bg-[#949ce4]/20 transition-colors flex items-center gap-1.5 text-xs font-medium"
                />
                {isSuperadmin && app.status === 'approved' && (
                  <button
                    onClick={(e) => doImpersonate(app.id, { email: app.email }, `${app.firstName} ${app.lastName}`, e)}
                    disabled={!!processingId}
                    className="p-2 rounded-xl bg-white/5 text-white/40 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50"
                    title={t('impersonate.button')}
                  >
                    {processingId === app.id ? <Loader2 className="w-5 h-5 animate-spin" /> : <VenetianMask className="w-5 h-5" />}
                  </button>
                )}
                {app.status === 'pending' && !app.isArchived && (
                  <div className="flex gap-2">
                    {(!permOverridden || canUpdate) && (
                      <button
                        onClick={(e) => openApproveConfirm(app, e)}
                        disabled={!!processingId}
                        className="p-2 rounded-xl bg-emerald-500 text-white hover:bg-emerald-600 transition-colors disabled:opacity-50"
                        title={t('registrations.approve')}
                      >
                        <CheckCircle className="w-5 h-5" />
                      </button>
                    )}
                    {(!permOverridden || canUpdate) && (
                      <button
                        onClick={(e) => openRejectConfirm(app, e)}
                        disabled={!!processingId}
                        className="p-2 rounded-xl bg-red-400/10 text-red-400 hover:bg-red-400/20 transition-colors disabled:opacity-50"
                        title={t('registrations.reject')}
                      >
                        <XCircle className="w-5 h-5" />
                      </button>
                    )}
                    {(!permOverridden || canDelete) && (
                      <button
                        onClick={(e) => doArchive(app, e)}
                        disabled={!!processingId}
                        className="p-2 rounded-xl bg-white/5 text-white/40 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50"
                        title={t('registrations.archive')}
                      >
                        <Archive className="w-5 h-5" />
                      </button>
                    )}
                  </div>
                )}
                {!app.isArchived && app.status !== 'pending' && (!permOverridden || canDelete) && (
                  <button
                    onClick={(e) => doArchive(app, e)}
                    disabled={!!processingId}
                    className="p-2 rounded-xl bg-white/5 text-white/40 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50"
                    title={t('registrations.archive')}
                  >
                    <Archive className="w-5 h-5" />
                  </button>
                )}
                {app.isArchived && (!permOverridden || canDelete) && (
                  <button
                    onClick={(e) => doUnarchive(app, e)}
                    disabled={!!processingId}
                    className="p-2 rounded-xl bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 transition-colors disabled:opacity-50"
                    title={t('registrations.unarchive')}
                  >
                    <ArchiveRestore className="w-5 h-5" />
                  </button>
                )}
                {isSuperadmin && (
                  <button
                    onClick={(e) => doDelete(app, e)}
                    disabled={!!processingId}
                    className="p-2 rounded-xl bg-red-400/10 text-red-400 hover:bg-red-400/20 transition-colors disabled:opacity-50"
                    title={t('registrations.delete')}
                  >
                    <Trash2 className="w-5 h-5" />
                  </button>
                )}
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-xs text-white/40">
            {t('logs.showing').replace('{from}', String(firstShown)).replace('{to}', String(lastShown)).replace('{total}', String(total))}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage(Math.max(1, currentPage - 1))}
              disabled={currentPage <= 1}
              aria-label={t('logs.prev')}
              title={t('logs.prev')}
              className="p-2 rounded-lg border border-white/10 text-white/70 hover:bg-white/5 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs text-white/60 min-w-[5.5rem] text-center">
              {t('logs.page_of').replace('{page}', String(currentPage)).replace('{pages}', String(totalPages))}
            </span>
            <button
              onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
              disabled={currentPage >= totalPages}
              aria-label={t('logs.next')}
              title={t('logs.next')}
              className="p-2 rounded-lg border border-white/10 text-white/70 hover:bg-white/5 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {selectedApp && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={closeModal}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="glass-panel p-8 rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-6">
              <div>
                <h2 className="font-display text-2xl font-medium mb-1">
                  {selectedApp.firstName} {selectedApp.lastName}
                </h2>
                <span className={`text-xs font-semibold uppercase tracking-wider px-3 py-1.5 rounded-full border ${getStatusColor(selectedApp.status)}`}>
                  {selectedApp.status}
                </span>
              </div>
              <button
                onClick={closeModal}
                className="text-white/50 hover:text-white transition-colors"
              >
                <XCircle className="w-6 h-6" />
              </button>
            </div>

            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                    {t('students.email')}
                  </label>
                  <p className="text-white">{selectedApp.email}</p>
                </div>
                <div>
                  <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                    {t('registrations.role')}
                  </label>
                  <p className="text-white capitalize">{selectedApp.role}</p>
                </div>
              </div>

              {selectedApp.phone && (
                <div>
                  <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                    {t('students.phone')}
                  </label>
                  <p className="text-white">{selectedApp.phone}</p>
                </div>
              )}

              {selectedApp.secondaryPhone && (
                <div>
                  <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                    {t('registrations.secondary_phone')}
                  </label>
                  <p className="text-white">{selectedApp.secondaryPhone}</p>
                </div>
              )}

              {selectedApp.location && (
                <div>
                  <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                    {t('registrations.location')}
                  </label>
                  <p className="text-white">{selectedApp.location}</p>
                </div>
              )}

              {selectedApp.parentFirstName && (
                <div>
                  <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                    {t('registrations.parent_name')}
                  </label>
                  <p className="text-white">{selectedApp.parentFirstName}</p>
                </div>
              )}

              {selectedApp.program && (
                <div>
                  <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                    {t('registrations.program')}
                  </label>
                  <p className="text-white">{selectedApp.program}</p>
                </div>
              )}

              {selectedApp.idDocumentUrl && (
                <div>
                  <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                    {t('registrations.id_document')}
                  </label>
                  <button
                    type="button"
                    onClick={() => { api.auth.openIdDocument(selectedApp.idDocumentUrl!).catch(err => alert(err.message)); }}
                    className="text-[#fc0ce4] hover:underline flex items-center gap-2"
                  >
                    <FileText className="w-4 h-4" />
                    {t('registrations.view_document')}
                  </button>
                </div>
              )}

              {selectedApp.role === 'student' && (
                <>
                  {effectiveAge(selectedApp.age, selectedApp.dateOfBirth) != null && (
                    <div>
                      <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                        {t('age.label')}
                      </label>
                      <p className="text-white">{effectiveAge(selectedApp.age, selectedApp.dateOfBirth)}</p>
                    </div>
                  )}
                  {selectedApp.dateOfBirth && (
                    <div>
                      <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                        {t('registrations.date_of_birth')}
                      </label>
                      <p className="text-white">{selectedApp.dateOfBirth}</p>
                    </div>
                  )}
                  {selectedApp.address && (
                    <div>
                      <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                        {t('registrations.address')}
                      </label>
                      <p className="text-white">{selectedApp.address}, {selectedApp.city}, {selectedApp.country}</p>
                    </div>
                  )}
                  {selectedApp.emergencyContactName && (
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                          {t('registrations.emergency_contact')}
                        </label>
                        <p className="text-white">{selectedApp.emergencyContactName}</p>
                      </div>
                      <div>
                        <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                          {t('registrations.emergency_phone')}
                        </label>
                        <p className="text-white">{selectedApp.emergencyContactPhone}</p>
                      </div>
                    </div>
                  )}
                </>
              )}

              {selectedApp.role === 'teacher' && (
                <>
                  {selectedApp.specialization && (
                    <div>
                      <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                        {t('registrations.specialization')}
                      </label>
                      <p className="text-white">{selectedApp.specialization}</p>
                    </div>
                  )}
                  {selectedApp.qualifications && (
                    <div>
                      <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                        {t('registrations.qualifications')}
                      </label>
                      <p className="text-white">{selectedApp.qualifications}</p>
                    </div>
                  )}
                  {selectedApp.experienceYears !== undefined && (
                    <div>
                      <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                        {t('registrations.experience')}
                      </label>
                      <p className="text-white">{selectedApp.experienceYears} {t('registrations.years')}</p>
                    </div>
                  )}
                </>
              )}

              {selectedApp.notes && (
                <div>
                  <label className="text-xs font-medium text-white/40 uppercase tracking-wider mb-2 block">
                    {t('registrations.admin_notes')}
                  </label>
                  <p className="text-white">{selectedApp.notes}</p>
                </div>
              )}

              {selectedApp.status === 'pending' && !confirmAction && !selectedApp.isArchived && ((!permOverridden || canUpdate) || (!permOverridden || canDelete)) && (
                <div className="flex gap-3 pt-4 border-t border-white/10">
                  {(!permOverridden || canUpdate) && (
                    <button
                      onClick={async () => {
                        setConfirmAction('approve');
                        setSelectedClassId('');
                        if (selectedApp.role === 'student' && selectedApp.program) {
                          setLoadingClasses(true);
                          try {
                            const classes = await api.classes.getByProgram(selectedApp.program);
                            setApproveClasses(classes);
                          } catch {
                            setApproveClasses([]);
                          } finally {
                            setLoadingClasses(false);
                          }
                        } else {
                          setApproveClasses([]);
                        }
                      }}
                      disabled={!!processingId}
                      className="flex-1 py-3 px-6 rounded-xl bg-emerald-500 text-white hover:bg-emerald-600 transition-colors font-medium flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <CheckCircle className="w-5 h-5" />
                      {t('registrations.approve')}
                    </button>
                  )}
                  {(!permOverridden || canUpdate) && (
                    <button
                      onClick={() => { setRejectNotes(''); setConfirmAction('reject'); }}
                      disabled={!!processingId}
                      className="flex-1 py-3 px-6 rounded-xl bg-red-400/10 text-red-400 hover:bg-red-400/20 transition-colors font-medium flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <XCircle className="w-5 h-5" />
                      {t('registrations.reject')}
                    </button>
                  )}
                  {(!permOverridden || canDelete) && (
                    <button
                      onClick={() => doArchive(selectedApp)}
                      disabled={!!processingId}
                      className="py-3 px-4 rounded-xl bg-white/5 text-white/50 hover:text-white hover:bg-white/10 transition-colors font-medium flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      title="Archive"
                    >
                      <Archive className="w-5 h-5" />
                    </button>
                  )}
                </div>
              )}

              {!selectedApp.isArchived && selectedApp.status !== 'pending' && !confirmAction && (!permOverridden || canDelete) && (
                <div className="flex gap-3 pt-4 border-t border-white/10">
                  <button
                    onClick={() => doArchive(selectedApp)}
                    disabled={!!processingId}
                    className="py-3 px-6 rounded-xl bg-white/5 text-white/50 hover:text-white hover:bg-white/10 transition-colors font-medium flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Archive className="w-4 h-4" />
                    {t('registrations.archive')}
                  </button>
                </div>
              )}

              {selectedApp.isArchived && !confirmAction && (
                <div className="flex gap-3 pt-4 border-t border-white/10">
                  <div className="flex-1 px-4 py-3 rounded-xl bg-amber-500/5 border border-amber-500/20 text-sm text-amber-400/80">
                    {selectedApp.role === 'teacher' && selectedApp.status === 'approved' ? t('registrations.account_archived') : t('registrations.this_app_archived')}
                  </div>
                  <button
                    onClick={() => doUnarchive(selectedApp)}
                    disabled={!!processingId}
                    className="py-3 px-6 rounded-xl bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 transition-colors font-medium flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {processingId === selectedApp.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArchiveRestore className="w-4 h-4" />}
                    {t('registrations.unarchive')}
                  </button>
                </div>
              )}

              {selectedApp.status === 'pending' && confirmAction === 'approve' && (
                <div className="pt-4 border-t border-white/10 space-y-4">
                  <p className="text-sm text-white/70">{t('registrations.confirm_approve_msg')}</p>

                  {selectedApp.role === 'student' && (
                    <div className="space-y-4">
                      {/* Previously enrolled classes (archived) */}
                      {loadingClasses ? (
                        <div className="flex items-center gap-2 text-white/40 text-sm py-2">
                          <Loader2 className="w-4 h-4 animate-spin" /> {t('registrations.loading_classes')}
                        </div>
                      ) : archivedClasses.length > 0 && (
                        <div className="space-y-2">
                          <label className="text-xs font-medium text-white/40 uppercase tracking-wider block">
                            Restore previous classes
                          </label>
                          <div className="space-y-1.5">
                            {archivedClasses.map(cls => (
                              <label key={cls.classId} className="flex items-center gap-3 px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 cursor-pointer transition-colors">
                                <input
                                  type="checkbox"
                                  checked={selectedRestoreClassIds.has(cls.classId)}
                                  onChange={e => {
                                    setSelectedRestoreClassIds(prev => {
                                      const next = new Set(prev);
                                      if (e.target.checked) next.add(cls.classId);
                                      else next.delete(cls.classId);
                                      return next;
                                    });
                                  }}
                                  className="w-4 h-4 rounded accent-emerald-500"
                                />
                                <span className="text-sm text-white/80">{cls.classTitle}</span>
                                {cls.programId && <span className="text-xs text-white/40 ml-auto">{cls.programId}</span>}
                              </label>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Assign to a new class */}
                      <div className="space-y-2">
                        <label className="text-xs font-medium text-white/40 uppercase tracking-wider block">
                          {t('registrations.assign_class')} {selectedApp.program && <span className="normal-case text-white/60">({selectedApp.program})</span>}
                        </label>
                        {loadingClasses ? null : approveClasses.length === 0 ? (
                          <p className="text-xs text-amber-400/80">{t('registrations.no_classes')}</p>
                        ) : (
                          <select
                            value={selectedClassId}
                            onChange={e => setSelectedClassId(e.target.value)}
                            className="glass-select w-full px-4 py-3 rounded-xl text-sm"
                          >
                            <option value="">{t('registrations.select_class')}</option>
                            {approveClasses.map(c => (
                              <option key={c.id} value={c.id}>
                                {c.title}{c.teacher ? ` — ${c.teacher.firstName} ${c.teacher.lastName}` : ''}{c.enrollmentCount != null ? ` (${c.enrollmentCount} students)` : ''}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                  )}

                  <NoteField value={note} onChange={setNote} />

                  <div className="flex gap-3">
                    <button
                      onClick={doApprove}
                      disabled={processingId === selectedApp.id}
                      className="flex-1 py-3 px-6 rounded-xl bg-emerald-500 text-white hover:bg-emerald-600 transition-colors font-medium flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {processingId === selectedApp.id ? (
                        <>
                          <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin shrink-0" />
                          {t('registrations.processing')}
                        </>
                      ) : (
                        <>
                          <CheckCircle className="w-5 h-5" />
                          {t('registrations.confirm_approve')}
                        </>
                      )}
                    </button>
                    <button
                      onClick={() => setConfirmAction(null)}
                      disabled={processingId === selectedApp.id}
                      className="px-6 py-3 rounded-xl border border-white/10 text-white/60 hover:text-white hover:bg-white/5 transition-colors font-medium disabled:opacity-50"
                    >
                      {t('registrations.cancel')}
                    </button>
                  </div>
                </div>
              )}

              {selectedApp.status === 'pending' && confirmAction === 'reject' && (
                <div className="pt-4 border-t border-white/10 space-y-4">
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-white/40 uppercase tracking-wider block">
                      {t('registrations.reject_reason')}
                    </label>
                    <textarea
                      value={rejectNotes}
                      onChange={(e) => setRejectNotes(e.target.value)}
                      placeholder={t('registrations.reject_reason_placeholder')}
                      className="glass-input w-full px-4 py-3 rounded-xl text-sm text-white placeholder:text-white/20 h-24 resize-none"
                    />
                  </div>
                  <NoteField value={note} onChange={setNote} />
                  <div className="flex gap-3">
                    <button
                      onClick={doReject}
                      disabled={processingId === selectedApp.id}
                      className="flex-1 py-3 px-6 rounded-xl bg-red-500 text-white hover:bg-red-600 transition-colors font-medium flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {processingId === selectedApp.id ? (
                        <>
                          <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin shrink-0" />
                          {t('registrations.processing')}
                        </>
                      ) : (
                        <>
                          <XCircle className="w-5 h-5" />
                          {t('registrations.confirm_reject')}
                        </>
                      )}
                    </button>
                    <button
                      onClick={() => setConfirmAction(null)}
                      disabled={processingId === selectedApp.id}
                      className="px-6 py-3 rounded-xl border border-white/10 text-white/60 hover:text-white hover:bg-white/5 transition-colors font-medium disabled:opacity-50"
                    >
                      {t('registrations.cancel')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
      {confirmEl}
    </div>
  );
}
