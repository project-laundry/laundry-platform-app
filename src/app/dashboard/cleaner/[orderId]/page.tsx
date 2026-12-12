import { redirect, notFound } from 'next/navigation';
import { AppHeader, BackLink } from '@/components/layout/AppHeader';
import { Check, Info } from 'lucide-react';
import { requireViewer } from '@/lib/auth/view-as';
import { getCleanerByUserId } from '@/lib/database/cleaners';
import { getOrderByIdAndCleanerId } from '@/lib/database/orders';
import { getOrderEvents } from '@/lib/database/order-events';
import { getPaymentsByOrderId } from '@/lib/database/payments';
import { hasLivePayment } from '@/lib/utils/payment-status';
import { OrderTimeline } from '@/components/orders/OrderTimeline';
import { PickupStep } from './PickupStep';
import { CountStep } from './CountStep';
import { AwaitingApprovalStep } from './AwaitingApprovalStep';
import { PriceDeclinedStep } from './PriceDeclinedStep';
import { StartWashStep } from './StartWashStep';
import { WashingStep } from './WashingStep';
import { DryingStep } from './DryingStep';
import { IroningStep } from './IroningStep';
import { DeliverStep } from './DeliverStep';
import { DeliveryDateRow } from './DeliveryDateRow';
import { DamageReportsCard } from './DamageReportsCard';
import { getDamageReportViews } from '@/lib/database/damage-reports';
import type { OrderDoor } from './step-ui';
import {
  IRONING_OFFERED,
  formatKr,
  formatKrExact,
  isIroningGroupOffered,
} from '@/lib/config/pricing';
import { monthKeyInOslo, monthLabel, payoutDueDate } from '@/lib/utils/payout';
import { getPickupTimeRangeLabel } from '@/lib/config/pickup-times';
import { deliveryCleanerText } from '@/lib/config/delivery';
import { latestPriceDeclineMessage } from '@/lib/config/price-approval';
import { buildSingleDestinationUrl } from '@/lib/utils/route';
import { todayInOslo } from '@/lib/utils/date';
import { deliveryEstimateRange } from '@/lib/config/order-timing';
import { DELIVERY_DATE_EDITABLE_STATUSES, PRE_WASH_STATUSES } from '@/lib/utils/order-status';
import type { CustomerEstimate, OrderStatus } from '@/types/database';

interface OrderDetailsPageProps {
  params: Promise<{ orderId: string }>;
}

// Status display configuration — badge tints per brandbook §4.
const STATUS_CONFIG: Record<OrderStatus, { label: string; className: string }> = {
  pending_assignment: { label: 'Venter på tildeling', className: 'bg-amber-50 text-amber-800' },
  pickup_scheduled: { label: 'Skal hentes', className: 'bg-nordic-blue/10 text-nordic-blue' },
  picked_up: { label: 'Hentet', className: 'bg-nordic-blue/10 text-nordic-blue' },
  awaiting_price_approval: { label: 'Venter på kunden', className: 'bg-amber-50 text-amber-800' },
  price_declined: { label: 'Pris avslått', className: 'bg-amber-50 text-amber-800' },
  ready_to_wash: { label: 'Klar til vask', className: 'bg-nordic-blue/10 text-nordic-blue' },
  in_cleaning: { label: 'Vaskes', className: 'bg-nordic-blue/10 text-nordic-blue' },
  in_drying: { label: 'Tørkes', className: 'bg-nordic-blue/10 text-nordic-blue' },
  in_ironing: { label: 'Strykes', className: 'bg-nordic-blue/10 text-nordic-blue' },
  ready_for_delivery: { label: 'Klar til levering', className: 'bg-sea-green/10 text-sea-green' },
  out_for_delivery: { label: 'Leveres', className: 'bg-sea-green/10 text-sea-green' },
  completed: { label: 'Fullført', className: 'bg-cream-dark/60 text-medium-gray' },
  cancelled: { label: 'Kansellert', className: 'bg-red-50 text-red-700' },
};

// The cleaner's journey: pick up, count, wash (then dry, and iron), deliver.
// out_for_delivery belongs to the (dormant) driver flow — an old order in it
// shows its place in the journey but has no button.
const JOURNEY = ['Hent', 'Tell opp', 'Vask', 'Lever'];
const JOURNEY_POSITION: Partial<Record<OrderStatus, number>> = {
  pickup_scheduled: 0,
  picked_up: 1,
  awaiting_price_approval: 1,
  price_declined: 1,
  ready_to_wash: 2,
  in_cleaning: 2,
  in_drying: 2,
  in_ironing: 2,
  ready_for_delivery: 3,
  out_for_delivery: 3,
  completed: 4,
};

