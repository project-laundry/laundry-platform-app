'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { declineCleanerOrder, markOrderPickedUpAction } from '../actions';
import {
  CARD,
  CONFIRM_BLOCK,
  ConfirmRow,
  DESTRUCTIVE_BUTTON,
  Door,
  ErrorNote,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  STEP_TITLE,
  Warning,
  useStepAction,
  type OrderDoor,
} from './step-ui';

interface PickupStepProps {
  orderId: string;
  orderNumber: string;
  customerFirstName: string;
  door: OrderDoor;
  /** 'tor. 21. nov. · kl. 15:00 - 18:00' */
  pickupWhen: string;
  /** True from the customer's chosen pickup date onward (Norwegian time). */
  pickupDue: boolean;
}

/** Pick up at the customer's door — or give the order back. */
export function PickupStep({
  orderId,
  orderNumber,
  customerFirstName,
  door,
  pickupWhen,
  pickupDue,
}: PickupStepProps) {
  const router = useRouter();
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);
  const [declining, setDeclining] = useState(false);

  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>Hent tøyet hos {customerFirstName}</h2>
        <p className="mt-1 tabular-nums text-medium-gray">{pickupWhen}</p>
      </div>

      <Door door={door} />

      {!pickupDue && (
        <Warning>
          Hentedatoen er ikke kommet ennå. Hent bare tidligere hvis du har avtalt det med kunden.
        </Warning>
      )}
      <ErrorNote error={error} />

      {declining ? (
        <div className={CONFIRM_BLOCK}>
          <p className="text-medium-gray">
            Vil du gi fra deg ordre #{orderNumber}? Oppdraget legges ut til de andre renserne i byen, og kunden får beskjed. Du kan ikke ta det tilbake.
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setDeclining(false)}
              disabled={isLoading}
              className={`${SECONDARY_BUTTON} flex-1`}
            >
              Avbryt
            </button>
            <button
              type="button"
              onClick={() =>
                run(() => declineCleanerOrder(orderId), () => router.push('/dashboard/cleaner'))
              }
              disabled={isLoading}
              className={`${DESTRUCTIVE_BUTTON} flex-1`}
            >
              {isLoading ? 'Gir fra deg...' : 'Ja, gi fra deg'}
            </button>
          </div>
        </div>
      ) : confirming ? (
        <div className={CONFIRM_BLOCK}>
          <p className="text-medium-gray">Bekreft at du har hentet tøyet hos kunden.</p>
          <ConfirmRow
            isLoading={isLoading}
            confirmLabel="Bekreft henting"
            onCancel={() => setConfirming(false)}
            onConfirm={() => run(() => markOrderPickedUpAction(orderId))}
          />
        </div>
      ) : (
        <div className="space-y-3">
          <button type="button" onClick={() => setConfirming(true)} className={PRIMARY_BUTTON}>
            Jeg har hentet tøyet
          </button>
          <p className="text-sm text-medium-gray">
            <button
              type="button"
              onClick={() => setDeclining(true)}
              className="font-medium text-red-600 underline-offset-2 hover:underline"
            >
              Kan du ikke ta oppdraget?
            </button>
          </p>
        </div>
      )}
    </section>
  );
}
