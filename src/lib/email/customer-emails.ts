// Customer e-mail builders — pure (no I/O), unit tested. Each builder turns
// an order loaded by getOrderForCustomerEmail into { subject, text, html }.
// Text and HTML are rendered from ONE block list so they can never drift,
// and the HTML wrapper mirrors supabase/templates/confirmation.html so every
// NooraCare e-mail looks the same. Sending lives in
// lib/services/customer-emails.ts.
//
// Wording rules (CLAUDE.md): customers count "poser" (estimate), the binding
// price is per machine ("maskiner"), kilos only appear as the weighed weight,
// and the e-mails carry no explanation of estimate vs. binding price — the
// confirmation shows the checkout figure as an «Estimat» row and nothing more.

import { COMPANY } from '@/lib/config/company';
import { deliveryEmailSentence } from '@/lib/config/delivery';
import { EMAIL_PREFERENCES_PATH } from '@/lib/config/email-preferences';
import { SATISFACTION_QUESTION, evaluationPath } from '@/lib/config/evaluation';
import { PICKUP_TIME_RANGE } from '@/lib/config/pickup-times';
import { WASH_RULE_CUSTOMER_TEXT } from '@/lib/config/washing';
import { DELIVERY_STATUSES } from '@/lib/utils/order-status';
import {
  PRICING,
  calculateOrderPrice,
  estimateAfterPromo,
  formatKr,
  formatKrExact,
  isIroningGroupOffered,
} from '@/lib/config/pricing';
import type { OrderForCustomerEmail } from '@/lib/database/orders';
import { getSubscriptionFrequencyLabel } from '@/lib/utils/subscription-status';
import type { CustomerEstimate, Payment } from '@/types/database';

export interface CustomerEmail {
  subject: string;
  text: string;
  html: string;
}

export interface CustomerEmailOptions {
  /** Public origin (NEXT_PUBLIC_APP_URL); trailing slash tolerated. */
  appUrl: string;
}

// ─── Content model ──────────────────────────────────────────────────────────

export interface Row {
  label: string;
  value: string;
  strong?: boolean;
}

export type Block =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string; strong?: true }
  | { type: 'rows'; rows: Row[] }
  | { type: 'button'; label: string; url: string }
  | { type: 'scale'; options: { label: string; url: string }[]; lowLabel: string; highLabel: string };

export const heading = (text: string): Block => ({ type: 'heading', text });
export const paragraph = (text: string, strong = false): Block =>
  strong ? { type: 'paragraph', text, strong: true } : { type: 'paragraph', text };
export const rows = (list: Row[]): Block => ({ type: 'rows', rows: list });
export const button = (label: string, url: string): Block => ({ type: 'button', label, url });

/** A row of equally wide link buttons (a 1–5 score), with a label under each end. */
export const scale = (
  options: { label: string; url: string }[],
  lowLabel: string,
  highLabel: string
): Block => ({ type: 'scale', options, lowLabel, highLabel });

// ─── Formatting helpers ─────────────────────────────────────────────────────

// Charged amounts use formatKrExact from lib/config/pricing (41840 → "418,40 kr",
// 50000 → "500 kr" — øre are never dropped); estimates use formatKr (whole
// kroner). Re-exported so the e-mail module keeps exposing it.
export { formatKrExact };

/** "lørdag 24. oktober 2026" from YYYY-MM-DD. Noon UTC keeps the calendar day in Oslo. */
export function formatLongDate(isoDate: string): string {
  return new Intl.DateTimeFormat('nb-NO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Oslo',
  }).format(new Date(`${isoDate}T12:00:00Z`));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function baseUrl(options: CustomerEmailOptions): string {
  return options.appUrl.replace(/\/$/, '');
}

function orderUrl(order: OrderForCustomerEmail, options: CustomerEmailOptions): string {
  return `${baseUrl(options)}/orders/details/${order.id}`;
}

function greeting(order: OrderForCustomerEmail): Block {
  const firstName = order.customer.user.full_name.trim().split(/\s+/)[0];
  return paragraph(firstName ? `Hei ${firstName}!` : 'Hei!');
}

export function closing(): Block {
  return paragraph(`Spørsmål? Svar på denne e-posten eller skriv til ${COMPANY.email}.`);
}

/** "Det du sender" lines from the checkout selection; ironing only for the groups on offer. */
export function estimateRows(estimate: CustomerEstimate): Row[] {
  const list: Row[] = [];
  if (estimate.bags > 0) {
    list.push({ label: 'Klær', value: `${estimate.bags} ${estimate.bags === 1 ? 'pose' : 'poser'}` });
  }
  if (estimate.bedding_sets > 0) {
    list.push({ label: 'Sengetøy', value: `${estimate.bedding_sets} sett` });
  }
  if (isIroningGroupOffered('everyday') && estimate.iron_everyday_items > 0) {
    list.push({ label: 'Stryking av vanlige plagg', value: `${estimate.iron_everyday_items} plagg` });
  }
  if (isIroningGroupOffered('shirts_dresses') && estimate.iron_formal_items > 0) {
    list.push({ label: 'Stryking av skjorter & kjoler', value: `${estimate.iron_formal_items} plagg` });
  }
  if (isIroningGroupOffered('bedding') && estimate.iron_bedding && estimate.bedding_sets > 0) {
    list.push({ label: 'Stryking av sengetøy', value: `${estimate.bedding_sets} sett` });
  }
  return list;
}

// ─── Renderers ──────────────────────────────────────────────────────────────

function renderText(blocks: Block[]): string {
  const parts = blocks.map((block) => {
    switch (block.type) {
      case 'heading':
        return block.text.toUpperCase();
      case 'paragraph':
        return block.text;
      case 'rows':
        return block.rows.map((row) => `${row.label}: ${row.value}`).join('\n');
      case 'button':
        return `${block.label}: ${block.url}`;
      case 'scale':
        return `${block.options.map((option) => `${option.label}: ${option.url}`).join('\n')}\n${block.options[0].label} = ${block.lowLabel}, ${block.options[block.options.length - 1].label} = ${block.highLabel}`;
    }
  });
  return `${parts.join('\n\n')}\n`;
}

