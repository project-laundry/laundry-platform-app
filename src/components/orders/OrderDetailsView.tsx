import { AppHeader, BackLink } from '@/components/layout/AppHeader';
import { estimateAfterPromo, formatKr } from '@/lib/config/pricing';
import { getPickupTimeRangeLabel } from '@/lib/config/pickup-times';
import { StatusBadge } from '@/components/dashboard/StatusBadge';
import { PRE_PICKUP_STATUSES, getOrderStatusLabel, getOrderStatusVariant } from '@/lib/utils/order-status';
import { OrderProgress } from '@/components/orders/OrderProgress';
import { OrderTimeline } from '@/components/orders/OrderTimeline';
import { PriceApprovalCard } from '@/components/orders/PriceApprovalCard';
import { latestPriceDeclineMessage } from '@/lib/config/price-approval';
import type { OrderEvent } from '@/lib/config/order-events';
import { DamageReportList } from '@/components/orders/DamageReportList';
import type { DamageReportView } from '@/lib/config/damage-reports';
import { CancelOrderButton } from '@/components/orders/CancelOrderButton';
import { EditableSpecialInstructions } from '@/components/orders/EditableSpecialInstructions';
import { EditableOrderSelection } from '@/components/orders/EditableOrderSelection';
import { EditableAddress } from '@/components/orders/EditableAddress';
import { EditableDelivery } from '@/components/orders/EditableDelivery';
import { HelpContact } from '@/components/ui/HelpContact';
import type { OrderWithRelations } from '@/types/database';
import { Truck, User, Package, AlertCircle, Info } from 'lucide-react';

