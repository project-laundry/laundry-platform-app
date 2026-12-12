// Staff e-mail sending — «Ledig oppdrag» to the cleaners in the city, «Nytt
// oppdrag» to a cleaner an admin assigned, and the admin alerts («Ny ordre»,
// «Ordre venter på renser», «Ny renser venter på
// godkjenning»). Loads the order or the cleaner, builds the e-mail
// (lib/email/staff-emails.ts) and sends it through Resend (lib/email/send.ts).
//
// Same contract as lib/services/customer-emails.ts: every function NEVER
// throws and returns void. The callers are the Vipps webhook and the
// admin's/cleaner's server actions, and a lost e-mail must never fail an
// order or make Vipps retry. Resend's Idempotency-Key (24 h) makes a repeated
// call for the same event a no-op. Plain module, not a server action: it only
// runs behind the verified webhook and the role-guarded callers.

import { COMPANY } from '@/lib/config/company';
import { getAvailableCleanersForCity, getCleanerWithUserById } from '@/lib/database/cleaners';
import { getOrderForStaffEmail } from '@/lib/database/orders';
import { todayInOslo } from '@/lib/utils/date';
import {
  getEquipmentCheckById,
  type EquipmentReminderCleaner,
} from '@/lib/database/equipment-checks';
import { sendToAdmins } from '@/lib/email/admin-mail';
import { CUSTOMER_EMAIL_FROM, sendEmail } from '@/lib/email/send';
import {
  buildAdminNewCleanerEmail,
  buildAdminNewOrderEmail,
  buildAdminOrderUnassignedEmail,
  buildCleanerEquipmentCheckRejectedEmail,
  buildCleanerEquipmentCheckReminderEmail,
  buildCleanerNewOrderEmail,
  buildCleanerNewMissionEmail,
  buildCleanerPickupRescheduledEmail,
  buildCleanerPriceApprovedEmail,
  buildCleanerPriceDeclinedEmail,
  type StaffTextEmail,
} from '@/lib/email/staff-emails';
import type { CustomerEmail } from '@/lib/email/customer-emails';

function appUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_APP_URL;
  if (!url) {
    console.error('[Staff e-mail] NEXT_PUBLIC_APP_URL is not set — e-mail skipped');
    return null;
  }
  return url;
}

/** One plain-text e-mail per admin user — the same recipients as the digest. */
async function deliverToAdmins(email: StaffTextEmail, idempotencyKey: string): Promise<void> {
  const { recipients, sent } = await sendToAdmins({ ...email, idempotencyKey });
  if (recipients === 0) {
    console.error(`[Staff e-mail] No admin users — ${idempotencyKey} not sent`);
  } else if (sent < recipients) {
    console.error(`[Staff e-mail] ${idempotencyKey}: only ${sent} of ${recipients} admin(s) reached`);
  } else {
    console.log(`[Staff e-mail] Sent ${idempotencyKey} to ${recipients} admin(s)`);
  }
}

/**
 * «Nytt oppdrag» to the cleaner who holds the order right now. Called after
 * an ADMIN assignment or re-assignment (assignCleanerAction) only — a cleaner
 * who takes an order from «Ledige oppdrag» gets no e-mail. The order is
 * re-read here, so the mail always goes to the current cleaner. An order
 * without a cleaner is skipped silently.
 *
 * Idempotency key: order id + cleaner id + assigned_at. assigned_at is
 * re-stamped on every assignment, so A → B → A within Resend's 24 h window
 * is three e-mails, while a repeated call for the same assignment is one.
 */
export async function sendCleanerNewOrderEmail(orderId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForStaffEmail(orderId);
    if (!order) {
      console.error(`[Staff e-mail] Order ${orderId} not found — new-order e-mail to the cleaner skipped`);
      return;
    }
    if (!order.cleaner_id || !order.cleaner) {
      console.log(`[Staff e-mail] Order ${orderId} has no cleaner — nothing to send to a cleaner`);
      return;
    }
    if (order.status !== 'pickup_scheduled') {
      // Declined again, cancelled or already picked up since the assignment.
      console.error(
        `[Staff e-mail] Order ${orderId} is ${order.status}, not pickup_scheduled — new-order e-mail to the cleaner skipped`
      );
      return;
    }

    const to = order.cleaner.user.email;
    const idempotencyKey = `cleaner-new-order/${order.id}/${order.cleaner_id}/${order.assigned_at ?? 'none'}`;
    const email = buildCleanerNewOrderEmail(order, { appUrl: url });
    const result = await sendEmail({
      from: CUSTOMER_EMAIL_FROM,
      to: [to],
      replyTo: [COMPANY.email],
      subject: email.subject,
      text: email.text,
      html: email.html,
      idempotencyKey,
    });
    if (result.ok) {
      console.log(`[Staff e-mail] Sent ${idempotencyKey} to ${to}`);
    } else {
      console.error(`[Staff e-mail] Not sent ${idempotencyKey} to ${to}: ${result.error}`);
    }
  } catch (error) {
    console.error(`[Staff e-mail] New-order e-mail to the cleaner for ${orderId} failed:`, error);
  }
}