const FONT = "Jost,'Helvetica Neue',Arial,sans-serif";

function renderBlockHtml(block: Block): string {
  switch (block.type) {
    case 'heading':
      return `<p style="margin:24px 0 8px;font-size:12px;font-weight:600;letter-spacing:0.18em;text-transform:uppercase;color:#3D6A7B;">${escapeHtml(block.text)}</p>`;
    case 'paragraph':
      return `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;${block.strong ? 'font-weight:600;' : ''}color:#1E3A4C;">${escapeHtml(block.text)}</p>`;
    case 'rows':
      return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#1E3A4C;">${block.rows
        .map((row) => {
          const weight = row.strong ? 'font-weight:600;' : '';
          return `<tr><td style="padding:4px 0;${weight}">${escapeHtml(row.label)}</td><td align="right" style="padding:4px 0 4px 16px;white-space:nowrap;${weight}">${escapeHtml(row.value)}</td></tr>`;
        })
        .join('')}</table>`;
    case 'button':
      return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:8px 0 24px;"><tr><td style="border-radius:999px;background-color:#1E3A4C;"><a href="${escapeHtml(block.url)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:500;color:#FFFFFF;text-decoration:none;border-radius:999px;">${escapeHtml(block.label)}</a></td></tr></table>`;
    case 'scale': {
      const width = Math.floor(100 / block.options.length);
      const cells = block.options
        .map(
          (option) =>
            `<td width="${width}%" style="padding:0 3px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="border-radius:12px;background-color:#1E3A4C;"><a href="${escapeHtml(option.url)}" style="display:block;padding:14px 0;font-family:${FONT};font-size:18px;font-weight:600;line-height:1;color:#FFFFFF;text-align:center;text-decoration:none;border-radius:12px;">${escapeHtml(option.label)}</a></td></tr></table></td>`
        )
        .join('');
      return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:8px 0 8px;table-layout:fixed;"><tr>${cells}</tr></table><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px;font-size:13px;line-height:1.5;color:#586974;"><tr><td style="padding:0 3px;">${escapeHtml(block.lowLabel)}</td><td align="right" style="padding:0 3px;">${escapeHtml(block.highLabel)}</td></tr></table>`;
    }
  }
}

function renderHtml(title: string, blocks: Block[], siteUrl: string, preferencesUrl?: string): string {
  return `<!DOCTYPE html>
<html lang="no">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#F7F5F0;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F7F5F0;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#FDFCFA;border:1px solid #E9E1D3;border-radius:24px;">
            <tr>
              <td style="padding:32px 28px;font-family:${FONT};color:#1E3A4C;">
                <p style="margin:0 0 12px;font-size:12px;font-weight:600;letter-spacing:0.18em;text-transform:uppercase;color:#3D6A7B;">NooraCare</p>
                <h1 style="margin:0 0 16px;font-family:Fraunces,Georgia,'Times New Roman',serif;font-size:26px;font-weight:600;line-height:1.25;color:#1E3A4C;">${escapeHtml(title)}</h1>
                ${blocks.map(renderBlockHtml).join('\n                ')}
              </td>
            </tr>
          </table>
          <p style="margin:20px 0 0;font-family:${FONT};font-size:12px;line-height:1.6;color:#586974;">NooraCare · <a href="mailto:${COMPANY.email}" style="color:#3D6A7B;">${COMPANY.email}</a><br /><a href="${escapeHtml(siteUrl)}" style="color:#3D6A7B;">${escapeHtml(siteUrl)}</a>${preferencesUrl ? `<br /><a href="${escapeHtml(preferencesUrl)}" style="color:#3D6A7B;">Endre hvilke e-poster du får</a>` : ''}</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function finish(
  subject: string,
  title: string,
  blocks: Block[],
  options: CustomerEmailOptions,
  preferencesUrl?: string
): CustomerEmail {
  return {
    subject,
    text: renderText(blocks) + (preferencesUrl ? `\nEndre hvilke e-poster du får: ${preferencesUrl}\n` : ''),
    html: renderHtml(title, blocks, baseUrl(options), preferencesUrl),
  };
}

/** finish() for the customer e-mails: adds the footer link to the e-mail settings. */
function finishCustomer(subject: string, title: string, blocks: Block[], options: CustomerEmailOptions): CustomerEmail {
  return finish(subject, title, blocks, options, `${baseUrl(options)}${EMAIL_PREFERENCES_PATH}`);
}

// ─── #23 Order confirmation ─────────────────────────────────────────────────

/**
 * Sent once the first order exists (agreement activated). Shows the checkout
 * figure as an «Estimat» row, with no explanatory text. Subscription wording only for a
 * subscription order; a one-time order never mentions one. An order created
 * without a cleaner (status pending_assignment) gets the "we are assigning a
 * cleaner" intro: the pickup is still confirmed and no deadline is promised (#30).
 */
export function buildOrderConfirmationEmail(
  order: OrderForCustomerEmail,
  options: CustomerEmailOptions
): CustomerEmail {
  const subscription =
    order.subscription && order.subscription.frequency !== 'on_demand' ? order.subscription : null;
  const estimate = order.customer_estimate;
  const pickupDate = formatLongDate(order.scheduled_date);
  // Every order is created without a cleaner. The pickup date and address the
  // customer chose stand, so the order is confirmed and the intro adds that
  // the mission is with the cleaners in the area (no deadline promised); the
  // customer hears from us again when one takes it (buildCleanerConfirmedEmail).
  const awaitingCleaner = order.status === 'pending_assignment';

  let intro: string;
  if (awaitingCleaner) {
    intro =
      'Takk for bestillingen! Hentingen din er bekreftet. Oppdraget er sendt til godkjente rensere i området – du trenger ikke gjøre noe, og du får en e-post så snart en renser har tatt det.';
  } else if (subscription) {
    intro = 'Takk for bestillingen! Abonnementet ditt er i gang, og første henting er bekreftet.';
  } else {
    intro = 'Takk for bestillingen! Hentingen din er bekreftet.';
  }

  const blocks: Block[] = [
    greeting(order),
    paragraph(intro),
    heading('Henting'),
    rows([
      { label: 'Dato', value: pickupDate },
      { label: 'Adresse', value: `${order.street}, ${order.postal_code} ${order.city}` },
    ]),
  ];
  const items = estimate ? estimateRows(estimate) : [];
  if (items.length > 0) {
    blocks.push(heading('Det du sender'), rows(items));
  }

  // The «Pris» section is the estimate figure — with a promo code: estimate
  // before discount, the discount, and the estimate after it. With neither an
  // estimate nor a promo there is nothing to say and the section is left out.
  const priceBlocks: Block[] = [];
  if (estimate) {
    const { discountOre, totalOre } = estimateAfterPromo(estimate.estimated_total_ore, order.promo);
    if (order.promo && discountOre > 0) {
      priceBlocks.push(
        rows([
          { label: 'Estimat før rabatt', value: `ca. ${formatKr(estimate.estimated_total_ore)}` },
          { label: `Rabatt (${order.promo.code})`, value: `−${formatKr(discountOre)}` },
          { label: 'Estimat', value: `ca. ${formatKr(totalOre)}`, strong: true },
        ])
      );
    } else {
      priceBlocks.push(rows([{ label: 'Estimat', value: `ca. ${formatKr(estimate.estimated_total_ore)}` }]));
    }
  } else if (order.promo) {
    priceBlocks.push(paragraph(`Rabattkoden ${order.promo.code} trekkes fra den endelige prisen.`));
  }
  if (priceBlocks.length > 0) {
    blocks.push(heading('Pris'), ...priceBlocks);
  }

  if (subscription) {
    blocks.push(
      heading('Abonnement'),
      paragraph(
        `Henting ${getSubscriptionFrequencyLabel(subscription.frequency).toLowerCase()}. Neste henting settes opp automatisk når tøyet er levert. Du kan si opp abonnementet når som helst under «Abonnement» på Min side: ${baseUrl(options)}/dashboard/subscription`
      )
    );
  }

  blocks.push(button('Se bestillingen', orderUrl(order, options)), closing());

  return finishCustomer(
    `Bestilling #${order.order_number} er bekreftet – henting ${pickupDate}`,
    'Bestillingen din er bekreftet',
    blocks,
    options
  );
}

// ─── Wash counted ───────────────────────────────────────────────────────────

/**
 * The price lines of a counted order: machines, ironing, pickup/delivery,
 * service fee, the minimum when it applied, the promo deduction and the
 * total. The line-by-line breakdown is only shown when it reproduces the
 * stored total exactly (it always does for a cleaner- or admin-priced order
 * under the current PRICING); otherwise only the total is shown.
 */
function countedPriceRows(order: OrderForCustomerEmail): Row[] {
  const total = order.total_cost_ore ?? 0;
  const discount = order.promo?.discount_ore ?? 0;
  const breakdown = calculateOrderPrice({
    wash_loads: order.wash_loads,
    ironing_details: order.ironing_details,
  });

  const list: Row[] = [];
  if (breakdown.total_ore - discount === total) {
    list.push({
      label: `Vask – ${order.wash_loads} ${order.wash_loads === 1 ? 'maskin' : 'maskiner'} à ${formatKr(PRICING.price_per_load_ore)}`,
      value: formatKrExact(breakdown.loads_subtotal_ore),
    });
    if (breakdown.ironing_subtotal_ore > 0) {
      list.push({ label: 'Stryking', value: formatKrExact(breakdown.ironing_subtotal_ore) });
    }
    list.push(
      { label: 'Henting og levering', value: formatKrExact(breakdown.pickup_delivery_ore) },
      { label: 'Servicegebyr', value: formatKrExact(breakdown.service_fee_ore) }
    );
    if (breakdown.minimum_applied) {
      list.push({ label: 'Minstepris per bestilling', value: formatKrExact(breakdown.total_ore) });
    }
    if (order.promo && discount > 0) {
      list.push({ label: `Rabatt (${order.promo.code})`, value: `−${formatKrExact(discount)}` });
    }
  }
  list.push({ label: 'Totalt', value: formatKrExact(total), strong: true });
  return list;
}

/**
 * «Vasken er talt opp» — sent when the cleaner (or an admin on the cleaner's
 * behalf) has counted the washes and the order is ready to wash. Tells the
 * customer the count, the price and the discount BEFORE the wash starts, and
 * the cleaner's note when there is one (unreviewed, as written). The checkout
 * estimate is not mentioned. Nothing is charged yet.
 */
export function buildWashCountedEmail(
  order: OrderForCustomerEmail,
  options: CustomerEmailOptions
): CustomerEmail {
  const total = order.total_cost_ore ?? 0;
  const note = order.pricing_notes?.trim() || null;

  const blocks: Block[] = [
    greeting(order),
    paragraph('Renseren har talt opp vasken din. Her er antallet og prisen.'),
    heading(`Bestilling #${order.order_number}`),
    rows(countedPriceRows(order)),
  ];
  if (note) {
    blocks.push(paragraph(`Fra renseren: «${note}»`));
  }
  blocks.push(
    heading('Hva skjer nå'),
    paragraph(
      total > 0
        ? `Neste steg er at renseren vasker tøyet. ${formatKrExact(total)} trekkes via Vipps-avtalen din når tøyet er ferdig vasket. Du trenger ikke gjøre noe.`
        : 'Neste steg er at renseren vasker tøyet. Rabatten dekker hele beløpet – ingenting trekkes fra Vipps-avtalen din.'
    ),
    button('Se bestillingen', orderUrl(order, options)),
    closing()
  );

  return finishCustomer(
    `Vasken er talt opp – ${formatKrExact(total)} for bestilling #${order.order_number}`,
    'Vasken er talt opp',
    blocks,
    options
  );
}

// ─── Price approval (request + daily reminder) ──────────────────────────────

/**
 * Sent when the wash count gave a price above the customer's estimate and the
 * order waits in awaiting_price_approval (`kind` = 'request'), and once a day
 * by the reminder cron for as long as it stays there (`kind` = 'reminder').
 * Carries the cleaner's note (unreviewed, as written), the count, the price
 * lines, the discount and the customer's own estimate, and links to the order
 * page — approving or declining needs a login, so the e-mail has no approve
 * link of its own. Nothing is charged before the laundry is done.
 */
export function buildPriceApprovalEmail(
  order: OrderForCustomerEmail,
  options: CustomerEmailOptions,
  kind: 'request' | 'reminder' = 'request'
): CustomerEmail {
  const total = order.total_cost_ore ?? 0;
  const note = order.pricing_notes?.trim() || null;
  const estimate = order.customer_estimate?.estimated_total_ore ?? null;
  const reminder = kind === 'reminder';

  const priceRows = countedPriceRows(order);
  if (estimate !== null) {
    priceRows.push({ label: 'Estimatet ditt', value: `ca. ${formatKr(estimate)}` });
  }

  const blocks: Block[] = [
    greeting(order),
    paragraph(
      reminder
        ? 'Vi venter fortsatt på svaret ditt. Renseren har talt opp vasken, og prisen ble høyere enn estimatet ditt. Vasken starter ikke før du har svart.'
        : 'Renseren har talt opp vasken, og prisen ble høyere enn estimatet ditt. Vasken starter ikke før du har svart.'
    ),
  ];
  if (note) {
    blocks.push(paragraph(`Fra renseren: «${note}»`));
  }
  blocks.push(
    heading(`Bestilling #${order.order_number}`),
    rows(priceRows),
    heading('Hva gjør du nå'),
    paragraph(
      'Logg inn og velg «Godkjenn» eller «Avslå» på bestillingssiden. Avslår du, kan du få tøyet levert tilbake uvasket uten å betale noe, eller skrive hva du ønsker i stedet.'
    ),
    paragraph(
      total > 0
        ? `Godkjenner du, trekkes ${formatKrExact(total)} via Vipps-avtalen din når tøyet er ferdig vasket.`
        : 'Godkjenner du, dekker rabatten hele beløpet – ingenting trekkes fra Vipps-avtalen din.'
    )
  );
  if (!reminder) {
    blocks.push(paragraph('Du får en påminnelse hver dag til du har svart.'));
  }
  blocks.push(button('Se prisen og svar', orderUrl(order, options)), closing());

  return finishCustomer(
    reminder
      ? `Påminnelse: prisen for bestilling #${order.order_number} venter på svaret ditt`
      : `Godkjenn prisen for bestilling #${order.order_number} – ${formatKrExact(total)}`,
    reminder ? 'Prisen venter på svaret ditt' : 'Godkjenn prisen før vasken starter',
    blocks,
    options
  );
}

// ─── Returned unwashed ──────────────────────────────────────────────────────

/**
 * Sent when the cleaner or an admin has registered that the laundry goes back
 * unwashed (the customer declined the price with a message, and no new price
 * was agreed). NOT sent when the customer chose «Lever tøyet tilbake uvasket»
 * themselves on the order page. States that nothing is charged; promises no
 * delivery time.
 */
export function buildReturnedUnwashedEmail(
  order: OrderForCustomerEmail,
  options: CustomerEmailOptions
): CustomerEmail {
  const blocks: Block[] = [
    greeting(order),
    paragraph(
      `Tøyet ditt for bestilling #${order.order_number} blir levert tilbake uvasket. Du betaler ingenting for denne bestillingen – ingenting trekkes fra Vipps-avtalen din.`
    ),
    heading('Levering'),
    paragraph(
      order.delivery_if_absent
        ? `Renseren leverer tøyet tilbake til ${order.street}, ${order.postal_code} ${order.city}. ${deliveryEmailSentence(order.delivery_if_absent)}`
        : `Renseren leverer tøyet tilbake til ${order.street}, ${order.postal_code} ${order.city}.`
    ),
    button('Se bestillingen', orderUrl(order, options)),
    closing(),
  ];

  return finishCustomer(
    `Tøyet leveres tilbake uvasket – bestilling #${order.order_number}`,
    'Tøyet leveres tilbake uvasket',
    blocks,
    options
  );
}

// ─── #26 Laundry done, payment sent to Vipps ────────────────────────────────

/**
 * Sent when the order is marked ready and the Vipps charge is created, and
 * again by the admin's «Belast på nytt» for the new charge. Short on purpose:
 * the customer got the count and the price in «Vasken er talt opp». `payment`
 * is null for a 0-total order (100 % promo) — nothing is charged then.
 * A re-charge of an already delivered order (status completed) says nothing
 * about the laundry being ready and has no delivery section.
 */
export function buildPriceReceiptEmail(
  order: OrderForCustomerEmail,
  payment: Pick<Payment, 'provider_reference'> | null,
  options: CustomerEmailOptions
): CustomerEmail {
  const total = order.total_cost_ore ?? 0;
  const awaitingDelivery = DELIVERY_STATUSES.includes(order.status);

  const blocks: Block[] = [greeting(order)];
  if (awaitingDelivery) {
    blocks.push(paragraph('Tøyet ditt er ferdig vasket og klart for levering.'));
  }

  if (total > 0) {
    blocks.push(
      paragraph(
        `Betalingen på ${formatKrExact(total)} for bestilling #${order.order_number} er sendt til Vipps. Beløpet trekkes automatisk via Vipps-avtalen din i løpet av et par dager. Du trenger ikke gjøre noe.`
      )
    );
    if (payment?.provider_reference) {
      blocks.push(rows([{ label: 'Vipps-referanse', value: payment.provider_reference }]));
    }
  } else {
    blocks.push(
      paragraph(
        `Du skal ikke betale noe for bestilling #${order.order_number} – rabatten dekker hele beløpet.`
      )
    );
  }

  // Delivery is next: repeat the customer's own answer for "nobody home" while
  // it can still be changed. Left out on a re-charge after delivery and on
  // orders from before the choice existed.
  if (awaitingDelivery && order.delivery_if_absent) {
    const deliveryNote = order.delivery_instructions?.trim() || null;
    blocks.push(
      heading('Levering'),
      paragraph(
        `Renseren leverer tøyet tilbake til ${order.street}. ${deliveryEmailSentence(order.delivery_if_absent)}`
      )
    );
    if (deliveryNote) {
      blocks.push(paragraph(`Din beskjed om levering: ${deliveryNote}`));
    }
    blocks.push(
      paragraph('Vil du endre dette? Det kan du gjøre på bestillingssiden frem til tøyet er levert.')
    );
  }

  blocks.push(button('Se bestillingen', orderUrl(order, options)), closing());

  const title = awaitingDelivery ? 'Tøyet ditt er ferdig vasket' : 'Betalingen er sendt til Vipps';
  return finishCustomer(`${title} – bestilling #${order.order_number}`, title, blocks, options);
}

// ─── #28 Payment failed ─────────────────────────────────────────────────────

/**
 * Sent when Vipps reports the charge as failed (charge-failed after its own
 * retries, or charge-creation-failed). The customer usually does not know.
 * Encodes the retry policy: nothing to do, we re-charge within a few days
 * (admin «Belast på nytt»), we get in touch if that fails too; the laundry
 * is delivered regardless.
 */
export function buildPaymentFailedEmail(
  order: OrderForCustomerEmail,
  payment: Pick<Payment, 'amount_ore' | 'provider_reference'>,
  options: CustomerEmailOptions
): CustomerEmail {
  const amount = formatKrExact(payment.amount_ore);
  const blocks: Block[] = [
    greeting(order),
    paragraph(`Vi fikk dessverre ikke trukket ${amount} for bestilling #${order.order_number} via Vipps.`),
    heading('Hva skjer nå'),
    paragraph('Dette påvirker ikke leveringen av tøyet ditt.'),
    paragraph(
      'Sjekk at betalingskortet i Vipps-appen er gyldig og har dekning, og at Vipps-avtalen med NooraCare fortsatt er aktiv.'
    ),
    paragraph(
      'Vi gjør et nytt forsøk på å trekke beløpet i løpet av noen dager. Du trenger ikke gjøre noe mer. Lykkes det ikke, tar vi kontakt med deg.'
    ),
  ];

  if (payment.provider_reference) {
    blocks.push(rows([{ label: 'Vipps-referanse', value: payment.provider_reference }]));
  }

  blocks.push(button('Se bestillingen', orderUrl(order, options)), closing());

  return finishCustomer(
    `Betalingen for bestilling #${order.order_number} gikk ikke gjennom`,
    'Betalingen gikk ikke gjennom',
    blocks,
    options
  );
}

// ─── #27 Order delivered ────────────────────────────────────────────────────

/**
 * The payment sentence of the delivered e-mail, or null when nothing true and
 * useful can be said. The charge was created when the order was marked ready,
 * so at delivery it is usually still pending (due the day after), sometimes
 * already captured, and occasionally failed. Failed / cancelled / refunded /
 * never-created charges return null on purpose: that conversation belongs to
 * the payment-failed e-mail and the admin's retry, not to a delivery note.
 */
function deliveredPaymentLine(
  order: OrderForCustomerEmail,
  payments: Pick<Payment, 'status' | 'amount_ore' | 'provider_reference'>[]
): string | null {
  if (order.total_cost_ore === 0) {
    return 'Ingenting trekkes fra Vipps-avtalen din for denne bestillingen.';
  }

  const captured = payments.find((payment) => payment.status === 'captured');
  if (captured) {
    return `${formatKrExact(captured.amount_ore)} er trukket via Vipps-avtalen din.`;
  }

  const inFlight = payments.find(
    (payment) =>
      payment.status === 'authorized' ||
      (payment.status === 'pending' && payment.provider_reference !== null)
  );
  if (inFlight) {
    return `${formatKrExact(inFlight.amount_ore)} trekkes automatisk via Vipps-avtalen din i løpet av et par dager. Du trenger ikke gjøre noe.`;
  }

  return null;
}

/**
 * Sent once when the order becomes `completed` (completeDeliveredOrder).
 * Closes the loop: delivered when and where, what happens with the payment,
 * link to the order. `payments` = every payments row of the order. The
 * subscription paragraph is dormant while subscriptions are hidden (a one-time
 * order has no subscription) and never states a date — the next order is
 * generated in the background while this e-mail is built.
 * The evaluation is NOT asked here — it is its own e-mail the day after (buildEvaluationRequestEmail).
 */
export function buildOrderDeliveredEmail(
  order: OrderForCustomerEmail,
  payments: Pick<Payment, 'status' | 'amount_ore' | 'provider_reference'>[],
  options: CustomerEmailOptions
): CustomerEmail {
  const blocks: Block[] = [
    greeting(order),
    paragraph(
      order.returned_unwashed
        ? `Tøyet ditt er levert tilbake uvasket, og bestilling #${order.order_number} er avsluttet.`
        : `Tøyet ditt er levert, og bestilling #${order.order_number} er fullført.`
    ),
    heading('Levering'),
    rows([
      { label: 'Levert', value: formatLongDate(order.delivery_date) },
      { label: 'Adresse', value: `${order.street}, ${order.postal_code} ${order.city}` },
    ]),
  ];

  const paymentLine = deliveredPaymentLine(order, payments);
  if (paymentLine) {
    blocks.push(heading('Betaling'), paragraph(paymentLine));
  }

  if (
    order.subscription &&
    order.subscription.status === 'active' &&
    order.subscription.frequency !== 'on_demand'
  ) {
    blocks.push(
      paragraph(
        `Abonnementet ditt fortsetter. Neste henting settes opp automatisk, og du finner datoen på Min side: ${baseUrl(options)}/dashboard`
      )
    );
  }

  blocks.push(button('Se bestillingen', orderUrl(order, options)), closing());

  return finishCustomer(
    `Tøyet ditt er levert – bestilling #${order.order_number}`,
    'Tøyet ditt er levert',
    blocks,
    options
  );
}

// ─── Evaluation request ─────────────────────────────────────────────────────

/**
 * Sent by the evaluation-requests cron the day after delivery, to completed
 * orders that are not evaluated yet. One job: get the first answer. The first
 * question of the form is shown as link buttons — each opens
 * /evaluering/<order id>?satisfaction=<n> with that score selected; nothing is
 * saved until the customer sends the form (mail scanners follow links, so a
 * click must never store an answer). `fullEvaluation` = the customer still
 * gets the first-time questions (about 2 minutes), otherwise the short form
 * (under one minute). Deliberately no «Se bestillingen» button.
 */
export function buildEvaluationRequestEmail(
  order: OrderForCustomerEmail,
  fullEvaluation: boolean,
  options: CustomerEmailOptions
): CustomerEmail {
  const question = SATISFACTION_QUESTION;
  const scores = Array.from({ length: question.to - question.from + 1 }, (_, i) => question.from + i);

  const blocks: Block[] = [
    greeting(order),
    paragraph(
      `Tøyet fra bestilling #${order.order_number} ble levert ${formatLongDate(order.delivery_date)}. Vi vil gjerne høre hvordan det gikk.`
    ),
    paragraph(question.label, true),
    scale(
      scores.map((score) => ({
        label: String(score),
        url: `${baseUrl(options)}${evaluationPath(order.id, score)}`,
      })),
      question.lowLabel,
      question.highLabel
    ),
    paragraph(
      fullEvaluation
        ? 'Trykk på et tall, så åpnes resten av spørsmålene. Det tar ca. 2 minutter, og svarene dine hjelper oss å sette riktig pris og gjøre tjenesten bedre.'
        : 'Trykk på et tall, så åpnes resten av spørsmålene. Det tar under ett minutt, og svarene dine hjelper oss å gjøre tjenesten bedre.'
    ),
    closing(),
  ];

  return finishCustomer(
    `Hvordan var vasken? – bestilling #${order.order_number}`,
    'Hvordan var vasken?',
    blocks,
    options
  );
}

// ─── #25 Laundry picked up ──────────────────────────────────────────────────

/** "lørdag 24. oktober kl. 14:32" (Oslo time) from an ISO timestamp. */
function formatPickupMoment(iso: string): string {
  const at = new Date(iso);
  const day = new Intl.DateTimeFormat('nb-NO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Oslo',
  }).format(at);
  const time = new Intl.DateTimeFormat('nb-NO', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Europe/Oslo',
  }).format(at);
  return `${day} kl. ${time}`;
}

