import type { AuthUser } from './auth';
import type { DbQueryRequest } from '../types/db-query';
import { embeddedTablesOf } from './query-executor';

/**
 * Custom role limits (Superadmin > Roles), enforced on the server.
 *
 * A role lists, per module, the actions its people may take (create, update,
 * delete) or `deactivate` to turn the module off. A module the role doesn't
 * mention keeps the account's normal access, as in the app (useModulePermissions).
 * Superadmins and accounts without a role have no limits.
 *
 * A change is allowed when any screen that legitimately makes it is allowed for
 * the person, so nothing is blocked that the app itself lets them do.
 */

export type ModuleAction = 'create' | 'update' | 'delete';
type Need = readonly (readonly [module: string, action: ModuleAction])[];

// ── Extras: superadmin-only features a role can switch on for admin accounts ──
// Stored as role_permissions module 'extras' with the switched-on keys as actions.
// They only count for admins; teachers keep their narrow access.
export const ROLE_EXTRAS = [
  'finance_totals',     // Finance: totals cards
  'invoice_settings',   // Finance: Invoice Settings (per-student overrides)
  'student_prices',     // Students: change a student's monthly price
  'manage_teachers',    // Teachers: edit, assign classes, delete
  'manage_classes',     // Degrees and Classes: add, edit, delete
  'users_page',         // Users page (registrations, staff accounts)
  'settings_platform',
  'settings_messages',
  'settings_emails',
  'settings_invoices',
  'settings_locations',
  'settings_data',
  'settings_logs',
] as const;
export type RoleExtra = typeof ROLE_EXTRAS[number];

export function hasExtra(user: Pick<AuthUser, 'role' | 'permissions'>, extra: RoleExtra): boolean {
  return user.role === 'admin' && !!user.permissions?.extras?.includes(extra);
}

// Superadmin-only tables an admin may change when their role has one of these extras.
const EXTRA_WRITE_TABLES: Record<string, readonly RoleExtra[]> = {
  classes: ['manage_classes'],
  class_sessions: ['manage_classes'],
  programs: ['manage_classes'],
  student_invoice_overrides: ['invoice_settings', 'student_prices'],
  invoice_settings: ['settings_invoices'],
  locations: ['settings_locations'],
  message_templates: ['settings_messages'],
  email_templates: ['settings_emails'],
  app_settings: ['settings_platform', 'settings_emails'],
};

export function extraAllowsWrite(user: Pick<AuthUser, 'role' | 'permissions'>, table: string): boolean {
  return (EXTRA_WRITE_TABLES[table] || []).some((extra) => hasExtra(user, extra));
}

// The Users page approves, rejects and archives registrations and their accounts
// (deleting there is superadmin only). An
// admin with that extra may make exactly these changes even when their role limits
// Students or Teachers.
const USERS_PAGE_CALLS = new Set([
  'approve_registration_application',
  'registrations.syncLoginPassword',
  'finance.snapshotArchivedClass',
]);
// Approving a returning student reactivates their profile and carries their age over.
const USERS_PAGE_PROFILE_COLUMNS = ['is_archived', 'archived_at', 'age', 'date_of_birth'];

function usersPageAllowsCall(user: AuthUser, name: string): boolean {
  return hasExtra(user, 'users_page') && USERS_PAGE_CALLS.has(name);
}

function usersPageAllowsWrite(user: AuthUser, req: DbQueryRequest): boolean {
  if (!hasExtra(user, 'users_page')) return false;
  if (req.table === 'registration_applications') return req.action === 'update';
  // Approving enrolls a student; archiving takes them out of their classes.
  if (req.table === 'class_enrollments') return req.action === 'insert' || req.action === 'delete';
  if (req.table === 'profiles' && req.action === 'update') {
    const rows = !req.body ? [] : Array.isArray(req.body) ? req.body : [req.body];
    return rows.every((r) => Object.keys(r).every((k) => USERS_PAGE_PROFILE_COLUMNS.includes(k)));
  }
  return false;
}

