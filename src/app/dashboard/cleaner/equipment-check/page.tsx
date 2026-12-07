import { redirect } from 'next/navigation';
import { AlertCircle, ClipboardCheck } from 'lucide-react';
import { AppHeader, BackLink } from '@/components/layout/AppHeader';
import { LogoutButton } from '@/components/ui/LogoutButton';
import { requireViewer } from '@/lib/auth/view-as';
import { getCleanerByUserId } from '@/lib/database/cleaners';
import { getLatestEquipmentChecks } from '@/lib/database/equipment-checks';
import {
  EQUIPMENT_CHECK_INTERVAL_DAYS,
  equipmentCheckStatus,
  formatEquipmentCheckDay,
} from '@/lib/config/equipment-check';
import { EquipmentCheckForm } from './EquipmentCheckForm';

export default async function EquipmentCheckPage() {
  // Cleaners only (or an admin viewing one, see lib/auth/view-as.ts)
  const viewer = await requireViewer(['cleaner']);

  const cleaner = await getCleanerByUserId(viewer.userId);
  if (!cleaner) {
    redirect('/bli-renser/business');
  }
  // The check only matters for approved cleaners.
  if (cleaner.verification_status !== 'approved') {
    redirect('/dashboard/cleaner');
  }

  // Null when the read failed — the status box then says so; the form still works.
  const latestChecks = await getLatestEquipmentChecks([cleaner.id]);
  const status = latestChecks
    ? equipmentCheckStatus(cleaner, latestChecks.get(cleaner.id) ?? null)
    : null;

  return (
    <div className="min-h-screen bg-cream text-dark-gray">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            'radial-gradient(120% 80% at 50% -10%, hsl(var(--sea-green) / 0.16), transparent 60%), radial-gradient(90% 60% at 110% 10%, hsl(var(--nordic-blue) / 0.10), transparent 55%)',
        }}
      />

      <AppHeader
        maxWidth="max-w-2xl"
        right={
          <div className="flex items-center gap-4">
            <span className="text-sm text-medium-gray">{cleaner.display_name}</span>
            <LogoutButton />
          </div>
        }
      />

      <main className="mx-auto max-w-2xl px-5 pb-16 pt-6">
        <div className="mb-4">
          <BackLink href="/dashboard/cleaner" label="Tilbake til dashboard" />
        </div>

        <div className="animate-in fade-in slide-in-from-bottom-3 duration-500">
          <p className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">Renser</p>
          <h1 className="mt-2 font-serif text-4xl font-semibold leading-tight text-dark-gray">
            Utstyrskontroll
          </h1>
          <p className="mt-2 text-sm text-medium-gray">
            Hver {EQUIPMENT_CHECK_INTERVAL_DAYS}. dag rengjør du maskinen, krysser av listen og tar
            bilder. Uten gyldig kontroll får du ingen nye oppdrag.
          </p>
        </div>

        <div
          className={`mt-5 flex items-start gap-3 rounded-3xl border px-5 py-4 ${
            status?.state === 'valid'
              ? 'border-cream-dark/80 bg-warm-white/80'
              : 'border-amber-200 bg-amber-50'
          }`}
        >
          {status?.state === 'valid' ? (
            <ClipboardCheck className="mt-0.5 size-5 shrink-0 text-sea-green" />
          ) : (
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-amber-800" />
          )}
          <div className="min-w-0 text-sm">
            {status === null && (
              <p className="text-amber-800">Kunne ikke hente status akkurat nå.</p>
            )}
            {status?.state === 'valid' && (
              <p className="text-dark-gray">
                Kontrollen din er gyldig til {formatEquipmentCheckDay(status.validUntil)}. Du kan
                sende inn en ny når som helst.
              </p>
            )}
            {status?.state === 'expired' && (
              <p className="text-amber-800">
                Kontrollen din gikk ut {formatEquipmentCheckDay(status.validUntil)}. Du får ingen
                nye oppdrag før du har sendt inn en ny.
              </p>
            )}
            {status?.state === 'missing' && (
              <p className="text-amber-800">
                Du har ikke gjort utstyrskontrollen ennå. Du får ingen nye oppdrag før den er
                sendt inn.
              </p>
            )}
            {status?.state === 'rejected' && (
              <>
                <p className="text-amber-800">
                  Den siste kontrollen din ble ikke godkjent. Du får ingen nye oppdrag før du har
                  sendt inn en ny.
                </p>
                {status.reason && (
                  <p className="mt-2 whitespace-pre-line text-dark-gray">
                    <span className="font-medium">Begrunnelse:</span> {status.reason}
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        {viewer.viewAs ? (
          <p className="mt-5 text-sm text-medium-gray">
            Skjemaet vises ikke når du ser som renseren.
          </p>
        ) : (
          <EquipmentCheckForm hasDryer={cleaner.has_dryer} />
        )}
      </main>
    </div>
  );
}
