import { AlertCircle } from 'lucide-react';
import {
  describeOrderEvent,
  type OrderEvent,
  type OrderEventAudience,
} from '@/lib/config/order-events';

/** '4. des., 14:32' in Norwegian time (the server runs in UTC). */
function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString('no-NO', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Oslo',
  });
}

/**
 * The order feed as a list, oldest first. Renders only the list — the page
 * supplies the card and its heading. `events === null` means the read failed
 * and shows an error line, never an empty feed. All wording comes from
 * describeOrderEvent; an event the audience must not see is skipped.
 */
export function OrderTimeline({
  events,
  audience,
}: {
  events: OrderEvent[] | null;
  audience: OrderEventAudience;
}) {
  if (events === null) {
    return (
      <div className="flex items-start gap-2 rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
        <AlertCircle className="mt-0.5 size-4 shrink-0" />
        <p>Kunne ikke hente hendelsene. Last siden på nytt.</p>
      </div>
    );
  }

  const visible = events.flatMap((event) => {
    const described = describeOrderEvent(event, audience);
    return described ? [{ id: event.id, at: event.created_at, ...described }] : [];
  });

  if (visible.length === 0) {
    return <p className="text-sm text-medium-gray">Ingen hendelser ennå.</p>;
  }

  return (
    <ol className="space-y-2.5 text-sm">
      {visible.map((item) => (
        <li key={item.id} className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-dark-gray">{item.label}</p>
            {item.detail && (
              <p className="mt-0.5 whitespace-pre-line break-words text-medium-gray">{item.detail}</p>
            )}
          </div>
          <time dateTime={item.at} className="shrink-0 tabular-nums text-medium-gray">
            {formatWhen(item.at)}
          </time>
        </li>
      ))}
    </ol>
  );
}