/** One e-mail to one cleaner — same sender and reply-to as «Nytt oppdrag». */
async function deliverToCleaner(
  to: string,
  email: CustomerEmail,
  idempotencyKey: string
): Promise<void> {
  const result = await sendEmail({
    from: CUSTOMER_EMAIL_FROM,
    to: [to],
    replyTo: [COMPANY.email],
    subject: email.subject,
    text: email.text,
    html: email.html,
    idempotencyKey,
  });
  if (result.ok) {
    console.log(`[Staff e-mail] Sent ${idempotencyKey} to ${to}`);
  } else {
    console.error(`[Staff e-mail] Not sent ${idempotencyKey} to ${to}: ${result.error}`);
  }
}

/**
 * «Ledig oppdrag» to every cleaner who can take the order: approved,
 * accepting orders, valid equipment check, in the order's city
 * (getAvailableCleanersForCity), minus the cleaners who gave this order back.
 * Called after a first order is created (Vipps webhook) and after a cleaner
 * gave an order back (declineCleanerOrder). One e-mail per cleaner, one at a
 * time: one failing send never stops the rest.
 *
 * Skipped when the order no longer waits for a cleaner or its pickup date is
 * past (an admin has to set a new date first).
 *
 * Idempotency key: order id + number of give-backs + cleaner id. A repeated
 * call for the same round is a no-op; after a give-back the remaining
 * cleaners are told again.
 */
export async function sendCleanersNewMissionEmail(orderId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForStaffEmail(orderId);
    if (!order) {
      console.error(`[Staff e-mail] Order ${orderId} not found — «Ledig oppdrag» skipped`);
      return;
    }
    if (order.status !== 'pending_assignment') {
      console.log(
        `[Staff e-mail] Order ${orderId} is ${order.status}, not pending_assignment — «Ledig oppdrag» skipped`
      );
      return;
    }
    if (order.scheduled_date < todayInOslo()) {
      console.error(
        `[Staff e-mail] Order ${orderId} has a past pickup date (${order.scheduled_date}) — «Ledig oppdrag» skipped`
      );
      return;
    }

    const givenBackBy = order.declined_by_cleaner_ids ?? [];
    const cleaners = (await getAvailableCleanersForCity(order.city)).filter(
      (cleaner) => !givenBackBy.includes(cleaner.id)
    );
    if (cleaners.length === 0) {
      console.error(`[Staff e-mail] No cleaner in ${order.city} can take order ${orderId} — «Ledig oppdrag» not sent`);
      return;
    }

    const round = givenBackBy.length;
    for (const cleaner of cleaners) {
      await deliverToCleaner(
        cleaner.user.email,
        buildCleanerNewMissionEmail(order, { cleanerFullName: cleaner.user.full_name }, { appUrl: url }),
        `cleaner-new-mission/${order.id}/${round}/${cleaner.id}`
      );
    }
  } catch (error) {
    console.error(`[Staff e-mail] «Ledig oppdrag» for ${orderId} failed:`, error);
  }
}

/**
 * Tells the cleaner that the pickup date of THEIR order was moved. Called
 * after the write by updateOrderDetailsAction (admin) — customers cannot move
 * a pickup date. `before` is the order row as the action
 * read it BEFORE the write: the old date, the cleaner who held the order, and
 * the updated_at that identifies the changed row version (bumped by a trigger
 * on every update). The order is re-read here.
 *
 * - No cleaner held the order, or the date did not change → nothing.
 * - Same cleaner still holds it → «Ny hentedato» to that cleaner (skipped
 *   unless the order is pickup_scheduled).
 * - Another cleaner holds it now (an admin re-assigned it in between) →
 *   nothing: that cleaner got «Nytt oppdrag» with the date the order has.
 *
 * The idempotency key ends in before.updated_at, like the customer's
 * pickup-rescheduled key: every real change has its own key, so A → B → A
 * within Resend's 24 h window is three e-mails, while a repeated call for the
 * same change is one.
 */
