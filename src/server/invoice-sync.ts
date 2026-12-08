import crypto from 'crypto';
import type { PoolClient } from 'pg';
import { getPool } from './db';
import { sendInvoiceEmail, sendInvoiceSms } from './notify';
import { effectiveAge, priceForAge, parseAgePrices } from '../utils/age';

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

// Days of the month (issue window, cut-off, overdue) are counted in the school's time zone,
// not the server's, so the hourly run and a Finance page open agree on what "today" is.
const SCHOOL_TIME_ZONE = 'Europe/Belgrade';

// Held while a sync runs so the hourly run, Finance page opens and other server
// processes never issue the same month twice at once.
const SYNC_LOCK_KEY = 4207311;

const HOUR = 60 * 60 * 1000;

function schoolDate(d: Date): { y: number; m: number; day: number } {
  const [y, m, day] = new Intl.DateTimeFormat('en-CA', {
    timeZone: SCHOOL_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d).split('-').map(Number);
  return { y, m, day };
}

function generateInvoiceId(year: number, month: number): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  return `INV-${year}${String(month).padStart(2, '0')}-${rand}`;
}

const INVOICE_COLS = ['enrollment_id', 'student_id', 'class_id', 'invoice_id', 'title', 'month', 'year', 'due_date', 'amount', 'discount_percent', 'status', 'is_manual'];

async function loadSettings(client: PoolClient): Promise<any> {
  const { rows } = await client.query('SELECT * FROM invoice_settings LIMIT 1');
  return rows[0] || { default_amount: 60, title_template: '{class} - {month}', discount_percent: 0, due_day: 1, age_prices: [] };
}

/** One class's invoice for one month: student override, else the price for their age, else the default. */
function buildInvoice(enr: any, ovr: any, s: any, agePrices: ReturnType<typeof parseAgePrices>, y: number, m: number) {
  const baseAmount = ovr?.custom_amount != null
    ? parseFloat(ovr.custom_amount)
    : priceForAge(effectiveAge(enr.age, enr.date_of_birth), agePrices, parseFloat(s.default_amount));
  const discount = ovr?.custom_discount_percent != null ? parseFloat(ovr.custom_discount_percent) : parseFloat(s.discount_percent);
  const dueDay = Math.min(ovr?.custom_due_day != null ? parseInt(ovr.custom_due_day) : parseInt(s.due_day), 28);
  const titleTpl = ovr?.custom_title_template || (s.title_template as string);
  const className = enr.class_title || 'Class';
  const title = titleTpl
    .replace('{class}', className)
    .replace('{month}', `${MONTHS[m - 1]} ${y}`);
  const dueM = m === 12 ? 1 : m + 1;
  const dueY = m === 12 ? y + 1 : y;
  const dueDate = `${dueY}-${String(dueM).padStart(2, '0')}-${String(dueDay).padStart(2, '0')}`;
  const amount = Math.round(baseAmount * (1 - discount / 100) * 100) / 100;
  return { className, title, dueDate, amount, discount, invoiceId: generateInvoiceId(y, m) };
}

/**
 * Auto-generate missing invoices. Only the current month is issued: a month is issued
 * between issue_start_day and issue_end_day. A NEW student (this is their first month in
 * any class and they have never been invoiced) is never invoiced for that first month,
 * whatever the day; their first invoice comes the next month. For an existing student
 * added to another class, that class's joining month is issued only when they joined on
 * or before enrollment_cutoff_day. Then marks overdue invoices.
 */