/**
 * Sent when the laundry leaves the customer's door (cleaner's «Jeg har hentet
 * tøyet» or the admin fallback). Receipt of custody: who has it, what happens
 * next. Deliberately NO delivery
 * date or deadline — no turnaround promises (CLAUDE.md). `showPickupTime` is
 * false for the admin fallback, whose timestamp is when the admin clicked,
 * not when the bags were collected.
 */
export function buildOrderPickedUpEmail(
  order: OrderForCustomerEmail,
  details: { showPickupTime: boolean },
  options: CustomerEmailOptions
): CustomerEmail {
  // The cleaner's whole display name (plan amendment: not just the first word).
  const cleanerName = order.cleaner?.display_name.trim();
  const who = cleanerName ? `${cleanerName}, renseren din,` : 'Renseren din';
  const when =
    details.showPickupTime && order.picked_up_at ? formatPickupMoment(order.picked_up_at) : null;

  const blocks: Block[] = [
    greeting(order),
    paragraph(when ? `${who} hentet tøyet ditt ${when}.` : `${who} har hentet tøyet ditt.`),
    heading('Hva skjer nå'),
    paragraph(
      'Nå skal tøyet vaskes. Du får en e-post når prisen er satt, og en ny når tøyet er levert.'
    ),
    button('Se bestillingen', orderUrl(order, options)),
    closing(),
  ];

  return finishCustomer(
    `Tøyet ditt er hentet – bestilling #${order.order_number}`,
    'Tøyet ditt er hentet',
    blocks,
    options
  );
}