export async function sendCleanerPickupRescheduledEmails(
  orderId: string,
  before: { scheduled_date: string; cleaner_id: string | null; updated_at: string }
): Promise<void> {
  try {
    if (!before.cleaner_id) return; // nobody to tell

    const url = appUrl();
    if (!url) return;

    const order = await getOrderForStaffEmail(orderId);
    if (!order) {
      console.error(`[Staff e-mail] Order ${orderId} not found — new-pickup-date e-mail to the cleaner skipped`);
      return;
    }
    if (order.scheduled_date === before.scheduled_date) {
      return; // same date saved again — nothing changed
    }
    if (order.cleaner_id !== before.cleaner_id) {
      console.log(
        `[Staff e-mail] Order ${orderId} changed cleaner since the date change — new-pickup-date e-mail skipped`
      );
      return;
    }
    if (order.status !== 'pickup_scheduled' || !order.cleaner) {
      console.error(
        `[Staff e-mail] Order ${orderId} is ${order.status}, not pickup_scheduled — new-pickup-date e-mail to the cleaner skipped`
      );
      return;
    }

    await deliverToCleaner(
      order.cleaner.user.email,
      buildCleanerPickupRescheduledEmail(
        order,
        { previousPickupDate: before.scheduled_date },
        { appUrl: url }
      ),
      `cleaner-pickup-rescheduled/${order.id}/${order.cleaner_id}/${before.updated_at}`
    );
  } catch (error) {
    console.error(`[Staff e-mail] New-pickup-date e-mails to the cleaner for ${orderId} failed:`, error);
  }
}

/**
 * «Ny ordre» to every admin. Called once per FIRST order by the Vipps
 * agreement-activated webhook, right after the order is inserted (the
 * duplicate-delivery branch never gets there). Keyed on the order id.
 */
export async function sendAdminNewOrderEmail(orderId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForStaffEmail(orderId);
    if (!order) {
      console.error(`[Staff e-mail] Order ${orderId} not found — new-order e-mail to admins skipped`);
      return;
    }

    await deliverToAdmins(
      buildAdminNewOrderEmail(order, { appUrl: url }),
      `admin-new-order/${order.id}`
    );
  } catch (error) {
    console.error(`[Staff e-mail] New-order e-mail to admins for ${orderId} failed:`, error);
  }
}

/**
 * «Ordre venter på renser» to every admin. Called by declineCleanerOrder
 * after a cleaner gave an order back. `declinedByName` is the display name of
 * that cleaner. Skipped when the order is no longer pending_assignment
 * (another cleaner already took it, or it was cancelled). Keyed on order id +
 * number of give-backs, so each give-back alerts once.
 */
export async function sendAdminOrderUnassignedEmail(
  orderId: string,
  declinedByName: string
): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForStaffEmail(orderId);
    if (!order) {
      console.error(`[Staff e-mail] Order ${orderId} not found — waiting-for-assignment e-mail skipped`);
      return;
    }
    if (order.status !== 'pending_assignment') {
      console.log(
        `[Staff e-mail] Order ${orderId} is ${order.status}, not pending_assignment — waiting-for-assignment e-mail skipped`
      );
      return;
    }

    const declineCount = (order.declined_by_cleaner_ids ?? []).length;
    await deliverToAdmins(
      buildAdminOrderUnassignedEmail(order, { declinedByName }, { appUrl: url }),
      `admin-order-unassigned/${order.id}/${declineCount}`
    );
  } catch (error) {
    console.error(`[Staff e-mail] Waiting-for-assignment e-mail for ${orderId} failed:`, error);
  }
}

/**
 * «Ny renser venter på godkjenning» to every admin. Called once by
 * createCleanerProfileAction right after the cleaners row is inserted.
 * Keyed on the cleaner id.
 */
export async function sendAdminNewCleanerEmail(cleanerId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const cleaner = await getCleanerWithUserById(cleanerId);
    if (!cleaner) {
      console.error(`[Staff e-mail] Cleaner ${cleanerId} not found — new-cleaner e-mail to admins skipped`);
      return;
    }

    await deliverToAdmins(
      buildAdminNewCleanerEmail(
        {
          id: cleaner.id,
          display_name: cleaner.display_name,
          full_name: cleaner.user?.full_name ?? '',
          base_city: cleaner.base_city,
          business_type: cleaner.business_type,
        },
        { appUrl: url }
      ),
      `admin-new-cleaner/${cleaner.id}`
    );
  } catch (error) {
    console.error(`[Staff e-mail] New-cleaner e-mail to admins for ${cleanerId} failed:`, error);
  }
}

