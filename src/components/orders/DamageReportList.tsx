import type { DamageReportView } from '@/lib/config/damage-reports';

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
 * The damage reports of an order as a list: photo (opens in full size), note
 * and when it was registered. Renders only the list — the page supplies the
 * card and its heading. `renderAction` adds something below a report's text
 * (the cleaner's «Fjern» button); only a client component may pass it.
 */
export function DamageReportList({
  reports,
  renderAction,
}: {
  reports: DamageReportView[];
  renderAction?: (report: DamageReportView) => React.ReactNode;
}) {
  return (
    <ul className="space-y-3">
      {reports.map((report) => (
        <li key={report.id} className="flex items-start gap-3">
          {report.photoUrl ? (
            <a href={report.photoUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from a private bucket */}
              <img
                src={report.photoUrl}
                alt="Bilde av skaden"
                className="size-20 rounded-xl border border-cream-dark object-cover"
              />
            </a>
          ) : (
            <span className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-cream px-2 text-center text-xs text-medium-gray">
              Bildet kunne ikke hentes
            </span>
          )}
          <div className="min-w-0 text-sm">
            {report.note ? (
              <p className="whitespace-pre-line break-words text-dark-gray">{report.note}</p>
            ) : (
              <p className="text-medium-gray">Uten notat</p>
            )}
            <p className="mt-0.5 tabular-nums text-medium-gray">
              Registrert {formatWhen(report.createdAt)}
            </p>
            {renderAction?.(report)}
          </div>
        </li>
      ))}
    </ul>
  );
}