// ─── #24 Pickup reminder ────────────────────────────────────────────────────

/**
 * Sent by the pickup-reminders cron the evening before the pickup date, to
 * orders in pickup_scheduled. One job: get the bag ready. Repeats the address
 * and the customer's own instructions so an error is spotted while the order
 * page still accepts changes (address, instructions, a later date).
 * Cancellation is deliberately not offered: the app refuses it less than 24
 * hours before pickup. Never mentions a subscription.
 */
export function buildPickupReminderEmail(
  order: OrderForCustomerEmail,
  options: CustomerEmailOptions
): CustomerEmail {
  const pickupDate = formatLongDate(order.scheduled_date);
  const cleanerName = order.cleaner?.display_name.trim() || null;
  const addressNote = order.special_instructions_address?.trim() || null;
  const washNote = order.special_instructions?.trim() || null;

  const pickupRows = [
    { label: 'Dato', value: pickupDate },
    { label: 'Tid', value: `kl. ${PICKUP_TIME_RANGE.start}–${PICKUP_TIME_RANGE.end}` },
    { label: 'Adresse', value: `${order.street}, ${order.postal_code} ${order.city}` },
  ];
  if (cleanerName) {
    pickupRows.push({ label: 'Renser', value: cleanerName });
  }

  const blocks: Block[] = [
    greeting(order),
    paragraph(
      `${cleanerName ?? 'Vi'} henter tøyet ditt i morgen, ${pickupDate}, mellom kl. ${PICKUP_TIME_RANGE.start} og ${PICKUP_TIME_RANGE.end}. Sett posen klar før kl. ${PICKUP_TIME_RANGE.start}.`
    ),
    heading('Henting'),
    rows(pickupRows),
    heading('Dine beskjeder'),
  ];

  if (addressNote) {
    blocks.push(paragraph(`Henteinstruksjoner: ${addressNote}`));
  }
  if (washNote) {
    blocks.push(paragraph(`Vaskeinstruksjoner: ${washNote}`));
  }
  if (!addressNote && !washNote) {
    blocks.push(paragraph('Du har ikke lagt inn noen beskjeder til renseren.'));
  }

  blocks.push(
    paragraph(WASH_RULE_CUSTOMER_TEXT),
    paragraph(
      'Stemmer ikke noe? Du kan fortsatt endre adresse og beskjeder på bestillingssiden.'
    ),
    button('Se eller endre bestillingen', orderUrl(order, options)),
    closing()
  );

  return finishCustomer(
    'Vi henter tøyet ditt i morgen – sett posen klar',
    'Vi henter tøyet ditt i morgen',
    blocks,
    options
  );
}

