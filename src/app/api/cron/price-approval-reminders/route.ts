// API Route: price approval reminders
// GET /api/cron/price-approval-reminders
//
// Called by the Vercel cron declared in vercel.json (08:00 UTC daily = 09:00
// in Oslo in winter, 10:00 in summer; Production only). Vercel sends
// `Authorization: Bearer <CRON_SECRET>`; anything else is 401.
// E-mails every customer whose order is in awaiting_price_approval and has
// been there since BEFORE today (Europe/Oslo): the price is above their
// estimate and the wash does not start until they answer. An order that
// started waiting today already got the request e-mail today.
//
// Safe to call again the same day: each send carries the Resend
// Idempotency-Key price-approval-reminder/<order.id>/<YYYY-MM-DD>, so a
// repeat does not send a second e-mail, and a send that failed is retried.
// An order that still waits tomorrow gets tomorrow's reminder (new key).
// Sends go one at a time: one failing send never stops the rest.
//
// Response codes: 401 bad/missing secret; 500 missing configuration or the
// order query failed; 502 { date, sent, failed } when at least one send
// failed; 200 { date, sent, failed: 0 } otherwise (also when there was
// nothing to send).

import { NextResponse } from 'next/server';
import { getOrdersForPriceApprovalReminder } from '@/lib/database/orders';
import { sendPriceApprovalReminderEmail } from '@/lib/services/customer-emails';
import { todayInOslo } from '@/lib/utils/date';

// Sends are sequential (well under a second each).
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!process.env.RESEND_API_KEY || !process.env.NEXT_PUBLIC_APP_URL) {
    console.error('[Price Approval Reminders] RESEND_API_KEY and NEXT_PUBLIC_APP_URL must be set');
    return NextResponse.json({ error: 'Price approval reminders are not configured' }, { status: 500 });
  }

  const date = todayInOslo();
  const orders = await getOrdersForPriceApprovalReminder(date);
  if (orders === null) {
    return NextResponse.json({ error: 'Could not load orders' }, { status: 500 });
  }

  let sent = 0;
  let failed = 0;
  for (const order of orders) {
    if (await sendPriceApprovalReminderEmail(order, date)) {
      sent += 1;
    } else {
      failed += 1;
    }
  }

  if (failed > 0) {
    console.error(`[Price Approval Reminders] ${date}: ${sent} sent, ${failed} failed`);
    return NextResponse.json({ date, sent, failed }, { status: 502 });
  }

  console.log(`[Price Approval Reminders] ${date}: ${sent} sent`);
  return NextResponse.json({ date, sent, failed });
}
