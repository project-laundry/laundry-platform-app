import Link from 'next/link';
import {
  AlertCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Inbox,
  TriangleAlert,
} from 'lucide-react';
import { requireRole } from '@/lib/auth/require-role';
import { RevealField } from '@/components/admin/RevealField';
import { getCompletedOrdersForPayoutMonth } from '@/lib/database/cleaner-payouts';
import {
  buildCleanerPayoutReport,
  type CleanerPayoutLine,
} from '@/lib/services/cleaner-payout-report';
import { CLEANER_PAYOUT_TERMS, formatKrExact } from '@/lib/config/pricing';
import {
  isMonthKey,
  monthKeyInOslo,
  monthLabel,
  monthYearLabel,
  nextMonthKey,
  previousMonthKey,
} from '@/lib/utils/payout';

const cardClass =
  'rounded-3xl border border-cream-dark/80 bg-warm-white/80 shadow-[var(--shadow-card)] backdrop-blur';

const monthLinkClass =
  'flex size-9 items-center justify-center rounded-full border border-cream-dark bg-white text-nordic-blue shadow-sm transition-all hover:border-sea-green hover:text-sea-green active:scale-90';

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('no-NO', { day: 'numeric', month: 'short' });
}

function businessLabel(cleaner: CleanerPayoutLine['cleaner']): string {
  if (cleaner.business_type === 'business') {
    return cleaner.business_name ? cleaner.business_name : 'Registrert virksomhet';
  }
  return 'Privatperson';
}

