// API Route: orders without a cleaner
// GET /api/cron/unmatched-orders
//
// Called by the Vercel cron declared in vercel.json (10:00 UTC daily = 11:00
// in Oslo in winter, 12:00 in summer; Production only). Vercel sends
// `Authorization: Bearer <CRON_SECRET>`; anything else is 401.
// E-mails every admin ONE plain-text list of the orders that wait for a
// cleaner and were placed more than 24 hours ago, or have their pickup today,
// tomorrow or in the past (unmatchedAlertReason in lib/config/order-pool.ts).
// Nothing is sent when no order qualifies.
//
// No idempotency key (like the daily digest): the list changes during the
// day, and Resend refuses a repeated key with a different body. Calling the
// route twice sends twice.
//
// Response codes: 401 bad/missing secret; 500 missing configuration, the
// order query failed, or there are no admins; 502 { date, orders, sent,
// failed } when an admin's copy was rejected; 200 { date, orders, sent }
// otherwise (orders: 0, sent: 0 when there was nothing to report).

import { NextResponse } from 'next/server';
import { getOrdersWaitingForCleaner } from '@/lib/database/orders';
import { unmatchedAlertReason } from '@/lib/config/order-pool';
import { buildAdminUnmatchedOrdersEmail, type UnmatchedOrderLine } from '@/lib/email/staff-emails';
import { sendToAdmins } from '@/lib/email/admin-mail';
import { todayInOslo } from '@/lib/utils/date';

export async function GET(request: Request): Promise<Response> {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!process.env.RESEND_API_KEY || !appUrl) {
    console.error('[Unmatched Orders] RESEND_API_KEY and NEXT_PUBLIC_APP_URL must be set');
    return NextResponse.json({ error: 'Unmatched orders alert is not configured' }, { status: 500 });
  }

  const now = new Date();
  const date = todayInOslo(now);

  const waiting = await getOrdersWaitingForCleaner();
  if (waiting === null) {
    return NextResponse.json({ error: 'Could not load orders' }, { status: 500 });
  }

  const orders: UnmatchedOrderLine[] = waiting.flatMap((order) => {
    const reason = unmatchedAlertReason(order, now);
    return reason
      ? [
          {
            id: order.id,
            order_number: order.order_number,
            city: order.city,
            scheduled_date: order.scheduled_date,
            reason,
          },
        ]
      : [];
  });

  if (orders.length === 0) {
    console.log(`[Unmatched Orders] ${date}: nothing to report`);
    return NextResponse.json({ date, orders: 0, sent: 0 });
  }

  const { subject, text } = buildAdminUnmatchedOrdersEmail(orders, { appUrl });
  const { recipients, sent } = await sendToAdmins({ subject, text });

  if (recipients === 0) {
    console.error('[Unmatched Orders] No admin users to send to');
    return NextResponse.json({ error: 'No recipients' }, { status: 500 });
  }
  if (sent < recipients) {
    console.error(`[Unmatched Orders] ${date}: only ${sent} of ${recipients} admin(s) reached`);
    return NextResponse.json(
      { date, orders: orders.length, sent, failed: recipients - sent },
      { status: 502 }
    );
  }

  console.log(`[Unmatched Orders] ${date}: ${orders.length} order(s) sent to ${recipients} admin(s)`);
  return NextResponse.json({ date, orders: orders.length, sent });
}