/**
 * «Prisen er godkjent» to the order's cleaner. Called by approvePrice
 * (lib/services/price-approval.ts) after the guarded write to ready_to_wash.
 * One e-mail per approval: the key is the id of the price_approved event;
 * when that event could not be stored the order id is used instead.
 */
export async function sendCleanerPriceApprovedEmail(
  orderId: string,
  eventId: string | null,
  approvedBy: 'customer' | 'admin'
): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForStaffEmail(orderId);
    if (!order) {
      console.error(`[Staff e-mail] Order ${orderId} not found — price-approved e-mail skipped`);
      return;
    }
    if (!order.cleaner) {
      console.log(`[Staff e-mail] Order ${orderId} has no cleaner — nothing to send to a cleaner`);
      return;
    }

    await deliverToCleaner(
      order.cleaner.user.email,
      buildCleanerPriceApprovedEmail(order, approvedBy, { appUrl: url }),
      `price-approved/${eventId ?? `order-${order.id}`}`
    );
  } catch (error) {
    console.error(`[Staff e-mail] Price-approved e-mail for ${orderId} failed:`, error);
  }
}

/**
 * «Kunden avslo prisen» to the order's cleaner. Called by declinePrice and by
 * the customer path of returnOrderUnwashed (lib/services/price-approval.ts)
 * after their guarded write. One e-mail per decline: the key is the id of the
 * price_declined event; when that event could not be stored the order id is
 * used instead.
 */
export async function sendCleanerPriceDeclinedEmail(
  orderId: string,
  eventId: string | null,
  decline: { choice: 'return' | 'other'; message: string | null }
): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForStaffEmail(orderId);
    if (!order) {
      console.error(`[Staff e-mail] Order ${orderId} not found — price-declined e-mail skipped`);
      return;
    }
    if (!order.cleaner) {
      console.log(`[Staff e-mail] Order ${orderId} has no cleaner — nothing to send to a cleaner`);
      return;
    }

    await deliverToCleaner(
      order.cleaner.user.email,
      buildCleanerPriceDeclinedEmail(order, decline, { appUrl: url }),
      `price-declined/${eventId ?? `order-${order.id}`}`
    );
  } catch (error) {
    console.error(`[Staff e-mail] Price-declined e-mail for ${orderId} failed:`, error);
  }
}

/**
 * One equipment check reminder to one cleaner — called by
 * GET /api/cron/equipment-check-reminders. Returns whether the e-mail was
 * accepted by Resend (or skipped as a test address); never throws.
 *
 * Idempotency key: kind + cleaner id + the day the check expires. A new check
 * moves the expiry day, so the next round has new keys.
 */
export async function sendCleanerEquipmentCheckReminderEmail(
  cleaner: EquipmentReminderCleaner,
  kind: 'soon' | 'due',
  dueDate: string
): Promise<boolean> {
  try {
    const url = appUrl();
    if (!url) return false;

    const idempotencyKey = `equipment-check-${kind}/${cleaner.id}/${dueDate}`;
    const email = buildCleanerEquipmentCheckReminderEmail(
      { fullName: cleaner.user.full_name, kind, dueDate, hasDryer: cleaner.has_dryer },
      { appUrl: url }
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
    console.error(`[Staff e-mail] Equipment check reminder for cleaner ${cleaner.id} failed:`, error);
    return false;
  }
}

/**
 * «Utstyrskontrollen ble ikke godkjent» to the cleaner whose check an admin
 * just rejected. Called by rejectEquipmentCheckAction after the write. The
 * check is re-read here, so the reason in the mail is the stored one. Keyed
 * on the check id (a check can be rejected once). Never throws.
 */
export async function sendCleanerEquipmentCheckRejectedEmail(checkId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const check = await getEquipmentCheckById(checkId);
    if (!check || !check.rejected_at || !check.rejection_reason) {
      console.error(`[Staff e-mail] Check ${checkId} is not a rejected check — e-mail skipped`);
      return;
    }

    const cleaner = await getCleanerWithUserById(check.cleaner_id);
    if (!cleaner) {
      console.error(`[Staff e-mail] Cleaner ${check.cleaner_id} not found — rejected-check e-mail skipped`);
      return;
    }

    await deliverToCleaner(
      cleaner.user.email,
      buildCleanerEquipmentCheckRejectedEmail(
        { fullName: cleaner.user.full_name, reason: check.rejection_reason },
        { appUrl: url }
      ),
      `equipment-check-rejected/${check.id}`
    );
  } catch (error) {
    console.error(`[Staff e-mail] Rejected-check e-mail for ${checkId} failed:`, error);
  }
}