export async function syncInvoices(): Promise<void> {
  const client = await getPool().connect();
  try {
    const { rows } = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [SYNC_LOCK_KEY]);
    if (!rows[0]?.ok) return; // another sync is running right now
    try {
      await runSync(client);
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [SYNC_LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}

async function runSync(client: PoolClient): Promise<void> {
  // 1. Settings (global defaults)
  const s = await loadSettings(client);
  const agePrices = parseAgePrices(s.age_prices);

  // 2. Per-student overrides
  const { rows: overrides } = await client.query('SELECT * FROM student_invoice_overrides');
  const ovrMap = new Map<string, any>();
  for (const o of overrides) ovrMap.set(o.student_id, o);

  // 3. All enrollments with class info (no status filter — same approach as SMS dedup fix)
  const { rows: enrollments } = await client.query(`
    SELECT ce.id, ce.student_id, ce.class_id, ce.enrolled_at, c.title AS class_title,
           p.id AS profile_id, p.first_name, p.last_name, p.email, p.phone, p.age, p.date_of_birth,
           p.enrollment_date
      FROM class_enrollments ce
      LEFT JOIN classes c ON c.id = ce.class_id
      LEFT JOIN profiles p ON p.id = ce.student_id`);
  if (enrollments.length === 0) return;

  // 4. All existing invoices — the DB unique constraint covers all, so skip any month that already has one.
  //    Soft-deleted rows are included on purpose: their key must keep this slot
  //    occupied, otherwise sync would resurrect every invoice an admin removes.
  const { rows: existing } = await client.query('SELECT enrollment_id, student_id, month, year FROM invoices');
  const existingKeys = new Set(existing.map((r: any) => `${r.enrollment_id}-${r.month}-${r.year}`));

  // 5. Compute missing invoices for the current month.
  const today = schoolDate(new Date());
  const curMonth = today.m;
  const curYear = today.y;
  const cutoffDay = s.enrollment_cutoff_day ?? 3;
  const inIssueWindow = today.day >= (s.issue_start_day ?? 1) && today.day <= (s.issue_end_day ?? 7);

  const curIdx = curYear * 12 + curMonth - 1;
  const monthIdx = (d: Date) => { const sd = schoolDate(d); return sd.y * 12 + sd.m - 1; };

  // An enrollment date set on the student (Students > Edit) replaces the day they
  // first joined: it applies to the classes from their first month. Classes added
  // in a later month keep their own date (the cut-off day still applies to those).
  const firstJoinMonth = new Map<string, number>();
  for (const enr of enrollments) {
    if (!enr.enrolled_at || !enr.student_id) continue;
    const idx = monthIdx(new Date(enr.enrolled_at));
    const prev = firstJoinMonth.get(enr.student_id);
    if (prev === undefined || idx < prev) firstJoinMonth.set(enr.student_id, idx);
  }
  const enrolledOn = (enr: any): Date =>
    enr.enrollment_date && monthIdx(new Date(enr.enrolled_at)) === firstJoinMonth.get(enr.student_id)
      ? new Date(enr.enrollment_date)
      : new Date(enr.enrolled_at);

  // New students: this month is their first month in any class, and they have never
  // had an invoice for an earlier month (that rules out returning / re-activated students).
  const firstClassMonth = new Map<string, number>();
  for (const enr of enrollments) {
    if (!enr.enrolled_at || !enr.student_id) continue;
    const idx = monthIdx(enrolledOn(enr));
    const prev = firstClassMonth.get(enr.student_id);
    if (prev === undefined || idx < prev) firstClassMonth.set(enr.student_id, idx);
  }
  const invoicedBefore = new Set(
    existing.filter((r: any) => r.year * 12 + r.month - 1 < curIdx).map((r: any) => r.student_id)
  );
  const isNewStudentThisMonth = (studentId: string) =>
    firstClassMonth.get(studentId) === curIdx && !invoicedBefore.has(studentId);

  const toInsert: any[] = [];
  const pendingInvoiceEmails: Record<string, unknown>[] = [];
  const pendingInvoiceSms: Record<string, unknown>[] = [];
  for (const enr of enrollments) {
    if (!enr.enrolled_at) continue;
    const enrolled = schoolDate(enrolledOn(enr));
    const enrolledIdx = enrolled.y * 12 + enrolled.m - 1;
    if (enrolledIdx > curIdx) continue;
    if (enrolledIdx === curIdx) {
      // Joining month: never for a new student (no invoice, no email/SMS);
      // for an existing student's extra class, only up to the cut-off day.
      if (isNewStudentThisMonth(enr.student_id) || enrolled.day > cutoffDay) continue;
    } else if (!inIssueWindow) {
      continue;
    }
    const y = curYear;
    const m = curMonth;
    if (existingKeys.has(`${enr.id}-${m}-${y}`)) continue;
    const studentName = enr.profile_id ? `${enr.first_name || ''} ${enr.last_name || ''}`.trim() : 'Student';
    const studentEmail = enr.email || '';
    const studentPhone = enr.phone || '';

    const { className, title, dueDate, amount, discount, invoiceId } = buildInvoice(enr, ovrMap.get(enr.student_id), s, agePrices, y, m);
    toInsert.push([enr.id, enr.student_id, enr.class_id, invoiceId, title, m, y, dueDate, amount, discount, 'not_paid', false]);

    if (studentEmail) {
      pendingInvoiceEmails.push({
        studentEmail, studentName, className, invoiceTitle: title, invoiceId,
        amount, dueDate, status: 'not_paid', mode: 'created',
      });
    }
    if (studentPhone) {
      pendingInvoiceSms.push({
        studentPhone, studentName, className, amount, dueDate, status: 'not_paid', mode: 'created',
      });
    }
  }

  if (toInsert.length > 0) {
    await insertInvoices(client, toInsert);

    // Send one email per newly generated invoice without blocking invoice creation.
    if (pendingInvoiceEmails.length > 0) {
      const emailResults = await Promise.allSettled(pendingInvoiceEmails.map((payload) => sendInvoiceEmail(payload)));
      const failed = emailResults.filter((r) => r.status === 'rejected').length;
      if (failed > 0) {
        console.warn(`Failed to send ${failed} invoice email(s) out of ${pendingInvoiceEmails.length}.`);
      }
    }
    if (pendingInvoiceSms.length > 0) {
      Promise.allSettled(pendingInvoiceSms.map((payload) => sendInvoiceSms(payload, 'invoice'))).then((results) => {
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed > 0) console.warn(`Failed to send ${failed} invoice SMS(s) out of ${pendingInvoiceSms.length}.`);
      });
    }
  }

  // 6. Mark overdue: not_paid invoices whose due_date is in the past
  const todayStr = `${curYear}-${String(curMonth).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;
  await client.query(
    `UPDATE invoices SET status = 'overdue' WHERE status = 'not_paid' AND deleted_at IS NULL AND due_date < $1`,
    [todayStr]
  );

  // 6b. Un-mark overdue: if due_date was moved to the future (e.g. via edit)
  await client.query(
    `UPDATE invoices SET status = 'not_paid' WHERE status = 'overdue' AND deleted_at IS NULL AND due_date >= $1`,
    [todayStr]
  );
}

async function insertInvoices(client: PoolClient, rows: any[][]): Promise<void> {
  const values = rows.map((row, i) => `(${row.map((_: unknown, j: number) => `$${i * INVOICE_COLS.length + j + 1}`).join(', ')})`);
  await client.query(`INSERT INTO invoices (${INVOICE_COLS.join(', ')}) VALUES ${values.join(', ')}`, rows.flat());
}

/**
 * For a student whose enrollment date was moved back to an earlier month: creates the missing
 * invoices from that month up to last month, already paid and without any email or SMS, and
 * the current month's as a normal unpaid invoice that is emailed / texted like the sync's
 * (the sync itself would miss it once the issue window has closed; before the window opens it
 * is left to the sync). Like the sync, the enrollment date only counts for the classes from
 * the student's first month. A month is skipped when the class already has an invoice for it
 * (removed ones included) or when an imported payment covers it, so nothing is counted twice.
 */
export async function createBackdatedInvoices(client: PoolClient, studentId: string): Promise<{ past: number; current: number }> {
  const toInsert: any[][] = [];
  const toNotify: Record<string, unknown>[] = [];
  await client.query('BEGIN');
  try {
    // Waits for a running sync (and a second save), so no month is created twice.
    await client.query('SELECT pg_advisory_xact_lock($1)', [SYNC_LOCK_KEY]);
    const { rows: [student] } = await client.query(
      `SELECT first_name, last_name, email, phone, age, date_of_birth, enrollment_date
         FROM profiles WHERE id = $1 AND role = 'student'`,
      [studentId]
    );
    if (student?.enrollment_date) {
      const s = await loadSettings(client);
      const agePrices = parseAgePrices(s.age_prices);
      const { rows: [ovr] } = await client.query('SELECT * FROM student_invoice_overrides WHERE student_id = $1', [studentId]);
      const { rows: enrollments } = await client.query(
        `SELECT ce.id, ce.class_id, ce.enrolled_at, c.title AS class_title
           FROM class_enrollments ce
           LEFT JOIN classes c ON c.id = ce.class_id
          WHERE ce.student_id = $1 AND ce.enrolled_at IS NOT NULL`,
        [studentId]
      );
      const { rows: existing } = await client.query(
        'SELECT enrollment_id, month, year, is_manual, deleted_at FROM invoices WHERE student_id = $1',
        [studentId]
      );
      const invoiced = new Set(existing.map((r: any) => `${r.enrollment_id}-${r.month}-${r.year}`));
      const imported = new Set(
        existing.filter((r: any) => r.is_manual && !r.enrollment_id && !r.deleted_at).map((r: any) => `${r.month}-${r.year}`)
      );

      const monthIdx = (d: Date) => { const sd = schoolDate(d); return sd.y * 12 + sd.m - 1; };
      const joinMonth = (enr: any) => monthIdx(new Date(enr.enrolled_at));
      const firstJoinMonth = Math.min(...enrollments.map(joinMonth));
      // The invoices table starts at 2020.
      const startIdx = Math.max(monthIdx(new Date(student.enrollment_date)), 2020 * 12);
      const curIdx = monthIdx(new Date());
      const lastIdx = schoolDate(new Date()).day >= (s.issue_start_day ?? 1) ? curIdx : curIdx - 1;

      for (const enr of enrollments) {
        // Nothing to catch up on unless the date is in an earlier month.
        if (joinMonth(enr) !== firstJoinMonth || startIdx >= curIdx) continue;
        for (let idx = startIdx; idx <= lastIdx; idx++) {
          const y = Math.floor(idx / 12);
          const m = (idx % 12) + 1;
          if (invoiced.has(`${enr.id}-${m}-${y}`) || imported.has(`${m}-${y}`)) continue;
          const inv = buildInvoice({ ...enr, ...student }, ovr, s, agePrices, y, m);
          const status = idx === curIdx ? 'not_paid' : 'paid';
          toInsert.push([enr.id, studentId, enr.class_id, inv.invoiceId, inv.title, m, y, inv.dueDate, inv.amount, inv.discount, status, false]);
          if (idx === curIdx) {
            toNotify.push({
              studentEmail: student.email, studentPhone: student.phone,
              studentName: `${student.first_name || ''} ${student.last_name || ''}`.trim(),
              className: inv.className, invoiceTitle: inv.title, invoiceId: inv.invoiceId,
              amount: inv.amount, dueDate: inv.dueDate, status, mode: 'created',
            });
          }
        }
      }
      if (toInsert.length > 0) await insertInvoices(client, toInsert);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }

  // Sent in the background: saving the student doesn't wait for it or fail because of it.
  Promise.allSettled(toNotify.flatMap((n) => [
    ...(n.studentEmail ? [sendInvoiceEmail(n)] : []),
    ...(n.studentPhone ? [sendInvoiceSms(n, 'invoice')] : []),
  ])).then((results) => {
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed > 0) console.warn(`Failed to send ${failed} invoice message(s) out of ${results.length}.`);
  });
  return { past: toInsert.length - toNotify.length, current: toNotify.length };
}

/** Runs the sync at server start and every hour, so invoices go out even if nobody opens Finance. */
export function startInvoiceScheduler(): void {
  const g = globalThis as { __invoiceSchedulerStarted?: boolean };
  if (g.__invoiceSchedulerStarted) return;
  g.__invoiceSchedulerStarted = true;

  const run = () => {
    syncInvoices().catch((err) => console.error('Scheduled invoice sync failed:', err?.message || err));
  };
  setTimeout(run, 60 * 1000);
  setInterval(run, HOUR);
}
