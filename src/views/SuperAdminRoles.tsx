import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Edit2, Loader2, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { api } from '../services/api';
import { SystemRole, UserWithRole } from '../types';
import { NoteField, EMPTY_NOTE, saveNote, useConfirm, useRecordNotes, RecordNotesButton, type NoteValue } from '../components/NoteField';

interface RoleFormData {
  name: string;
  description: string;
}

/**
 * Custom roles (Settings > Roles, superadmin only).
 *
 * Per page a role picks Off (page hidden), View only (no changes) or Full (the
 * account's normal access). Full pages can also switch on extras: superadmin-only
 * features given to admin accounts. Stored in role_permissions as
 *   page module → ['deactivate'] (Off) or ['read'] (View only); Full = no row,
 *   module 'extras' → the switched-on extra keys.
 * Extra keys match ROLE_EXTRAS in src/server/module-permissions.ts, which also
 * enforces all of this on the server.
 */
type Level = 'off' | 'view' | 'full';
type Extra = { key: string; label: string };
type PageDef = { module: string; label: string; hint?: string; extras?: Extra[] };

const PAGES: PageDef[] = [
  { module: 'users', label: 'Students', hint: 'For teachers: My Students', extras: [
    { key: 'student_prices', label: "Change a student's monthly price" },
  ] },
  { module: 'teachers', label: 'Teachers', extras: [
    { key: 'manage_teachers', label: 'Edit teachers, assign their classes and remove them' },
  ] },
  { module: 'programs', label: 'Degrees' },
  { module: 'classes', label: 'Classes', hint: 'For teachers: My Classes', extras: [
    { key: 'manage_classes', label: 'Add, edit and delete degrees and classes' },
  ] },
  { module: 'calendar', label: 'Calendar' },
  { module: 'attendance', label: 'Attendance' },
  { module: 'grades', label: 'Grades', hint: 'For teachers: Grading' },
  { module: 'finance', label: 'Finance', extras: [
    { key: 'finance_totals', label: 'Totals cards at the top' },
    { key: 'invoice_settings', label: 'Invoice Settings (per-student price, discount, due day)' },
  ] },
  { module: 'announcements', label: 'Announcements' },
  { module: 'settings', label: 'Settings', extras: [
    { key: 'settings_platform', label: 'Platform tab' },
    { key: 'settings_messages', label: 'Messages tab' },
    { key: 'settings_emails', label: 'Emails tab' },
    { key: 'settings_invoices', label: 'Invoices tab' },
    { key: 'settings_locations', label: 'Locations tab' },
    { key: 'settings_data', label: 'Data & Privacy tab' },
    { key: 'settings_logs', label: 'Logs tab' },
  ] },
];

const USERS_PAGE_EXTRA: Extra = { key: 'users_page', label: 'Users page (registrations and staff accounts)' };

const LEVELS: { value: Level; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'view', label: 'View only' },
  { value: 'full', label: 'Full' },
];

const ALL_EXTRAS: Extra[] = [...PAGES.flatMap(p => p.extras || []), USERS_PAGE_EXTRA];

// Switches that can't work while another page is limited. The form shows the
// contradiction on both pages and can't be saved until it is resolved.
const CONFLICTS: { extra: string; module: string; levels: Level[]; why: string; fix: string }[] = [
  { extra: 'manage_classes', module: 'users', levels: ['off', 'view'], why: 'it also adds and removes students in classes', fix: 'Set Students to Full' },
  { extra: 'manage_classes', module: 'programs', levels: ['off', 'view'], why: 'it also changes degrees', fix: 'Set Degrees to Full' },
  { extra: 'student_prices', module: 'finance', levels: ['off'], why: "the student's current price is hidden with Finance", fix: 'Set Finance to View only or Full' },
  { extra: 'settings_invoices', module: 'finance', levels: ['off'], why: 'the prices and due day in that tab are hidden with Finance', fix: 'Set Finance to View only or Full' },
];

function levelOf(role: SystemRole, module: string): Level {
  const actions = role.permissions?.find(p => p.module === module)?.actions || [];
  if (actions.includes('deactivate')) return 'off';
  if (actions.length > 0 && !['create', 'update', 'delete'].every(a => actions.includes(a))) return 'view';
  return 'full';
}

function extrasOf(role: SystemRole): string[] {
  return role.permissions?.find(p => p.module === 'extras')?.actions || [];
}

