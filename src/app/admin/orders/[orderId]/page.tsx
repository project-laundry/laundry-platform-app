import { notFound } from 'next/navigation';
import { BackLink } from '@/components/layout/AppHeader';
import { getAdminOrderById } from '@/lib/database/orders';
import { getPaymentsByOrderId } from '@/lib/database/payments';
import { getOrderEvents } from '@/lib/database/order-events';
import { OrderTimeline } from '@/components/orders/OrderTimeline';
import { getDamageReportViews } from '@/lib/database/damage-reports';
import { DamageReportList } from '@/components/orders/DamageReportList';
import { getAvailableCleanersForCity } from '@/lib/database/cleaners';
import { StatusBadge } from '@/components/dashboard/StatusBadge';
import {
  ADMIN_COUNT_STATUSES,
  ADMIN_PRICEABLE_STATUSES,
  CHARGED_STATUSES,
  PRE_PICKUP_STATUSES,
  TERMINAL_STATUSES,
  getOrderStatusLabel,
  getOrderStatusVariant,
} from '@/lib/utils/order-status';
import {
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_VARIANT,
  hasLivePayment,
} from '@/lib/utils/payment-status';
import { IRONING_OFFERED, formatKr, isIroningGroupOffered } from '@/lib/config/pricing';
import { AssignCleanerControl, type CleanerOption } from '../AssignCleanerControl';
import { OrderEditForm, type OrderEditability } from './OrderEditForm';
import { AdminLogisticsControl } from './AdminLogisticsControl';
import { RetryChargeControl } from './RetryChargeControl';
import { CancelOrderControl } from './CancelOrderControl';
import { PriceOverrideForm } from './PriceOverrideForm';
import { PriceDecisionControl } from './PriceDecisionControl';
import { AdminNotesForm } from './AdminNotesForm';
import { requireRole } from '@/lib/auth/require-role';
import { deliveryIfAbsentLabel } from '@/lib/config/delivery';
import { latestPriceDeclineMessage } from '@/lib/config/price-approval';