// ─── #29 Order cancelled / new pickup date ──────────────────────────────────

export interface OrderCancelledDetails {
  /**
   * Pickup date (YYYY-MM-DD) of the subscription's next not-yet-picked-up
   * order, or null. Only read for an order of an active recurring subscription.
   */
  nextPickupDate: string | null;
}

/**
 * Sent when an order is cancelled before pickup — by the customer
 * (cancelOrderAction) or by an admin (cancelOrderAdminAction). The admin's
 * required reason is stored in cancellation_reason and shown; a customer
 * cannot enter one, so a non-empty reason means NooraCare cancelled.
 *
 * "Ingenting er trukket … du blir ikke belastet" is true for every order
 * that can be cancelled: a charge is only created once an order is marked
 * ready (in_cleaning → ready_for_delivery), and only pending_assignment /
 * pickup_scheduled orders can be cancelled. The Vipps AGREEMENT is
 * deliberately not mentioned: for a one-time order it is stopped silently
 * right after the cancel write (stopVippsAgreementForOneTimeOrder), and a
 * failed stop is only logged, so neither "stopped" nor "still active" is safe
 * to say.
 */
export function buildOrderCancelledEmail(
  order: OrderForCustomerEmail,
  details: OrderCancelledDetails,
  options: CustomerEmailOptions
): CustomerEmail {
  const reason = order.cancellation_reason?.trim() || null;
  const subscription =
    order.subscription && order.subscription.frequency !== 'on_demand' ? order.subscription : null;

  const blocks: Block[] = [
    greeting(order),
    paragraph(
      reason
        ? `Vi har kansellert bestilling #${order.order_number}. Tøyet blir ikke hentet.`
        : `Vi bekrefter at bestilling #${order.order_number} er kansellert. Tøyet blir ikke hentet.`
    ),
  ];

  if (reason) {
    blocks.push(paragraph(`Årsak: ${reason}`));
  }

  blocks.push(
    heading('Kansellert henting'),
    rows([
      { label: 'Dato', value: formatLongDate(order.scheduled_date) },
      { label: 'Adresse', value: `${order.street}, ${order.postal_code} ${order.city}` },
    ]),
    heading('Betaling'),
    paragraph('Ingenting er trukket for denne bestillingen, og du blir ikke belastet for den.')
  );

  if (subscription?.status === 'active') {
    blocks.push(
      heading('Abonnement'),
      paragraph(
        details.nextPickupDate
          ? `Abonnementet ditt fortsetter. Neste henting er ${formatLongDate(details.nextPickupDate)}.`
          : 'Abonnementet ditt fortsetter. Neste henting settes opp automatisk, og du finner den på Min side.'
      )
    );
  } else if (subscription?.status === 'cancelled' || subscription?.status === 'expired') {
    blocks.push(
      heading('Abonnement'),
      paragraph('Abonnementet ditt er sagt opp, så det settes ikke opp flere hentinger.')
    );
  }

  blocks.push(button('Se bestillingen', orderUrl(order, options)), closing());

  return finishCustomer(
    `Bestilling #${order.order_number} er kansellert`,
    'Bestillingen er kansellert',
    blocks,
    options
  );
}