const CARD =
  'rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur';

// Format date for display
function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString('no-NO', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

/** '3 poser klær, 1 sett sengetøy' — what the customer said at checkout. */
function estimateSummary(estimate: CustomerEstimate): string {
  const parts: string[] = [];
  if (estimate.bags > 0) parts.push(`${estimate.bags} ${estimate.bags === 1 ? 'pose' : 'poser'} klær`);
  if (estimate.bedding_sets > 0) parts.push(`${estimate.bedding_sets} sett sengetøy`);
  if (isIroningGroupOffered('everyday') && estimate.iron_everyday_items > 0) {
    parts.push(`${estimate.iron_everyday_items} vanlige plagg til stryking`);
  }
  if (isIroningGroupOffered('shirts_dresses') && estimate.iron_formal_items > 0) {
    parts.push(`${estimate.iron_formal_items} skjorter/kjoler til stryking`);
  }
  if (isIroningGroupOffered('bedding') && estimate.iron_bedding && estimate.bedding_sets > 0) {
    parts.push('stryking av sengetøy');
  }
  return parts.join(', ');
}

/** One label/value line in the «Om ordren» card. */
function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-5 py-3">
      <dt className="shrink-0 text-sm text-medium-gray">{label}</dt>
      <dd className="min-w-0 text-right text-dark-gray">{children}</dd>
    </div>
  );
}


