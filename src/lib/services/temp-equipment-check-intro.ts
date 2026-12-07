// TEMP(equipment-check-intro) — DELETE THIS FILE after 8 December 2026.
//
// One-time e-mail to the cleaners who were approved before the equipment
// check existed (issue #194). They have no check and no stored machine photo
// (status 'missing'), get no new orders, and the reminder cron never writes
// to them. The cron /api/cron/equipment-check-reminders sends this once, on
// TEMP_INTRO_SEND_DATE only.
//
// To remove: delete this file and its test, the block marked
// TEMP(equipment-check-intro) in app/api/cron/equipment-check-reminders/route.ts
// (and its import), and the TEMP row in EMAILS.md.
// `grep -r "TEMP(equipment-check-intro)"` finds every place.

import { COMPANY } from '@/lib/config/company';
import {
  EQUIPMENT_CHECK_INTERVAL_DAYS,
  EQUIPMENT_CHECK_PATH,
  equipmentCheckPhotos,
  equipmentCheckTasks,
} from '@/lib/config/equipment-check';
import type { EquipmentReminderCleaner } from '@/lib/database/equipment-checks';
import {
  baseUrl,
  button,
  closing,
  finish,
  heading,
  paragraph,
  type Block,
  type CustomerEmail,
  type CustomerEmailOptions,
} from '@/lib/email/customer-emails';
import { CUSTOMER_EMAIL_FROM, sendEmail } from '@/lib/email/send';

/** The one Oslo calendar day (YYYY-MM-DD) the cron sends this e-mail. */
export const TEMP_INTRO_SEND_DATE = '2026-12-08';

export function buildTempEquipmentCheckIntroEmail(
  details: { fullName: string; hasDryer: boolean },
  options: CustomerEmailOptions
): CustomerEmail {
  const firstName = details.fullName.trim().split(/\s+/)[0];

  const blocks: Block[] = [
    paragraph(firstName ? `Hei ${firstName}!` : 'Hei!'),
    paragraph(
      `Vi har innført utstyrskontroll for alle rensere. Hver ${EQUIPMENT_CHECK_INTERVAL_DAYS}. dag rengjør du vaskemaskinen og sender inn noen bilder.`
    ),
    paragraph(
      'Du har ikke sendt inn en kontroll ennå, og får derfor ingen nye oppdrag før det er gjort. Oppdrag du allerede har, beholder du.'
    ),
    heading('Dette gjør du'),
    ...equipmentCheckTasks(details.hasDryer).map((task, index) =>
      paragraph(`${index + 1}. ${task.label}`)
    ),
    heading('Bildene du tar'),
    ...equipmentCheckPhotos(details.hasDryer).map((photo, index) =>
      paragraph(`${index + 1}. ${photo.title}: ${photo.hint}`)
    ),
    paragraph(
      `Kontrollen er gyldig i ${EQUIPMENT_CHECK_INTERVAL_DAYS} dager fra du sender den inn.`
    ),
    button('Åpne utstyrskontrollen', `${baseUrl(options)}${EQUIPMENT_CHECK_PATH}`),
    closing(),
  ];

  return finish(
    'Ny utstyrskontroll – send inn for å få nye oppdrag',
    'Utstyrskontroll',
    blocks,
    options
  );
}

/** True when the e-mail was sent. Never throws. Keyed on the cleaner id. */
export async function sendTempEquipmentCheckIntroEmail(
  cleaner: EquipmentReminderCleaner
): Promise<boolean> {
  try {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (!appUrl) return false;

    const idempotencyKey = `equipment-check-intro/${cleaner.id}`;
    const email = buildTempEquipmentCheckIntroEmail(
      { fullName: cleaner.user.full_name, hasDryer: cleaner.has_dryer },
      { appUrl }
    );
    const result = await sendEmail({
      from: CUSTOMER_EMAIL_FROM,
      to: [cleaner.user.email],
      replyTo: [COMPANY.email],
      subject: email.subject,
      text: email.text,
      html: email.html,
      idempotencyKey,
    });
    if (result.ok) {
      console.log(`[Staff e-mail] Sent ${idempotencyKey} to ${cleaner.user.email}`);
      return true;
    }
    console.error(`[Staff e-mail] Not sent ${idempotencyKey} to ${cleaner.user.email}: ${result.error}`);
    return false;
  } catch (error) {
    console.error(`[Staff e-mail] Equipment check intro for cleaner ${cleaner.id} failed:`, error);
    return false;
  }
}