const cardClass =
  'rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur';

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('no-NO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default async function AdminOrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  await requireRole(['admin']);
  const { orderId } = await params;

  const order = await getAdminOrderById(orderId);
  if (!order) {
    notFound();
  }

  const [payments, events, damageReports] = await Promise.all([
    getPaymentsByOrderId(order.id),
    getOrderEvents(order.id),
    getDamageReportViews(order.id),
  ]);
  // «Belast på nytt»: the charge failed (at creation or later at Vipps) and
  // nothing replaced it. Same rule as retryChargeAction, which re-checks it.
  const canRetryCharge =
    CHARGED_STATUSES.includes(order.status) &&
    order.total_cost_ore !== null &&
    order.total_cost_ore > 0 &&
    !hasLivePayment(payments);
  // Count and price override: the sets-to-iron field is shown only when the
  // customer ordered bedding ironing. It starts at the stored count; on an
  // order that is not counted yet, at what the customer ordered (a saved 0 is
  // stored as null and must stay 0).
  const ironedBeddingSets =
    order.needs_ironing && isIroningGroupOffered('bedding')
      ? (order.ironing_details?.bedding ??
        (order.total_cost_ore === null && order.customer_estimate?.iron_bedding
          ? order.customer_estimate.bedding_sets
          : 0))
      : null;

  // The wash count on the cleaner's behalf (adminSubmitWashCountAction): right
  // after pickup, and again while a price above the estimate waits for the
  // customer or is declined.
  const canCount = ADMIN_COUNT_STATUSES.includes(order.status);
  // Price override: same gate as overrideOrderPriceAction, which re-checks it.
  // A delivered order stays priceable while it has a price and nothing is
  // charged (failed charge) — the admin corrects it, then «Belast på nytt».
  // Never for laundry that goes back unwashed: it has no price.
  const canOverridePrice =
    !order.returned_unwashed &&
    (ADMIN_PRICEABLE_STATUSES.includes(order.status) ||
      (order.status === 'completed' &&
        order.total_cost_ore !== null &&
        order.total_cost_ore > 0)) &&
    !hasLivePayment(payments);
  // What the customer wrote when declining the price with «Annet».
  const declineMessage =
    order.status === 'price_declined' ? latestPriceDeclineMessage(events) : null;
  const cancellable = PRE_PICKUP_STATUSES.includes(order.status);
  const priced = order.wash_loads > 0 && order.total_cost_ore !== null;

  const assignable = PRE_PICKUP_STATUSES.includes(order.status);
  const editability: OrderEditability = TERMINAL_STATUSES.includes(order.status)
    ? 'none'
    : assignable
      ? 'full'
      : 'partial';

  let cleaners: CleanerOption[] = [];
  if (assignable) {
    const available = await getAvailableCleanersForCity(order.city);
    cleaners = available.map((cleaner) => ({
      id: cleaner.id,
      display_name: cleaner.display_name,
    }));
  }

  return (
    <div className="mx-auto max-w-2xl animate-in fade-in slide-in-from-bottom-3 duration-500">
      <div className="mb-4">
        <BackLink href="/admin/orders" label="Ordre" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-serif text-4xl font-semibold leading-tight text-dark-gray">
          #{order.order_number}
        </h1>
        <StatusBadge variant={getOrderStatusVariant(order.status)}>
          {getOrderStatusLabel(order.status)}
        </StatusBadge>
      </div>

      <div className={`mt-6 ${cardClass}`}>
        <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">Kunde</h2>
        <p className="mt-2 text-dark-gray">{order.customer.user.full_name}</p>
        <p className="mt-0.5 text-sm text-medium-gray">
          {order.customer.user.phone} · {order.customer.user.email}
        </p>
      </div>

      <div className={`mt-4 ${cardClass}`}>
        <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">Renser</h2>
        <p className="mt-2 text-dark-gray">
          {order.cleaner ? order.cleaner.display_name : 'Ingen renser tildelt'}
        </p>
        {assignable && (
          <div className="mt-3">
            <AssignCleanerControl
              orderId={order.id}
              currentCleanerId={order.cleaner_id}
              cleaners={cleaners}
            />
          </div>
        )}
      </div>

      {(order.status === 'pickup_scheduled' ||
        order.status === 'ready_to_wash' ||
        order.status === 'in_cleaning' ||
        order.status === 'in_drying' ||
        order.status === 'in_ironing' ||
        order.status === 'ready_for_delivery') && (
        <div className={`mt-4 ${cardClass}`}>
          <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
            Henting og levering
          </h2>
          <div className="mt-2">
            <AdminLogisticsControl
              orderId={order.id}
              status={order.status}
              priced={priced}
              amountOre={order.total_cost_ore}
            />
          </div>
        </div>
      )}

      {(order.status === 'awaiting_price_approval' || order.status === 'price_declined') && (
        <div className={`mt-4 ${cardClass}`}>
          <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
            Prisgodkjenning
          </h2>
          <p className="mt-2 text-dark-gray">
            {order.status === 'awaiting_price_approval'
              ? 'Prisen er høyere enn kundens estimat og venter på svar fra kunden.'
              : 'Kunden har avslått prisen. Renseren skal telle opp på nytt eller levere tøyet tilbake uvasket.'}
          </p>
          {order.status === 'price_declined' && (
            <p className="mt-1 whitespace-pre-line text-sm text-medium-gray">
              {declineMessage
                ? `Kunden skriver: «${declineMessage}»`
                : 'Kundens beskjed kunne ikke hentes – se Tidslinje.'}
            </p>
          )}
          <div className="mt-3">
            <PriceDecisionControl
              orderId={order.id}
              canApprove={order.status === 'awaiting_price_approval'}
            />
          </div>
        </div>
      )}

      <div className={`mt-4 ${cardClass}`}>
        <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">Pris</h2>
        <p className="mt-2 text-dark-gray">
          {order.total_cost_ore !== null ? formatKr(order.total_cost_ore) : 'Ikke talt opp ennå'}
        </p>
        {order.returned_unwashed ? (
          <p className="mt-0.5 text-sm text-medium-gray">
            Tøyet leveres tilbake uvasket. Kunden betaler ingenting, og renseren får ingen utbetaling.
          </p>
        ) : (
          order.pricing_notes && (
            <p className="mt-0.5 text-sm text-medium-gray">{order.pricing_notes}</p>
          )
        )}
        <dl className="mt-3 space-y-1.5 text-sm">
          {order.customer_estimate && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-medium-gray">Kundens estimat</dt>
              <dd className="tabular-nums text-dark-gray">
                {formatKr(order.customer_estimate.estimated_total_ore)}
              </dd>
            </div>
          )}
          {order.actual_weight_kg !== null && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-medium-gray">Vekt</dt>
              <dd className="tabular-nums text-dark-gray">{order.actual_weight_kg} kg</dd>
            </div>
          )}
          {order.promo && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-medium-gray">Rabattkode {order.promo.code}</dt>
              <dd className="tabular-nums text-dark-gray">
                {order.promo.discount_ore !== undefined
                  ? `−${formatKr(order.promo.discount_ore)}`
                  : 'beregnes ved prising'}
              </dd>
            </div>
          )}
        </dl>
        {canCount && (
          <div className="mt-4 border-t border-cream-dark/60 pt-4">
            <p className="mb-3 text-sm text-medium-gray">
              {order.status === 'picked_up'
                ? 'Renseren har ikke talt opp vasken. Registrer opptellingen her hvis renseren ikke får gjort det. Er prisen ikke høyere enn kundens estimat, får kunden e-posten «Vasken er talt opp» og ordren blir klar til vask. Er den høyere, må kunden godkjenne den først.'
                : 'Registrer en ny opptelling her hvis opptellingen er feil eller kunden vil ha noe annet. Er den nye prisen ikke høyere enn kundens estimat, blir ordren klar til vask. Er den høyere, får kunden en ny e-post og må godkjenne den.'}
            </p>
            <PriceOverrideForm
              key="count"
              orderId={order.id}
              mode="count"
              initialWashLoads={order.wash_loads}
              initialNotes={order.status === 'picked_up' ? null : order.pricing_notes}
              ironedBeddingSets={ironedBeddingSets}
              promo={order.promo}
              estimatedTotalOre={order.customer_estimate?.estimated_total_ore ?? null}
            />
          </div>
        )}
        {canOverridePrice && (
          <div className="mt-4 border-t border-cream-dark/60 pt-4">
            <p className="mb-3 text-sm text-medium-gray">
              {CHARGED_STATUSES.includes(order.status)
                ? 'Overstyr prisen hvis opptellingen er feil. Kunden er ikke belastet ennå. Å lagre en ny pris belaster ikke kunden – trykk «Belast på nytt» under Betalinger etterpå.'
                : 'Overstyr prisen hvis opptellingen er feil. Kunden er ikke belastet ennå, og får ikke ny e-post om endringen.'}
            </p>
            <PriceOverrideForm
              key="override"
              orderId={order.id}
              mode="override"
              initialWashLoads={order.wash_loads}
              initialNotes={order.pricing_notes}
              ironedBeddingSets={ironedBeddingSets}
              promo={order.promo}
            />
          </div>
        )}
      </div>

      <div className={`mt-4 ${cardClass}`}>
        <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
          Detaljer
        </h2>
        <div className="mt-3">
          <OrderEditForm
            orderId={order.id}
            editability={editability}
            initial={{
              scheduled_date: order.scheduled_date,
              delivery_date: order.delivery_date,
              street: order.street,
              postal_code: order.postal_code,
            }}
          />
        </div>
      </div>

      <div className={`mt-4 ${cardClass}`}>
        <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
          Instruksjoner fra kunden
        </h2>
        <dl className="mt-2 space-y-1.5 text-sm">
          <div>
            <dt className="text-medium-gray">Henteinstruksjoner</dt>
            <dd className="text-dark-gray">{order.special_instructions_address || '—'}</dd>
          </div>
          <div>
            <dt className="text-medium-gray">Vaskeinstruksjoner</dt>
            <dd className="text-dark-gray">{order.special_instructions || '—'}</dd>
          </div>
          <div>
            <dt className="text-medium-gray">Hvis ikke hjemme ved levering</dt>
            <dd className="text-dark-gray">{deliveryIfAbsentLabel(order.delivery_if_absent)}</dd>
          </div>
          <div>
            <dt className="text-medium-gray">Beskjed om levering</dt>
            <dd className="whitespace-pre-line text-dark-gray">{order.delivery_instructions || '—'}</dd>
          </div>
          {IRONING_OFFERED && (
            <div>
              <dt className="text-medium-gray">Stryking</dt>
              <dd className="text-dark-gray">{order.needs_ironing ? 'Ja' : 'Nei'}</dd>
            </div>
          )}
          {order.customer_estimate && (
            <div>
              <dt className="text-medium-gray">Bestilling (kundens valg)</dt>
              <dd className="text-dark-gray">
                {order.customer_estimate.bags} poser · {order.customer_estimate.bedding_sets}{' '}
                sengetøysett
                {isIroningGroupOffered('everyday') &&
                  order.customer_estimate.iron_everyday_items > 0 &&
                  ` · ${order.customer_estimate.iron_everyday_items} hverdagsplagg strykes`}
                {isIroningGroupOffered('shirts_dresses') &&
                  order.customer_estimate.iron_formal_items > 0 &&
                  ` · ${order.customer_estimate.iron_formal_items} skjorter/kjoler strykes`}
                {isIroningGroupOffered('bedding') &&
                  order.customer_estimate.iron_bedding &&
                  ' · sengetøy strykes'}
              </dd>
            </div>
          )}
        </dl>
      </div>

      {(damageReports === null || damageReports.length > 0) && (
        <div className={`mt-4 ${cardClass}`}>
          <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
            Skader dokumentert før vask
          </h2>
          <div className="mt-3">
            {damageReports === null ? (
              <p className="text-sm text-red-700">Kunne ikke hente skadene. Last siden på nytt.</p>
            ) : (
              <DamageReportList reports={damageReports} />
            )}
          </div>
        </div>
      )}

      <div className={`mt-4 ${cardClass}`}>
        <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
          Tidslinje
        </h2>
        <div className="mt-2">
          <OrderTimeline events={events} audience="admin" />
        </div>
        {order.cancellation_reason && (
          <p className="mt-2 text-sm text-medium-gray">Årsak: {order.cancellation_reason}</p>
        )}
      </div>

      <div className={`mt-4 ${cardClass}`}>
        <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
          Betalinger
        </h2>
        {payments.length === 0 ? (
          <p className="mt-2 text-sm text-medium-gray">Ingen betalinger ennå</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {payments.map((payment) => (
              <li key={payment.id} className="text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge variant={PAYMENT_STATUS_VARIANT[payment.status]}>
                    {PAYMENT_STATUS_LABELS[payment.status]}
                  </StatusBadge>
                  <span className="font-medium tabular-nums text-dark-gray">
                    {formatKr(payment.amount_ore)}
                  </span>
                  <span className="text-medium-gray">
                    · {payment.payment_provider} · {formatDateTime(payment.created_at)}
                  </span>
                </div>
                {payment.provider_reference && (
                  <p className="mt-0.5 font-mono text-xs text-medium-gray">
                    {payment.provider_reference}
                  </p>
                )}
                {payment.failure_reason && (
                  <p className="mt-0.5 text-xs text-red-700">{payment.failure_reason}</p>
                )}
              </li>
            ))}
          </ul>
        )}
        {canRetryCharge && (
          <div className="mt-3">
            <RetryChargeControl
              orderId={order.id}
              amountOre={order.total_cost_ore ?? 0}
            />
          </div>
        )}
      </div>

      {cancellable && (
        <div className={`mt-4 ${cardClass}`}>
          <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
            Kanseller ordre
          </h2>
          <div className="mt-2">
            <CancelOrderControl orderId={order.id} hasSubscription={order.subscription_id !== null} />
          </div>
        </div>
      )}

      <div className={`mt-4 ${cardClass}`}>
        <h2 className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
          Interne notater
        </h2>
        <div className="mt-2">
          <AdminNotesForm orderId={order.id} initialNotes={order.admin_notes} />
        </div>
      </div>

      <p className="mt-4 text-sm text-medium-gray">
        {order.city} · Opprettet{' '}
        {new Date(order.created_at).toLocaleDateString('no-NO', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })}
      </p>
    </div>
  );
}