export interface PickupDateChange {
  /** orders.scheduled_date before the change (YYYY-MM-DD). The order passed to the builder already carries the new date. */
  previousPickupDate: string;
}

/**
 * Sent when an admin changes the pickup date of a not-yet-picked-up order
 * (customers cannot move it themselves): old date → new date, with the
 * address and the pickup instructions, so the customer has it in writing.
 * The customer did not do this, so the wording says "vi" and invites a reply.
 */
export function buildPickupRescheduledEmail(
  order: OrderForCustomerEmail,
  change: PickupDateChange,
  options: CustomerEmailOptions
): CustomerEmail {
  const newDate = formatLongDate(order.scheduled_date);

  const blocks: Block[] = [
    greeting(order),
    paragraph(`Vi har endret hentedatoen for bestilling #${order.order_number}.`),
    heading('Henting'),
    rows([
      { label: 'Ny dato', value: newDate, strong: true },
      { label: 'Tidligere dato', value: formatLongDate(change.previousPickupDate) },
      { label: 'Adresse', value: `${order.street}, ${order.postal_code} ${order.city}` },
    ]),
  ];

  const instructions = order.special_instructions_address?.trim();
  if (instructions) {
    blocks.push(paragraph(`Henteinstruksjoner: ${instructions}`));
  }

  blocks.push(
    paragraph('Passer ikke den nye datoen? Gi oss beskjed ved å svare på denne e-posten.'),
    button('Se bestillingen', orderUrl(order, options)),
    closing()
  );

  return finishCustomer(
    `Ny hentedato for bestilling #${order.order_number}: ${newDate}`,
    'Ny hentedato',
    blocks,
    options
  );
}

