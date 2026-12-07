// API Route: equipment check reminders
// GET /api/cron/equipment-check-reminders
//
// Called by the Vercel cron declared in vercel.json (07:00 UTC daily = 08:00
// in Oslo in winter, 09:00 in summer; Production only). Vercel sends
// `Authorization: Bearer <CRON_SECRET>`; anything else is 401.
// For every approved cleaner who accepts orders: an e-mail
// EQUIPMENT_CHECK_REMINDER_DAYS_BEFORE days before the equipment check
// expires, and one on the day it expires (Oslo calendar). Cleaners who are
// paused, whose check was rejected, or who never had one get nothing here.
//
// Safe to call again the same day: each send carries the Resend
// Idempotency-Key equipment-check-<kind>/<cleaner id>/<expiry day>.
// Sends go one at a time; one failing send never stops the rest.
//
// Response codes: 401 bad/missing secret; 500 missing configuration or a
// query failed; 502 { date, sent, failed } when at least one send failed;
// 200 { date, sent, failed: 0 } otherwise.

import { NextResponse } from 'next/server';
import {
  getCleanersForEquipmentReminder,
  getLatestEquipmentChecks,
} from '@/lib/database/equipment-checks';
import {
  equipmentCheckDueDate,
  equipmentCheckReminderKind,
  equipmentCheckStatus,
} from '@/lib/config/equipment-check';
import { sendCleanerEquipmentCheckReminderEmail } from '@/lib/services/staff-emails';
// TEMP(equipment-check-intro): remove this import with the block below.
import {
  TEMP_INTRO_SEND_DATE,
  sendTempEquipmentCheckIntroEmail,
} from '@/lib/services/temp-equipment-check-intro';
import { todayInOslo } from '@/lib/utils/date';

export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!process.env.RESEND_API_KEY || !process.env.NEXT_PUBLIC_APP_URL) {
    console.error('[Equipment Check Reminders] RESEND_API_KEY and NEXT_PUBLIC_APP_URL must be set');
    return NextResponse.json({ error: 'Equipment check reminders are not configured' }, { status: 500 });
  }

  const now = new Date();
  const date = todayInOslo(now);

  const cleaners = await getCleanersForEquipmentReminder();
  if (cleaners === null) {
    return NextResponse.json({ error: 'Could not load cleaners' }, { status: 500 });
  }
  const latestChecks = await getLatestEquipmentChecks(cleaners.map((cleaner) => cleaner.id));
  if (latestChecks === null) {
    return NextResponse.json({ error: 'Could not load equipment checks' }, { status: 500 });
  }

  let sent = 0;
  let failed = 0;
  for (const cleaner of cleaners) {
    const status = equipmentCheckStatus(cleaner, latestChecks.get(cleaner.id) ?? null, now);

    // TEMP(equipment-check-intro) START — one-time e-mail on 8 December 2026 to
    // cleaners from before the equipment check. Delete this block after that day.
    if (status.state === 'missing' && date === TEMP_INTRO_SEND_DATE) {
      if (await sendTempEquipmentCheckIntroEmail(cleaner)) {
        sent += 1;
      } else {
        failed += 1;
      }
      continue;
    }
    // TEMP(equipment-check-intro) END

    const kind = equipmentCheckReminderKind(status, date);
    const dueDate = equipmentCheckDueDate(status);
    if (!kind || !dueDate) continue;

    if (await sendCleanerEquipmentCheckReminderEmail(cleaner, kind, dueDate)) {
      sent += 1;
    } else {
      failed += 1;
    }
  }

  if (failed > 0) {
    console.error(`[Equipment Check Reminders] ${date}: ${sent} sent, ${failed} failed`);
    return NextResponse.json({ date, sent, failed }, { status: 502 });
  }

  console.log(`[Equipment Check Reminders] ${date}: ${sent} sent`);
  return NextResponse.json({ date, sent, failed });
}