function formatDate(dateString: string): string {
  return new Date(dateString).toLocaleDateString('no-NO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function formatDateTime(dateString: string): string {
  return new Date(dateString).toLocaleString('no-NO', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// Timestamp column matching the order's current status
function timestampForStatus(order: OrderWithRelations): string | null {
  switch (order.status) {
    case 'pending_assignment':
      return order.created_at;
    case 'pickup_scheduled':
      return order.assigned_at;
    case 'picked_up':
      return order.picked_up_at;
    case 'awaiting_price_approval':
      return order.awaiting_price_approval_at;
    case 'price_declined':
      return order.price_declined_at;
    case 'ready_to_wash':
      return order.ready_to_wash_at;
    case 'in_cleaning':
      return order.in_cleaning_at;
    case 'in_drying':
      return order.in_drying_at;
    case 'in_ironing':
      return order.in_ironing_at;
    case 'ready_for_delivery':
      return order.ready_for_delivery_at;
    case 'out_for_delivery':
      return order.out_for_delivery_at;
    case 'completed':
      return order.completed_at;
    default:
      return null;
  }
}

// Presentational layout for the customer order details page.
// The route's page.tsx handles auth + data and renders this.
export function OrderDetailsView({
  order,
  events,
  damageReports,
  viewOnly,
}: {
  order: OrderWithRelations;
  /** The order feed, oldest first; null when it could not be read. */
  events: OrderEvent[] | null;
  /** Damage the cleaner documented before the wash; null when it could not be read. */
  damageReports: DamageReportView[] | null;
  /** «Se som»: an admin is looking at the customer's page — the approval buttons are hidden. */
  viewOnly: boolean;
}) {
  const isEditable = PRE_PICKUP_STATUSES.includes(order.status);
  // What the customer wrote when declining the price with «Annet».
  const declineMessage =
    order.status === 'price_declined' ? latestPriceDeclineMessage(events) : null;
  // The delivery choice stays open after pickup, until the laundry is delivered.
  const isDeliveryEditable = order.status !== 'completed' && order.status !== 'cancelled';
  // Unpriced order: the estimate with the order's promo code applied.
  const estimateWithPromo = order.customer_estimate
    ? estimateAfterPromo(order.customer_estimate.estimated_total_ore, order.promo)
    : null;
  const isCancelled = order.status === 'cancelled';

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
      <AppHeader />

      <main className="mx-auto max-w-2xl px-5 pb-16 pt-6">
        <div className="mb-4">
          <BackLink href="/dashboard" />
        </div>

        {/* Hero + progress */}
        <section className="animate-in fade-in slide-in-from-bottom-3 duration-500">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="font-serif text-3xl font-semibold leading-tight tabular-nums text-dark-gray">
              #{order.order_number}
            </h1>
            <StatusBadge variant={getOrderStatusVariant(order.status)}>
              {getOrderStatusLabel(order.status)}
            </StatusBadge>
          </div>

          {isCancelled ? (
            <div className="mt-4 flex items-start gap-2 rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <p>
                Bestillingen ble kansellert
                {order.cancelled_at && ` ${formatDateTime(order.cancelled_at)}`}.
                {order.cancellation_reason && ` ${order.cancellation_reason}`}
              </p>
            </div>
          ) : (
            <div className="mt-4 rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur">
              <OrderProgress
                status={order.status}
                currentTimestamp={timestampForStatus(order)}
              />
            </div>
          )}
        </section>

        {/* A price above the estimate: the customer's answer comes first */}
        {order.status === 'awaiting_price_approval' && order.total_cost_ore !== null && (
          <section
            className="mt-4 animate-in fade-in slide-in-from-bottom-3 duration-500"
            style={{ animationDelay: '30ms' }}
          >
            <PriceApprovalCard
              orderId={order.id}
              washLoads={order.wash_loads}
              ironedBeddingSets={order.ironing_details?.bedding ?? 0}
              totalCostOre={order.total_cost_ore}
              discountOre={order.promo?.discount_ore ?? 0}
              promoCode={order.promo?.code ?? null}
              estimatedTotalOre={order.customer_estimate?.estimated_total_ore ?? null}
              note={order.pricing_notes}
              viewOnly={viewOnly}
            />
          </section>
        )}

        {order.status === 'price_declined' && (
          <section
            className="mt-4 animate-in fade-in slide-in-from-bottom-3 duration-500"
            style={{ animationDelay: '30ms' }}
          >
            <div className="rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur">
              <h2 className="font-serif text-xl font-semibold text-dark-gray">Du avslo prisen</h2>
              {declineMessage && (
                <p className="mt-2 whitespace-pre-line text-dark-gray">
                  «{declineMessage}»
                </p>
              )}
              <div className="mt-3 flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-medium-gray">
                <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
                <p>
                  Renseren har fått beskjeden din og følger opp – enten med en ny opptelling, eller
                  ved å levere tøyet tilbake uvasket. Du får e-post når noe skjer.
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Summary card */}
        <section
          className="mt-4 animate-in fade-in slide-in-from-bottom-3 duration-500"
          style={{ animationDelay: '60ms' }}
        >
          <div className="rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur">
            <div className="divide-y divide-cream-dark/60">
              {/* Pickup */}
              <div className="flex items-start justify-between gap-3 pb-3">
                <div className="flex items-start gap-3">
                  <Package className="mt-0.5 size-4 shrink-0 text-sea-green" />
                  <div>
                    <p className="font-medium text-dark-gray">
                      {formatDate(order.scheduled_date)}
                    </p>
                    <p className="text-sm tabular-nums text-medium-gray">
                      Henting kl. {getPickupTimeRangeLabel()}
                    </p>
                  </div>
                </div>
              </div>

              {/* Delivery */}
              <div className="flex items-start gap-3 py-3">
                <Truck className="mt-0.5 size-4 shrink-0 text-sea-green" />
                <div>
                  <p className="font-medium text-dark-gray">
                    {formatDate(order.delivery_date)}
                  </p>
                  <p className="text-sm text-medium-gray">
                    {order.status === 'completed'
                      ? 'Levert'
                      : `Estimert levering kl. ${getPickupTimeRangeLabel()}`}
                  </p>
                </div>
              </div>

              {/* Cleaner */}
              {order.cleaner && (
                <div className="flex items-center gap-3 py-3">
                  <User className="size-4 shrink-0 text-sea-green" />
                  <p className="font-medium text-dark-gray">{order.cleaner.display_name}</p>
                </div>
              )}
              {order.status === 'pending_assignment' && (
                <div className="flex items-start gap-3 py-3">
                  <User className="mt-0.5 size-4 shrink-0 text-sea-green" />
                  <div>
                    <p className="font-medium text-dark-gray">Venter på renser</p>
                    <p className="text-sm text-medium-gray">
                      Oppdraget er sendt til godkjente rensere i området. Du får en e-post når en
                      renser har tatt det.
                    </p>
                  </div>
                </div>
              )}

              {/* Address (editable row) */}
              <div className="pt-3">
                <EditableAddress
                  orderId={order.id}
                  initialAddress={{
                    street: order.street,
                    postalCode: order.postal_code,
                    city: order.city,
                    country: order.country,
                    specialInstructionsAddress: order.special_instructions_address,
                  }}
                  isEditable={isEditable}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Order contents + price */}
        <section
          className="mt-4 animate-in fade-in slide-in-from-bottom-3 duration-500"
          style={{ animationDelay: '120ms' }}
        >
          <div className="rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur">
            <h2 className="font-serif text-lg font-semibold text-dark-gray">Din bestilling</h2>

            <div className="mt-3 divide-y divide-cream-dark/60">
              <div className="pb-3">
                <EditableOrderSelection
                  orderId={order.id}
                  initialEstimate={order.customer_estimate}
                  promo={order.promo}
                  isEditable={isEditable}
                />
              </div>

              {/* Price */}
              <div className="pt-3">
                {order.returned_unwashed ? (
                  <div className="flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-medium-gray">
                    <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
                    <p>
                      {order.status === 'completed'
                        ? 'Tøyet ble levert tilbake uvasket. Du betaler ingenting for denne bestillingen.'
                        : 'Tøyet leveres tilbake uvasket. Du betaler ingenting for denne bestillingen.'}
                    </p>
                  </div>
                ) : order.total_cost_ore !== null ? (
                  <>
                    {order.promo?.discount_ore ? (
                      <div className="mb-2 space-y-1.5">
                        <div className="flex items-center justify-between text-sm text-medium-gray">
                          <span>Pris</span>
                          <span className="tabular-nums line-through">
                            {formatKr(order.total_cost_ore + order.promo.discount_ore)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-sm text-sea-green">
                          <span>Rabatt ({order.promo.code})</span>
                          <span className="tabular-nums">
                            −{formatKr(order.promo.discount_ore)}
                          </span>
                        </div>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between">
                      <span className="text-medium-gray">Totalt</span>
                      <span className="font-serif text-2xl font-semibold tabular-nums text-dark-gray">
                        {formatKr(order.total_cost_ore)}
                      </span>
                    </div>
                    {(order.pricing_notes || order.actual_weight_kg !== null) && (
                      <p className="mt-2 text-xs text-medium-gray">
                        {order.pricing_notes}
                        {order.pricing_notes && order.actual_weight_kg !== null && ' · '}
                        {order.actual_weight_kg !== null &&
                          `Veid ${order.actual_weight_kg} kg`}
                        {order.price_calculated_at &&
                          ` · beregnet ${formatDateTime(order.price_calculated_at)}`}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    {order.customer_estimate && estimateWithPromo ? (
                      <>
                        {order.promo && estimateWithPromo.discountOre > 0 ? (
                          <div className="mb-2 space-y-1.5">
                            <div className="flex items-center justify-between text-sm text-medium-gray">
                              <span>Estimat før rabatt</span>
                              <span className="tabular-nums line-through">
                                ca. {formatKr(order.customer_estimate.estimated_total_ore)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-sm text-sea-green">
                              <span>Rabatt ({order.promo.code})</span>
                              <span className="tabular-nums">
                                −{formatKr(estimateWithPromo.discountOre)}
                              </span>
                            </div>
                          </div>
                        ) : null}
                        <div className="flex items-center justify-between">
                          <span className="text-medium-gray">Estimat</span>
                          <span className="font-serif text-2xl font-semibold tabular-nums text-dark-gray">
                            ca. {formatKr(estimateWithPromo.totalOre)}
                          </span>
                        </div>
                      </>
                    ) : null}
                    <div
                      className={`flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-medium-gray ${
                        order.customer_estimate ? 'mt-2' : ''
                      }`}
                    >
                      <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
                      <p>Renseren teller opp vasken etter henting. Da får du prisen på e-post, før vasken starter.</p>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Damage the cleaner documented before the wash */}
        {damageReports && damageReports.length > 0 && (
          <section
            className="mt-4 animate-in fade-in slide-in-from-bottom-3 duration-500"
            style={{ animationDelay: '150ms' }}
          >
            <div className="rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur">
              <h2 className="font-serif text-lg font-semibold text-dark-gray">
                Skader registrert før vask
              </h2>
              <p className="mb-3 mt-1 text-sm text-medium-gray">
                Renseren så dette på tøyet ditt før vask og har tatt bilde av det.
              </p>
              <DamageReportList reports={damageReports} />
            </div>
          </section>
        )}

        {/* Wash instructions */}
        <section
          className="mt-4 animate-in fade-in slide-in-from-bottom-3 duration-500"
          style={{ animationDelay: '180ms' }}
        >
          <EditableSpecialInstructions
            orderId={order.id}
            initialInstructions={order.special_instructions}
            isEditable={isEditable}
          />
        </section>

        {/* Delivery when nobody is home */}
        <section
          className="mt-4 animate-in fade-in slide-in-from-bottom-3 duration-500"
          style={{ animationDelay: '240ms' }}
        >
          <EditableDelivery
            orderId={order.id}
            initialIfAbsent={order.delivery_if_absent}
            initialInstructions={order.delivery_instructions}
            isEditable={isDeliveryEditable}
          />
        </section>

        {/* What has happened with the order */}
        <section
          className="mt-4 animate-in fade-in slide-in-from-bottom-3 duration-500"
          style={{ animationDelay: '270ms' }}
        >
          <div className="rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur">
            <h2 className="mb-3 font-serif text-lg font-semibold text-dark-gray">Historikk</h2>
            <OrderTimeline events={events} audience="customer" />
          </div>
        </section>

        {/* Cancel */}
        <section
          className="mt-6 animate-in fade-in slide-in-from-bottom-3 duration-500"
          style={{ animationDelay: '300ms' }}
        >
          <CancelOrderButton
            orderId={order.id}
            orderStatus={order.status}
            scheduledDate={order.scheduled_date}
          />
        </section>

        {/* Help — who to contact when something is wrong with the order */}
        <section
          className="mt-6 animate-in fade-in slide-in-from-bottom-3 duration-500"
          style={{ animationDelay: '360ms' }}
        >
          <HelpContact orderNumber={order.order_number} />
        </section>
      </main>
    </div>
  );
}