// ─── New estimated delivery date ────────────────────────────────────────────

export interface DeliveryDateChange {
  /** orders.delivery_date before the change (YYYY-MM-DD). */
  previousDate: string;
  /** The estimated delivery date the cleaner set (YYYY-MM-DD). */
  newDate: string;
}

/**
 * «Ny estimert levering» — sent when the cleaner sets a new estimated
 * delivery date between pickup and delivery (updateDeliveryDateAction). Old
 * estimate → new estimate, the delivery window (the same hours as the pickup
 * window) and the address. The date is an ESTIMATE and the copy says so — it
 * must never read as a promised delivery date (CLAUDE.md: no turnaround
 * promises). The cleaner gives no reason, so none is shown.
 */
export function buildDeliveryDateChangedEmail(
  order: OrderForCustomerEmail,
  change: DeliveryDateChange,
  options: CustomerEmailOptions
): CustomerEmail {
  const newDate = formatLongDate(change.newDate);
  const cleanerName = order.cleaner?.display_name.trim();
  const who = cleanerName ? `${cleanerName}, renseren din,` : 'Renseren din';

  const blocks: Block[] = [
    greeting(order),
    paragraph(
      `${who} har satt en ny estimert leveringsdato for bestilling #${order.order_number}.`
    ),
    heading('Levering'),
    rows([
      { label: 'Ny estimert levering', value: newDate, strong: true },
      { label: 'Tidligere estimat', value: formatLongDate(change.previousDate) },
      { label: 'Tid', value: `kl. ${PICKUP_TIME_RANGE.start}–${PICKUP_TIME_RANGE.end}` },
      { label: 'Adresse', value: `${order.street}, ${order.postal_code} ${order.city}` },
    ]),
    paragraph('Datoen er et estimat og ikke en garantert leveringsdato.'),
    button('Se bestillingen', orderUrl(order, options)),
    closing(),
  ];

  return finishCustomer(
    `Ny estimert levering for bestilling #${order.order_number}: ${newDate}`,
    'Ny estimert levering',
    blocks,
    options
  );
}