export function moduleIsOff(user: Pick<AuthUser, 'permissions'>, module: string): boolean {
  return !!user.permissions?.[module]?.includes('deactivate');
}

export function moduleAllows(user: Pick<AuthUser, 'permissions'>, module: string, action: ModuleAction): boolean {
  const actions = user.permissions?.[module];
  if (!actions || actions.length === 0) return true;
  if (actions.includes('deactivate')) return false;
  return actions.includes(action);
}

function anyAllowed(user: Pick<AuthUser, 'permissions'>, need: Need): boolean {
  return need.some(([module, action]) => moduleAllows(user, module, action));
}

// ── Data each module owns: hidden from people whose role turns the module off ──
const TABLE_MODULE: Record<string, string> = {
  invoices: 'finance',
  invoice_settings: 'finance',
  student_invoice_overrides: 'finance',
  class_attendance: 'attendance',
  attendance: 'attendance',
  grade_tables: 'grades',
  grade_table_entries: 'grades',
  grades: 'grades',
  announcements: 'announcements',
  calendar_events: 'calendar',
  calendar_event_participants: 'calendar',
  class_reschedules: 'calendar',
};

// ── Changes, per table and action: the module actions whose screens make them ──
const USERS_CREATE = ['users', 'create'] as const;
const USERS_UPDATE = ['users', 'update'] as const;
// Finance > Import can create (or reactivate) the students a payment document names.
const FINANCE_CREATE = ['finance', 'create'] as const;

type DbAction = 'insert' | 'upsert' | 'update' | 'delete';
const TABLE_WRITES: Record<string, Partial<Record<DbAction, Need>>> = {
  profiles: {
    update: [USERS_CREATE, USERS_UPDATE, FINANCE_CREATE],
  },
  students: {
    update: [USERS_CREATE, USERS_UPDATE],
  },
  // The Users, Classes and Degrees screens that also make these changes are
  // superadmin-only, so for everyone with a role only the Students screens count
  // (plus the Users page for admins who have it: usersPageAllowsWrite).
  registration_applications: {
    insert: [USERS_CREATE],
    delete: [USERS_CREATE],
    update: [USERS_CREATE, USERS_UPDATE],
  },
  class_enrollments: {
    insert: [USERS_CREATE, USERS_UPDATE, FINANCE_CREATE],
    upsert: [USERS_CREATE, USERS_UPDATE, FINANCE_CREATE],
    delete: [USERS_UPDATE],
  },
  teacher_student_notes: {
    insert: [USERS_UPDATE],
    upsert: [USERS_UPDATE],
    update: [USERS_UPDATE],
    delete: [USERS_UPDATE],
  },
  invoices: {
    insert: [['finance', 'create']],
    upsert: [['finance', 'update']],
    update: [['finance', 'update']],
    delete: [['finance', 'delete']],
  },
  class_attendance: {
    insert: [['attendance', 'update']],
    upsert: [['attendance', 'update']],
    update: [['attendance', 'update']],
    delete: [['attendance', 'update']],
  },
  attendance: {
    insert: [['attendance', 'update']],
    upsert: [['attendance', 'update']],
    update: [['attendance', 'update']],
    delete: [['attendance', 'update']],
  },
  grade_tables: {
    insert: [['grades', 'create']],
    update: [['grades', 'update']],
    delete: [['grades', 'delete']],
  },
  grade_table_entries: {
    insert: [['grades', 'create']],
    upsert: [['grades', 'update']],
    update: [['grades', 'update']],
    delete: [['grades', 'delete']],
  },
  announcements: {
    insert: [['announcements', 'create']],
    update: [['announcements', 'update']],
    delete: [['announcements', 'delete']],
  },
  calendar_events: {
    insert: [['calendar', 'create']],
    update: [['calendar', 'update']],
    delete: [['calendar', 'delete']],
  },
  calendar_event_participants: {
    insert: [['calendar', 'create'], ['calendar', 'update']],
    delete: [['calendar', 'update'], ['calendar', 'delete']],
  },
  class_reschedules: {
    insert: [['calendar', 'update']],
    upsert: [['calendar', 'update']],
    update: [['calendar', 'update']],
    delete: [['calendar', 'update']],
  },
};