const fullName = (u: UserWithRole) => `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.email;

export const SuperAdminRoles: React.FC = () => {
  const notesFor = useRecordNotes(['role']);
  const [roles, setRoles] = useState<SystemRole[]>([]);
  const [staff, setStaff] = useState<UserWithRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingRole, setEditingRole] = useState<SystemRole | null>(null);
  const [formData, setFormData] = useState<RoleFormData>({ name: '', description: '' });
  const [levels, setLevels] = useState<Record<string, Level>>({});
  const [extras, setExtras] = useState<Set<string>>(new Set());
  const [assigningFor, setAssigningFor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  // Optional admin note for the role form; fresh each time it opens.
  const [note, setNote] = useState<NoteValue>(EMPTY_NOTE);
  const [confirmEl, ask] = useConfirm();
  useEffect(() => { setNote(EMPTY_NOTE); }, [showModal]);

  useEffect(() => {
    loadAll();
  }, []);

  const loadAll = async () => {
    try {
      setLoading(true);
      const [allRoles, admins, teachers] = await Promise.all([
        api.roles.getAll(),
        api.users.getAll({ role: 'admin', isArchived: false }),
        api.users.getAll({ role: 'teacher', isArchived: false }),
      ]);
      // The old built-in roles aren't used by any account; only custom roles are shown.
      setRoles(allRoles.filter((r: SystemRole) => !r.isSystemRole));
      setStaff([...admins, ...teachers].sort((a, b) => fullName(a).localeCompare(fullName(b))));
    } catch (err: any) {
      setError(err.message || 'Failed to load roles');
    } finally {
      setLoading(false);
    }
  };

  const notifyPermissionChange = () => {
    try { const bc = new BroadcastChannel('sis_permissions_update'); bc.postMessage({ type: 'role_updated' }); bc.close(); } catch {}
  };

  const handleOpenModal = (role?: SystemRole) => {
    if (role) {
      setEditingRole(role);
      setFormData({ name: role.name, description: role.description || '' });
      setLevels(Object.fromEntries(PAGES.map(p => [p.module, levelOf(role, p.module)])));
      setExtras(new Set(extrasOf(role)));
    } else {
      setEditingRole(null);
      setFormData({ name: '', description: '' });
      setLevels(Object.fromEntries(PAGES.map(p => [p.module, 'full' as Level])));
      setExtras(new Set());
    }
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingRole(null);
    setFormData({ name: '', description: '' });
    setLevels({});
    setExtras(new Set());
  };

  // An extra only counts while its page is on Full.
  const setLevel = (page: PageDef, level: Level) => {
    setLevels(prev => ({ ...prev, [page.module]: level }));
    if (level !== 'full' && page.extras) {
      setExtras(prev => {
        const next = new Set(prev);
        page.extras!.forEach(e => next.delete(e.key));
        return next;
      });
    }
  };

  const toggleExtra = (key: string) => {
    setExtras(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const conflicts = CONFLICTS.filter(c => extras.has(c.extra) && c.levels.includes(levels[c.module]));
  const conflictText = (c: typeof CONFLICTS[number]) =>
    `"${ALL_EXTRAS.find(e => e.key === c.extra)?.label}" can't work while ${PAGES.find(p => p.module === c.module)?.label} is ${LEVELS.find(l => l.value === levels[c.module])?.label}: ${c.why}. ${c.fix}, or turn the switch off.`;

  const handleSaveRole = async () => {
    try {
      setError('');
      setSaving(true);
      if (!formData.name.trim()) {
        setError('Role name is required');
        return;
      }

      const savedRole = editingRole
        ? await api.roles.update(editingRole.id, formData.name.trim(), formData.description.trim())
        : await api.roles.create(formData.name.trim(), formData.description.trim());

      const roleId = editingRole?.id || savedRole?.id;
      if (!roleId) throw new Error('Role could not be saved');

      const keptExtras = ALL_EXTRAS
        .filter(e => extras.has(e.key))
        .filter(e => e.key === USERS_PAGE_EXTRA.key || PAGES.some(p => levels[p.module] === 'full' && p.extras?.some(x => x.key === e.key)))
        .map(e => e.key);

      await api.roles.updatePermissions(roleId, [
        ...PAGES.map(p => ({
          module: p.module,
          actions: levels[p.module] === 'off' ? ['deactivate'] : levels[p.module] === 'view' ? ['read'] : [],
        })),
        { module: 'extras', actions: keptExtras },
      ]);

      notifyPermissionChange();

      await saveNote('system', `Role ${editingRole ? 'updated' : 'created'} – ${formData.name.trim()}`, note, { type: 'role', id: roleId });
      setSuccess(`Role ${editingRole ? 'updated' : 'created'} successfully`);
      handleCloseModal();
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to save role');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRole = async (roleId: string) => {
    const roleName = roles.find(r => r.id === roleId)?.name || '';
    const holders = staff.filter(u => u.roleId === roleId).length;
    const deleteNote = await ask({
      title: 'Delete role?',
      message: holders > 0
        ? `Are you sure you want to delete this role? ${holders} account${holders !== 1 ? 's' : ''} will go back to their normal access.`
        : 'Are you sure you want to delete this role?',
      confirmLabel: 'Delete',
    });
    if (!deleteNote) return;

    try {
      setError('');
      await api.roles.delete(roleId);
      await saveNote('system', `Role deleted – ${roleName}`, deleteNote);
      notifyPermissionChange();
      setSuccess('Role deleted successfully');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to delete role');
    }
  };

  // Give an account this role (or, with null, take it away: normal access again).
  const setAccountRole = async (account: UserWithRole, roleId: string | null) => {
    setAssigningFor(account.id);
    try {
      setError('');
      await api.users.setSystemRole(account.id, roleId);
      const roleName = roleId ? roles.find(r => r.id === roleId)?.name || '' : 'Default access';
      await saveNote('people', `Role set – ${fullName(account)}: ${roleName}`, null);
      setStaff(prev => prev.map(u => (u.id === account.id ? { ...u, roleId: roleId || undefined } : u)));
      notifyPermissionChange();
    } catch (err: any) {
      setError(err.message || 'Failed to change the role');
    } finally {
      setAssigningFor(null);
    }
  };

  if (loading) {
    return (
      <div className="glass-card rounded-3xl p-12 flex items-center justify-center text-white/40">
        <span className="w-5 h-5 border-2 border-white/10 border-t-[#fc0ce4] rounded-full animate-spin mr-3" />
        Loading roles...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="glass-card rounded-3xl p-6 lg:p-8">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-medium mb-2">
              <ShieldCheck className="w-5 h-5 inline-block mr-2 text-[#fc0ce4]" />
              Roles
            </h2>
            <p className="text-white/40 text-sm">
              A role changes what an admin or teacher can do: turn pages off or make them view only, and give admins
              extra superadmin features. Accounts without a role keep their normal access.
            </p>
          </div>
          <button
            onClick={() => handleOpenModal()}
            className="bg-gradient-to-r from-[#fc0ce4] to-[#949ce4] text-white px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 hover:opacity-90 transition-all shadow-[0_0_20px_rgba(252,12,228,0.2)] self-start shrink-0"
          >
            <Plus size={18} /> Create Role
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-3 px-4 py-3.5 rounded-2xl bg-red-500/10 border border-red-500/25 text-red-300 text-sm">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="text-red-300/70 hover:text-red-200">
            <X size={18} />
          </button>
        </div>
      )}

      {success && (
        <div className="flex items-start gap-3 px-4 py-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-sm">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span className="flex-1">{success}</span>
          <button onClick={() => setSuccess('')} className="text-emerald-300/70 hover:text-emerald-200">
            <X size={18} />
          </button>
        </div>
      )}

      {roles.length === 0 && (
        <div className="glass-card rounded-2xl p-8 text-center text-sm text-white/40">
          No roles yet. Create one, then add the accounts that should have it.
        </div>
      )}

      <div className="grid gap-4">
        {roles.map(role => {
          const changedPages = PAGES.map(p => ({ page: p, level: levelOf(role, p.module) })).filter(x => x.level !== 'full');
          const roleExtras = ALL_EXTRAS.filter(e => extrasOf(role).includes(e.key));
          const holders = staff.filter(u => u.roleId === role.id);
          const others = staff.filter(u => u.roleId !== role.id);
          return (
            <div key={role.id} className="glass-card rounded-2xl p-5">
              <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <div className="w-9 h-9 rounded-xl bg-[#fc0ce4]/10 border border-[#fc0ce4]/20 flex items-center justify-center">
                      <ShieldCheck className="w-4 h-4 text-[#fc0ce4]" />
                    </div>
                    <h3 className="font-display text-lg font-medium">{role.name}</h3>
                  </div>
                  <p className="text-white/45 text-sm mb-4">{role.description || 'No description provided.'}</p>

                  {changedPages.length === 0 && roleExtras.length === 0 ? (
                    <div className="text-sm text-white/30 mb-4">Normal access on every page.</div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5 mb-4">
                      {changedPages.map(({ page, level }) => (
                        <span
                          key={page.module}
                          className={`text-[11px] px-2 py-0.5 rounded-lg border ${
                            level === 'off'
                              ? 'bg-red-500/10 text-red-400 border-red-500/20'
                              : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                          }`}
                        >
                          {page.label}: {level === 'off' ? 'Off' : 'View only'}
                        </span>
                      ))}
                      {roleExtras.map(e => (
                        <span key={e.key} className="text-[11px] px-2 py-0.5 rounded-lg bg-[#fc0ce4]/10 text-[#fc0ce4] border border-[#fc0ce4]/20">
                          + {e.label}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Accounts with this role */}
                  <div className="rounded-xl bg-white/[0.03] border border-white/5 p-3">
                    <div className="text-xs font-semibold text-white/60 uppercase tracking-widest mb-2">Accounts</div>
                    {holders.length === 0 ? (
                      <div className="text-sm text-white/30 mb-2">No accounts have this role yet.</div>
                    ) : (
                      <div className="flex flex-wrap gap-2 mb-2">
                        {holders.map(u => (
                          <span key={u.id} className="inline-flex items-center gap-1.5 text-xs pl-2.5 pr-1 py-1 rounded-lg bg-white/5 border border-white/10 text-white/80">
                            {fullName(u)}
                            <span className="text-white/35 capitalize">· {u.role}</span>
                            <button
                              onClick={() => void setAccountRole(u, null)}
                              disabled={assigningFor === u.id}
                              className="p-0.5 rounded-md text-white/40 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50"
                              title="Remove from this role"
                            >
                              {assigningFor === u.id ? <Loader2 size={12} className="animate-spin" /> : <X size={12} />}
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    {others.length > 0 && (
                      <select
                        value=""
                        disabled={!!assigningFor}
                        onChange={e => {
                          const account = others.find(u => u.id === e.target.value);
                          if (account) void setAccountRole(account, role.id);
                        }}
                        className="glass-select px-3 py-1.5 rounded-xl text-sm text-white disabled:opacity-50"
                      >
                        <option value="">+ Add account</option>
                        {others.map(u => (
                          <option key={u.id} value={u.id}>
                            {fullName(u)} ({u.role}){u.roleId ? ` – now: ${roles.find(r => r.id === u.roleId)?.name || 'other role'}` : ''}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="flex gap-2">
                  <RecordNotesButton
                    notes={notesFor('role', role.id)}
                    className="p-2 rounded-xl border border-[#949ce4]/25 text-[#949ce4] hover:bg-[#949ce4]/10 transition-colors flex items-center gap-1.5 text-xs font-medium"
                  />
                  <button
                    onClick={() => handleOpenModal(role)}
                    className="p-2 rounded-xl border border-white/10 text-white/45 hover:text-white hover:bg-white/5 transition-colors"
                    title="Edit role"
                  >
                    <Edit2 size={18} />
                  </button>
                  <button
                    onClick={() => handleDeleteRole(role.id)}
                    className="p-2 rounded-xl border border-red-500/20 text-red-300/70 hover:text-red-200 hover:bg-red-500/10 transition-colors"
                    title="Delete role"
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {showModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="glass-card rounded-3xl max-w-3xl w-full max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="p-6 border-b border-white/10 flex justify-between items-center">
              <h2 className="font-display text-2xl font-medium">{editingRole ? 'Edit Role' : 'Create Role'}</h2>
              <button onClick={handleCloseModal} className="p-2 text-white/40 hover:text-white hover:bg-white/5 rounded-xl transition-colors">
                <X size={22} />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div>
                <label className="block text-xs font-semibold text-white/40 uppercase tracking-widest mb-2">Role Name</label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  className="glass-input w-full px-4 py-3 rounded-xl text-sm text-white"
                  placeholder="Finance Admin"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-white/40 uppercase tracking-widest mb-2">Description</label>
                <textarea
                  value={formData.description}
                  onChange={e => setFormData({ ...formData, description: e.target.value })}
                  className="glass-input w-full px-4 py-3 rounded-xl text-sm text-white resize-none"
                  placeholder="Describe this role"
                  rows={2}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-white/40 uppercase tracking-widest mb-1">Pages</label>
                <p className="text-xs text-white/35 mb-3">
                  Off hides the page, View only allows looking but no changes, Full keeps the account's normal access.
                  Switches under a page give admins extra superadmin features (they don't apply to teachers).
                </p>
                <div className="space-y-2">
                  {PAGES.map(page => {
                    const level = levels[page.module] || 'full';
                    const pageConflicts = conflicts.filter(c => c.module === page.module || page.extras?.some(e => e.key === c.extra));
                    return (
                      <div
                        key={page.module}
                        className={`rounded-2xl border p-4 transition-colors ${pageConflicts.length > 0 ? 'bg-red-500/[0.03] border-red-500/35' : level === 'off' ? 'bg-red-500/[0.03] border-red-500/15' : 'bg-white/[0.03] border-white/5'}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h4 className="font-medium text-sm">{page.label}</h4>
                            {page.hint && <p className="text-[11px] text-white/35">{page.hint}</p>}
                          </div>
                          <div className="flex gap-1">
                            {LEVELS.map(l => (
                              <button
                                key={l.value}
                                type="button"
                                onClick={() => setLevel(page, l.value)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                                  level === l.value
                                    ? l.value === 'off'
                                      ? 'bg-red-500/15 border-red-500/35 text-red-400'
                                      : 'bg-[#fc0ce4]/15 border-[#fc0ce4]/35 text-[#fc0ce4]'
                                    : 'bg-white/5 border-white/10 text-white/45 hover:text-white hover:border-white/20'
                                }`}
                              >
                                {l.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        {page.extras && level === 'full' && (
                          <div className="mt-3 pt-3 border-t border-white/5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {page.extras.map(extra => (
                              <ExtraSwitch key={extra.key} extra={extra} on={extras.has(extra.key)} onToggle={() => toggleExtra(extra.key)} />
                            ))}
                          </div>
                        )}
                        {pageConflicts.map(c => (
                          <div key={c.extra + c.module} className="mt-3 flex items-start gap-2 px-3 py-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-xs">
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span><strong>Conflict:</strong> {conflictText(c)}</span>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                  <div className="rounded-2xl border p-4 bg-white/[0.03] border-white/5">
                    <ExtraSwitch extra={USERS_PAGE_EXTRA} on={extras.has(USERS_PAGE_EXTRA.key)} onToggle={() => toggleExtra(USERS_PAGE_EXTRA.key)} />
                    <p className="text-[11px] text-white/35 mt-2">Giving roles, impersonating, deleting accounts on this page and archiving admins always stay with the superadmin.</p>
                  </div>
                </div>
              </div>
              <NoteField value={note} onChange={setNote} />
            </div>

            <div className="p-6 border-t border-white/10 flex flex-wrap items-center gap-3 justify-end">
              {conflicts.length > 0 && (
                <p className="flex-1 min-w-[12rem] text-xs text-red-300">This role contradicts itself. Fix the conflicts marked in red above to save it.</p>
              )}
              <button
                onClick={handleCloseModal}
                className="px-4 py-2.5 rounded-xl border border-white/10 text-white/60 hover:text-white hover:bg-white/5 text-sm font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveRole}
                disabled={saving || conflicts.length > 0}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#fc0ce4] to-[#949ce4] text-white text-sm font-semibold hover:opacity-90 transition-all disabled:opacity-50"
              >
                {saving ? 'Saving...' : editingRole ? 'Update Role' : 'Create Role'}
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmEl}
    </div>
  );
};

function ExtraSwitch({ extra, on, onToggle }: { extra: Extra; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      className="flex items-center gap-3 text-left text-sm text-white/70 hover:text-white transition-colors"
    >
      <span className={`relative w-11 h-6 rounded-full border shrink-0 transition-colors ${on ? 'bg-[#fc0ce4]/30 border-[#fc0ce4]/40' : 'bg-white/5 border-white/10'}`}>
        <span className={`absolute top-0.5 left-0.5 w-[18px] h-[18px] rounded-full transition-transform ${on ? 'translate-x-5 bg-[#fc0ce4]' : 'bg-white/40'}`} />
      </span>
      {extra.label}
    </button>
  );
}

export default SuperAdminRoles;