// ─── #30 Cleaner confirmed ──────────────────────────────────────────────────

/**
 * Sent when a cleaner takes an order from «Ledige oppdrag», or an admin
 * assigns one to an order that was waiting (pending_assignment →
 * pickup_scheduled). Names the cleaner and repeats the pickup date and the
 * address. The pickup itself was already confirmed, so this announces the
 * cleaner, not the date. The copy stands on its own — it never refers back to
 * an earlier e-mail — because the customer gets it again when a cleaner gave
 * the order back and another one takes it.
 */
export function buildCleanerConfirmedEmail(
  order: OrderForCustomerEmail,
  cleanerDisplayName: string,
  options: CustomerEmailOptions
): CustomerEmail {
  const pickupDate = formatLongDate(order.scheduled_date);
  // The whole display name the cleaner chose to show customers (plan amendment:
  // not just the first word). Never the cleaner's legal name.
  const cleanerName = cleanerDisplayName.trim();

  const pickupRows: Row[] = [
    { label: 'Dato', value: pickupDate },
    { label: 'Adresse', value: `${order.street}, ${order.postal_code} ${order.city}` },
  ];
  if (cleanerName) {
    pickupRows.push({ label: 'Renser', value: cleanerName });
  }

  const blocks: Block[] = [
    greeting(order),
    paragraph(
      cleanerName
        ? `Renseren din er på plass. ${cleanerName}, en godkjent renser i området, henter tøyet ditt ${pickupDate}.`
        : `Renseren din er på plass. En godkjent renser i området henter tøyet ditt ${pickupDate}.`
    ),
    heading('Henting'),
    rows(pickupRows),
    paragraph('Du trenger ikke gjøre noe mer.'),
    button('Se bestillingen', orderUrl(order, options)),
    closing(),
  ];

  return finishCustomer(
    `Renseren din er på plass – henting ${pickupDate} (bestilling #${order.order_number})`,
    'Renseren din er på plass',
    blocks,
    options
  );
}

// ─── Cleaner withdrew ───────────────────────────────────────────────────────

/**
 * Sent when the cleaner who had taken the order gives it back before pickup.
 * The order itself is unchanged: same date, same address. No deadline and no
 * promise that another cleaner will take it.
 */
export function buildCleanerWithdrewEmail(
  order: OrderForCustomerEmail,
  options: CustomerEmailOptions
): CustomerEmail {
  const pickupDate = formatLongDate(order.scheduled_date);

  const blocks: Block[] = [
    greeting(order),
    paragraph(
      `Renseren som skulle hente tøyet ditt ${pickupDate}, kan dessverre ikke ta oppdraget likevel.`
    ),
    paragraph(
      'Bestillingen din står som før. Oppdraget er sendt til de andre godkjente renserne i området, og du får en e-post så snart en ny renser har tatt det. Du trenger ikke gjøre noe.'
    ),
    heading('Henting'),
    rows([
      { label: 'Dato', value: pickupDate },
      { label: 'Adresse', value: `${order.street}, ${order.postal_code} ${order.city}` },
    ]),
    paragraph('Hvis ingen renser kan ta oppdraget på denne datoen, tar vi kontakt med deg.'),
    button('Se bestillingen', orderUrl(order, options)),
    closing(),
  ];

  return finishCustomer(
    `Renseren kan ikke ta oppdraget – bestilling #${order.order_number}`,
    'Renseren kan ikke ta oppdraget',
    blocks,
    options
  );
}