export default async function OrderDetailsPage({ params }: OrderDetailsPageProps) {
  const { orderId } = await params;

  // Cleaners only (or an admin viewing one, see lib/auth/view-as.ts)
  const viewer = await requireViewer(['cleaner']);

  // Get cleaner profile
  const cleaner = await getCleanerByUserId(viewer.userId);
  if (!cleaner) {
    redirect('/bli-renser/business');
  }

  // Get order details
  const order = await getOrderByIdAndCleanerId(orderId, cleaner.id);
  if (!order) {
    notFound();
  }

  const statusConfig = STATUS_CONFIG[order.status];
  const customerName = order.customer.user.full_name;
  const customerFirstName = customerName.split(' ')[0];
  const journeyPosition = JOURNEY_POSITION[order.status];
  // While the laundry is being dried or ironed the third segment says so.
  const washSegmentLabel =
    order.status === 'in_drying' ? 'Tørk' : order.status === 'in_ironing' ? 'Stryk' : 'Vask';
  const journeyLabels = JOURNEY.map((label, index) => (index === 2 ? washSegmentLabel : label));
  const isActive = order.status !== 'completed' && order.status !== 'cancelled';

  // From pickup until delivery the cleaner can set a new estimated delivery
  // date (updateDeliveryDateAction). Not in «Se som»: the action runs on the
  // real session, so an admin's save would only fail.
  const deliveryRange = deliveryEstimateRange(order.scheduled_date);
  const canChangeDeliveryDate =
    !viewer.viewAs &&
    DELIVERY_DATE_EDITABLE_STATUSES.includes(order.status) &&
    deliveryRange.min <= deliveryRange.max;

  // The cleaner runs pickup and delivery, so they need the customer's door
  // while the order is active — hidden once it is completed or cancelled.
  const customerPhone = order.customer.user.phone || null;
  const mapsUrl =
    order.latitude !== null && order.longitude !== null
      ? buildSingleDestinationUrl({ latitude: order.latitude, longitude: order.longitude })
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${order.street}, ${order.postal_code} ${order.city}`
        )}`;
  const door: OrderDoor = {
    street: order.street,
    postalCode: order.postal_code,
    city: order.city,
    instructions: order.special_instructions_address || null,
    mapsUrl,
    phone: customerPhone,
  };
  // The pickup and delivery steps show the door themselves; everywhere else
  // an active order lists it under «Om ordren».
  const doorInDetails =
    isActive && order.status !== 'pickup_scheduled' && order.status !== 'ready_for_delivery';
  // The start-wash and washing steps show the customer's wash note themselves.
  const washNoteInStep = order.status === 'ready_to_wash' || order.status === 'in_cleaning';

  const needsIroning = IRONING_OFFERED && order.needs_ironing;
  // The count step's ironing counter starts at what the customer ordered.
  const orderedIroningSets =
    needsIroning && order.customer_estimate?.iron_bedding ? order.customer_estimate.bedding_sets : 0;
  // After the count: the sets the cleaner counted (a counted 0 is stored as null).
  const ironedBeddingSets = order.ironing_details?.bedding ?? 0;

  // The count sets the price, so the count and the price are listed from then on.
  const counted = order.wash_loads > 0;

  // After «Bekreft og belast» the charge can fail at Vipps: the order still
  // moves on, but the cleaner must not be told the customer paid. Only orders
  // that should carry a charge are checked (0-total promo orders never do).
  const chargeExpected =
    (order.status === 'ready_for_delivery' || order.status === 'out_for_delivery') &&
    order.total_cost_ore !== null &&
    order.total_cost_ore > 0;
  const payments = chargeExpected ? await getPaymentsByOrderId(order.id) : [];
  const chargeFailed = chargeExpected && !hasLivePayment(payments);

  // The feed starts being useful once the laundry is picked up.
  const showHistory = order.status !== 'pickup_scheduled';
  const events = showHistory ? await getOrderEvents(order.id) : null;

  // Damage the cleaner documents before the wash (addDamageReportAction):
  // open from pickup until «Start vask», read-only afterwards. Not editable in
  // «Se som»: the actions run on the real session, so an admin's save would
  // only fail. Nothing can exist before the pickup, so nothing is read then.
  const damageOpen = PRE_WASH_STATUSES.includes(order.status);
  const damageReports = showHistory ? await getDamageReportViews(order.id) : [];
  const showDamageCard = damageOpen || (damageReports !== null && damageReports.length > 0);

  // A completed order is paid out with the month it was completed in.
  const payoutDue = order.completed_at
    ? payoutDueDate(monthKeyInOslo(new Date(order.completed_at)))
    : null;

  // The one thing to do now — ONE step component per status. A status without
  // a case has no button for the cleaner.
  let step: React.ReactNode = null;
  switch (order.status) {
    case 'pickup_scheduled':
      step = (
        <PickupStep
          orderId={order.id}
          orderNumber={order.order_number}
          customerFirstName={customerFirstName}
          door={door}
          pickupWhen={`${formatDate(order.scheduled_date)} · kl. ${getPickupTimeRangeLabel()}`}
          pickupDue={order.scheduled_date <= todayInOslo()}
        />
      );
      break;
    case 'picked_up':
      step = (
        <CountStep
          orderId={order.id}
          needsIroning={needsIroning}
          initialIronedBeddingSets={orderedIroningSets}
          promo={order.promo}
          estimatedTotalOre={order.customer_estimate?.estimated_total_ore ?? null}
        />
      );
      break;
    case 'awaiting_price_approval':
      step = (
        <AwaitingApprovalStep
          washLoads={order.wash_loads}
          ironedBeddingSets={ironedBeddingSets}
          totalCostOre={order.total_cost_ore}
          note={order.pricing_notes}
          customerPhone={customerPhone}
        />
      );
      break;
    case 'price_declined':
      step = (
        <PriceDeclinedStep
          orderId={order.id}
          customerMessage={latestPriceDeclineMessage(events)}
          customerPhone={customerPhone}
          needsIroning={needsIroning}
          initialIronedBeddingSets={ironedBeddingSets}
          initialWashLoads={order.wash_loads}
          promo={order.promo}
          estimatedTotalOre={order.customer_estimate?.estimated_total_ore ?? null}
        />
      );
      break;
    case 'ready_to_wash':
      step = (
        <StartWashStep
          orderId={order.id}
          washLoads={order.wash_loads}
          ironedBeddingSets={ironedBeddingSets}
          washInstructions={order.special_instructions || null}
        />
      );
      break;
    case 'in_cleaning':
      step = (
        <WashingStep
          orderId={order.id}
          washLoads={order.wash_loads}
          washInstructions={order.special_instructions || null}
        />
      );
      break;
    case 'in_drying':
      step = (
        <DryingStep
          orderId={order.id}
          hasDryer={cleaner.has_dryer}
          needsIroning={needsIroning}
          ironedBeddingSets={ironedBeddingSets}
          totalCostOre={order.total_cost_ore}
        />
      );
      break;
    case 'in_ironing':
      step = (
        <IroningStep
          orderId={order.id}
          ironedBeddingSets={ironedBeddingSets}
          totalCostOre={order.total_cost_ore}
        />
      );
      break;
    case 'ready_for_delivery':
      step = (
        <DeliverStep
          orderId={order.id}
          customerFirstName={customerFirstName}
          door={door}
          delivery={{
            ifAbsent: order.delivery_if_absent,
            instructions: order.delivery_instructions,
          }}
          totalCostOre={order.total_cost_ore}
          chargeFailed={chargeFailed}
          returnedUnwashed={order.returned_unwashed}
        />
      );
      break;
    default:
      break;
  }

  return (
    <div className="min-h-screen bg-cream text-dark-gray">
      {/* Atmospheric backdrop — soft sea-green wash over warm cream. */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            'radial-gradient(120% 80% at 50% -10%, hsl(var(--sea-green) / 0.16), transparent 60%), radial-gradient(90% 60% at 110% 10%, hsl(var(--nordic-blue) / 0.10), transparent 55%)',
        }}
      />

      {/* Header */}
      <AppHeader
        right={
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate font-serif text-lg font-semibold text-dark-gray">
              Ordre #{order.order_number}
            </h1>
            <span
              className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${statusConfig.className}`}
            >
              {statusConfig.label}
            </span>
          </div>
        }
      />

      {/* Main Content */}
      <main className="mx-auto max-w-2xl space-y-4 px-5 pb-16 pt-6 animate-in fade-in slide-in-from-bottom-3 duration-500">
        <BackLink href="/dashboard/cleaner" />

        {/* Where the order is on its way from pickup to delivery */}
        {journeyPosition !== undefined && (
          <ol className="grid grid-cols-4 gap-2">
            {journeyLabels.map((label, index) => {
              const done = index < journeyPosition;
              const current = index === journeyPosition;
              return (
                <li
                  key={label}
                  aria-current={current ? 'step' : undefined}
                  className={`text-sm ${
                    current ? 'font-medium text-dark-gray' : 'text-medium-gray'
                  }`}
                >
                  <span
                    aria-hidden
                    className={`mb-1.5 block h-1.5 rounded-full ${
                      done || current ? 'bg-sea-green' : 'bg-cream-dark'
                    }`}
                  />
                  <span className="inline-flex items-center gap-1">
                    {done && <Check className="size-3.5 text-sea-green" />}
                    {label}
                    {done && <span className="sr-only"> (ferdig)</span>}
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        {/* The one thing to do now */}
        {step}
        {showDamageCard && (
          <DamageReportsCard
            orderId={order.id}
            reports={damageReports}
            editable={damageOpen && !viewer.viewAs}
          />
        )}

        {order.status === 'out_for_delivery' && (
          <div className="flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-medium-gray">
            <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
            <p>Tøyet er på vei til kunden.</p>
          </div>
        )}

        {order.status === 'completed' && (
          <section className={CARD}>
            <h2 className="font-serif text-2xl font-semibold text-dark-gray">Oppdraget er fullført</h2>
            {order.returned_unwashed ? (
              <p className="mt-1 text-medium-gray">
                Tøyet ble levert tilbake uvasket. Oppdraget gir ingen utbetaling.
              </p>
            ) : (
              order.cleaner_payout_ore !== null &&
              payoutDue && (
                <p className="mt-1 text-medium-gray">
                  Du får{' '}
                  <span className="font-semibold tabular-nums text-dark-gray">
                    {formatKrExact(order.cleaner_payout_ore)}
                  </span>{' '}
                  for dette oppdraget, utbetalt innen {Number(payoutDue.slice(8, 10))}.{' '}
                  {monthLabel(payoutDue.slice(0, 7))}.
                </p>
              )
            )}
          </section>
        )}

        {order.status === 'cancelled' && (
          <div className="rounded-3xl border border-cream-dark/80 bg-cream/70 px-5 py-6 text-center text-medium-gray">
            Denne ordren er kansellert.
          </div>
        )}

        {/* Everything else there is to know, as one quiet list */}
        <section className="overflow-hidden rounded-3xl border border-cream-dark/80 bg-warm-white/80 shadow-[var(--shadow-card)] backdrop-blur">
          <h2 className="px-5 pt-5 font-serif text-lg font-semibold text-dark-gray">Om ordren</h2>
          <dl className="mt-2 divide-y divide-cream-dark/60">
            <DetailRow label="Kunde">{customerName}</DetailRow>
            {doorInDetails && (
              <DetailRow label="Adresse">
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-nordic-blue underline-offset-2 hover:underline"
                >
                  {order.street}, {order.postal_code} {order.city}
                </a>
              </DetailRow>
            )}
            {doorInDetails && customerPhone && (
              <DetailRow label="Telefon">
                <a
                  href={`tel:${customerPhone.replace(/\s/g, '')}`}
                  className="font-medium tabular-nums text-nordic-blue underline-offset-2 hover:underline"
                >
                  {customerPhone}
                </a>
              </DetailRow>
            )}
            {doorInDetails && order.special_instructions_address && (
              <DetailRow label="Ved døren">
                <span className="whitespace-pre-line">{order.special_instructions_address}</span>
              </DetailRow>
            )}
            {/* The delivery step shows this itself */}
            {isActive && order.status !== 'ready_for_delivery' && order.delivery_if_absent && (
              <DetailRow label="Ved levering">
                {deliveryCleanerText(order.delivery_if_absent)}
                {order.delivery_instructions && (
                  <span className="block whitespace-pre-line text-sm text-medium-gray">
                    {order.delivery_instructions}
                  </span>
                )}
              </DetailRow>
            )}
            <DetailRow label={order.status === 'pickup_scheduled' ? 'Henting' : 'Hentedato'}>
              <span className="tabular-nums">{formatDate(order.scheduled_date)}</span>
            </DetailRow>
            {canChangeDeliveryDate ? (
              <DeliveryDateRow
                orderId={order.id}
                deliveryDate={order.delivery_date}
                dateLabel={formatDate(order.delivery_date)}
                min={deliveryRange.min}
                max={deliveryRange.max}
              />
            ) : (
              <DetailRow label="Estimert levering">
                <span className="tabular-nums">{formatDate(order.delivery_date)}</span>
              </DetailRow>
            )}
            {order.subscription && (
              <DetailRow label="Fast henting">
                {order.subscription.frequency === 'weekly' && 'Ukentlig'}
                {order.subscription.frequency === 'biweekly' && 'Annenhver uke'}
                {order.subscription.frequency === 'monthly' && 'Månedlig'}
              </DetailRow>
            )}
            {order.customer_estimate && (
              <DetailRow label="Kunden oppga">
                {estimateSummary(order.customer_estimate)}
                <span className="block text-sm tabular-nums text-medium-gray">
                  anslått til ca. {formatKr(order.customer_estimate.estimated_total_ore)}
                </span>
              </DetailRow>
            )}
            {needsIroning && <DetailRow label="Stryking">Sengetøyet skal strykes</DetailRow>}
            {order.special_instructions && !washNoteInStep && (
              <DetailRow label="Fra kunden">
                <span className="whitespace-pre-line">{order.special_instructions}</span>
              </DetailRow>
            )}
            {counted && (
              <>
                <DetailRow label="Antall vask">
                  <span className="tabular-nums">{order.wash_loads}</span>
                </DetailRow>
                {ironedBeddingSets > 0 && (
                  <DetailRow label="Sengetøysett til stryking">
                    <span className="tabular-nums">{ironedBeddingSets}</span>
                  </DetailRow>
                )}
                {order.total_cost_ore !== null && (
                  <DetailRow label="Kunden betaler">
                    <span className="tabular-nums">{formatKrExact(order.total_cost_ore)}</span>
                  </DetailRow>
                )}
                {order.cleaner_payout_ore !== null && (
                  <DetailRow label="Du får">
                    <span className="font-semibold tabular-nums">
                      {formatKrExact(order.cleaner_payout_ore)}
                    </span>
                  </DetailRow>
                )}
                {order.pricing_notes && (
                  <DetailRow label="Notat til kunden">
                    <span className="whitespace-pre-line">{order.pricing_notes}</span>
                  </DetailRow>
                )}
              </>
            )}
          </dl>
        </section>

        {showHistory && (
          <section className={CARD}>
            <h2 className="mb-3 font-serif text-lg font-semibold text-dark-gray">Historikk</h2>
            <OrderTimeline events={events} audience="cleaner" />
          </section>
        )}
      </main>
    </div>
  );
}
