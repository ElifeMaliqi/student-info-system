import { NextRequest, NextResponse } from 'next/server';
import { getBearerToken, verifyToken } from '../../../../server/auth';
import { checkModule } from '../../../../server/module-permissions';
import { logImpersonatedAction } from '../../../../server/impersonation';
import { withUserContext } from '../../../../server/db';
import { PRIVILEGED_ROLES } from '../../../../server/authz';
import { createBackdatedInvoices } from '../../../../server/invoice-sync';

// Students > Edit: after moving the enrollment date back to an earlier month, an admin
// can have the invoices for the past months created, already marked as paid, together
// with the current month's normal unpaid invoice.
export async function POST(req: NextRequest) {
  const token = getBearerToken(req.headers.get('authorization'));
  const user = token ? await verifyToken(token) : null;
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!PRIVILEGED_ROLES.has(user.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const limited = checkModule(user, [['finance', 'create']]);
  if (limited) return NextResponse.json({ error: limited }, { status: 403 });

  const body = await req.json().catch(() => null);
  const studentId = body?.studentId;
  if (typeof studentId !== 'string') {
    return NextResponse.json({ error: 'studentId is required' }, { status: 400 });
  }

  try {
    const created = await withUserContext(user.id, (client) => createBackdatedInvoices(client, studentId));
    if (created.past + created.current > 0) await logImpersonatedAction(user, 'add', 'Invoices created from an earlier enrollment date while impersonating');
    return NextResponse.json(created);
  } catch (e) {
    console.error('Creating backdated invoices failed:', e);
    return NextResponse.json({ error: 'The student was saved, but creating the invoices failed' }, { status: 500 });
  }
}