function CleanerLine({ line }: { line: CleanerPayoutLine }) {
  return (
    <li>
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-cream/40 [&::-webkit-details-marker]:hidden">
          <span className="block min-w-0">
            <span className="block font-serif text-base font-semibold text-dark-gray">
              {line.cleaner.display_name}
            </span>
            <span className="mt-0.5 block truncate text-sm text-medium-gray">
              {line.cleaner.full_name} · {businessLabel(line.cleaner)} · {line.order_count} ordre
            </span>
            <span className="mt-0.5 block truncate text-sm text-medium-gray">
              Kunder betalte {formatKrExact(line.charged_ore)}
              {line.discount_ore > 0 && ` · rabatt dekket ${formatKrExact(line.discount_ore)}`}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="font-serif text-lg font-semibold tabular-nums text-dark-gray">
              {formatKrExact(line.payout_ore)}
            </span>
            <ChevronDown className="size-4 text-medium-gray transition-transform group-open:rotate-180" />
          </span>
        </summary>

        <div className="border-t border-cream-dark/60 bg-cream/30 px-5 py-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-medium-gray">Kontonummer</span>
            <RevealField value={line.cleaner.bank_account} label="kontonummer" />
          </div>
          <Link
            href={`/admin/cleaners/${line.cleaner.id}`}
            className="mt-1 inline-block font-medium text-sea-green underline-offset-2 hover:underline"
          >
            Åpne renser
          </Link>

          {line.unpriced_count > 0 && (
            <div className="mt-2 flex items-start gap-2 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <p>
                {line.unpriced_count} ordre mangler registrert andel og er ikke med i summen.
              </p>
            </div>
          )}

          <ul className="mt-2 divide-y divide-cream-dark/60">
            {line.orders.map((order) => (
              <li key={order.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <Link
                    href={`/admin/orders/${order.id}`}
                    className="font-mono text-sm font-medium text-dark-gray hover:text-nordic-blue"
                  >
                    #{order.order_number}
                  </Link>
                  <p className="truncate text-xs text-medium-gray">
                    {formatDate(order.completed_at)} · {order.customer_name} ·{' '}
                    {order.returned_unwashed
                      ? 'Levert tilbake uvasket'
                      : `Kunde betalte ${order.total_cost_ore !== null ? formatKrExact(order.total_cost_ore) : '—'}${
                          order.discount_ore > 0 ? ` (rabatt ${formatKrExact(order.discount_ore)})` : ''
                        }`}
                  </p>
                </div>
                <p className="shrink-0 tabular-nums text-dark-gray">
                  {order.cleaner_payout_ore !== null ? formatKrExact(order.cleaner_payout_ore) : '—'}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </details>
    </li>
  );
}

export default async function AdminPayoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  await requireRole(['admin']);
  const { month } = await searchParams;
  const thisMonth = monthKeyInOslo();
  const monthKey =
    month !== undefined && isMonthKey(month) && month <= thisMonth
      ? month
      : previousMonthKey(thisMonth);

  const rows = await getCompletedOrdersForPayoutMonth(monthKey);
  const report = rows === null ? null : buildCleanerPayoutReport(rows, monthKey);

  const paidBy = `${CLEANER_PAYOUT_TERMS.paid_by_day_of_month}. ${monthLabel(nextMonthKey(monthKey))}`;

  const tiles = report
    ? [
        { label: 'Rensere', value: String(report.totals.cleaner_count) },
        { label: 'Fullførte ordre', value: String(report.totals.order_count) },
        { label: 'Rabatt dekket av NooraCare', value: formatKrExact(report.totals.discount_ore) },
        { label: 'Å utbetale', value: formatKrExact(report.totals.payout_ore) },
      ]
    : [];

  return (
    <div className="animate-in fade-in slide-in-from-bottom-3 duration-500">
      <p className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">Admin</p>
      <h1 className="mt-2 font-serif text-4xl font-semibold leading-tight text-dark-gray">
        Utbetalinger
      </h1>

      {/* Month switcher */}
      <div className="mt-4 flex items-center gap-3">
        <Link
          href={`/admin/payouts?month=${previousMonthKey(monthKey)}`}
          aria-label="Forrige måned"
          className={monthLinkClass}
        >
          <ChevronLeft className="size-5" />
        </Link>
        <div className="min-w-0">
          <p className="font-serif text-xl font-semibold capitalize text-dark-gray">
            {monthYearLabel(monthKey)}
          </p>
          <p className="text-sm text-medium-gray">Utbetales innen {paidBy}</p>
        </div>
        {monthKey < thisMonth && (
          <Link
            href={`/admin/payouts?month=${nextMonthKey(monthKey)}`}
            aria-label="Neste måned"
            className={monthLinkClass}
          >
            <ChevronRight className="size-5" />
          </Link>
        )}
      </div>

      {report === null ? (
        <div className="mt-4 flex items-start gap-2 rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <p>Kunne ikke hente ordrene for denne måneden. Last siden på nytt.</p>
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {tiles.map((tile) => (
              <div key={tile.label} className={`${cardClass} p-4`}>
                <p className="font-serif text-xl font-semibold tabular-nums text-dark-gray">
                  {tile.value}
                </p>
                <p className="text-sm text-medium-gray">{tile.label}</p>
              </div>
            ))}
          </div>

          {(report.totals.unpriced_count > 0 || report.orders_without_cleaner > 0) && (
            <div className="mt-4 flex items-start gap-2 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <p>
                {report.totals.unpriced_count > 0 &&
                  `${report.totals.unpriced_count} ordre mangler registrert andel og er ikke med i «Å utbetale». `}
                {report.orders_without_cleaner > 0 &&
                  `${report.orders_without_cleaner} fullførte ordre har ingen renser og vises ikke.`}
              </p>
            </div>
          )}

          {report.lines.length === 0 ? (
            <div className={`mt-4 flex flex-col items-center gap-2 ${cardClass} px-5 py-10 text-center`}>
              <Inbox className="size-8 text-cream-dark" />
              <p className="text-medium-gray">Ingen fullførte ordre i {monthLabel(monthKey)}</p>
            </div>
          ) : (
            <div className={`mt-4 overflow-hidden ${cardClass}`}>
              <ul className="divide-y divide-cream-dark/60">
                {report.lines.map((line) => (
                  <CleanerLine key={line.cleaner.id} line={line} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