const DENIED = (module: string) => `Your role does not allow this (${module}).`;

/** Whether the person may run this structured /api/db request. Returns an error message, or null. */
export function checkDbRequest(user: AuthUser, req: DbQueryRequest): string | null {
  if (!user.permissions) return null;
  const table = req.table;
  const action = (req.action || 'select') as DbAction | 'select';

  if (action === 'select') {
    let tables: string[] = [table];
    try { tables = [table, ...embeddedTablesOf(req.select, table)]; } catch { /* authz already refused it */ }
    for (const t of tables) {
      const module = TABLE_MODULE[t];
      if (module && moduleIsOff(user, module)) return DENIED(module);
    }
    return null;
  }

  // Their own profile (Settings) is not part of any module.
  if (table === 'profiles' && action === 'update' && isOwnRow(req, user.id)) return null;
  // Their own RSVP to an event they were invited to.
  if (table === 'calendar_event_participants' && action === 'update') return null;

  let need = TABLE_WRITES[table]?.[action];
  if (!need) return null;
  if (usersPageAllowsWrite(user, req)) return null;
  // Removing an invoice marks it deleted (Finance > Remove).
  if (table === 'invoices' && action === 'update' && bodyHas(req, 'deleted_at')) need = [['finance', 'delete']];
  return anyAllowed(user, need) ? null : DENIED(need[0][0]);
}

function isOwnRow(req: DbQueryRequest, userId: string): boolean {
  return !!req.filters?.some((f) => f.column === 'id' && f.op === 'eq' && f.value === userId);
}

function bodyHas(req: DbQueryRequest, key: string): boolean {
  const rows = !req.body ? [] : Array.isArray(req.body) ? req.body : [req.body];
  return rows.some((r) => !!r && typeof r === 'object' && key in r);
}

// ── Named queries (src/server/named-queries.ts) that change data ──
const NAMED_WRITES: Record<string, (params: unknown[]) => Need> = {
  // Finance > Import creates students only; staff accounts come from Students / New User.
  'users.create': (p) => (p[3] === 'student' ? [USERS_CREATE, FINANCE_CREATE] : [USERS_CREATE]),
  'registrations.setLoginPassword': () => [USERS_CREATE],
  'registrations.syncLoginPassword': () => [USERS_CREATE],
  'registrations.deleteApplication': () => [['users', 'delete']],
  'finance.insertManualInvoice': () => [['finance', 'create']],
  // Archiving a student (student profile, or Finance > Invoice Settings).
  'finance.snapshotArchivedClass': () => [USERS_UPDATE, ['finance', 'update']],
};

export function checkNamedQuery(user: AuthUser, name: string, params: unknown[]): string | null {
  if (!user.permissions) return null;
  const need = NAMED_WRITES[name]?.(params);
  if (!need || usersPageAllowsCall(user, name)) return null;
  return anyAllowed(user, need) ? null : DENIED(need[0][0]);
}

// ── Database functions called through /api/rpc ──
const RPC_NEEDS: Record<string, Need> = {
  admin_delete_student_account: [['users', 'delete']],
  admin_delete_teacher_account: [['teachers', 'delete']],
  // Students > Add approves the application it creates.
  approve_registration_application: [USERS_CREATE],
};

export function checkRpc(user: AuthUser, fn: string): string | null {
  if (!user.permissions) return null;
  const need = RPC_NEEDS[fn];
  if (!need || usersPageAllowsCall(user, fn)) return null;
  return anyAllowed(user, need) ? null : DENIED(need[0][0]);
}

/** For server routes that belong to one module action (imports, transfers, notifications). */
export function checkModule(user: AuthUser, need: Need): string | null {
  if (!user.permissions) return null;
  return anyAllowed(user, need) ? null : DENIED(need[0][0]);
}
