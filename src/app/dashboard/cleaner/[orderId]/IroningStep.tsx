'use client';

import { MarkReadyControl } from './MarkReadyControl';
import { CARD, STEP_TITLE } from './step-ui';

interface IroningStepProps {
  orderId: string;
  /** Bedding sets to iron, from the count (0 when the cleaner counted none). */
  ironedBeddingSets: number;
  /** orders.total_cost_ore — locked at the count; sent to Vipps when the order is marked ready. */
  totalCostOre: number | null;
}

/** The bedding is being ironed. Marking the order ready CHARGES the customer the counted price. */
export function IroningStep({ orderId, ironedBeddingSets, totalCostOre }: IroningStepProps) {
  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>Tøyet strykes</h2>
        <p className="mt-1 tabular-nums text-medium-gray">
          {ironedBeddingSets > 0
            ? `${ironedBeddingSets} sett sengetøy skal strykes.`
            : 'Sengetøyet skal strykes.'}{' '}
          Marker tøyet som klart når strykingen er ferdig.
        </p>
      </div>

      <MarkReadyControl orderId={orderId} totalCostOre={totalCostOre} />
    </section>
  );
}
