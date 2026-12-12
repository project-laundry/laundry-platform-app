'use client';

import { useEffect, useState, useCallback, Suspense } from 'react';
import { AppHeader } from '@/components/layout/AppHeader';
import Link from 'next/link';
import { ArrowRight, Check, ChevronLeft, Clock, Info, Loader2, X } from 'lucide-react';
import { useOrderFlowStore } from '@/stores/order-flow-store';
import { getCheckoutStatusAction, type CheckoutStatus } from '../actions';
import { track } from '@/lib/analytics/posthog';
import { WASH_RULE_CUSTOMER_TEXT } from '@/lib/config/washing';

// While Vipps finishes activating the agreement the status stays PENDING for a
// short while after redirect — poll a few times before giving up.
const MAX_POLL_ATTEMPTS = 5;
const POLL_INTERVAL_MS = 2000;

type ViewState = 'loading' | 'active' | 'cancelled' | 'pending';

function OrderSuccessPageContent() {
  const [viewState, setViewState] = useState<ViewState>('loading');
  // One-time order or a subscription — the success copy differs.
  const [recurring, setRecurring] = useState(false);
  const resetOrderData = useOrderFlowStore((state) => state.resetOrderData);

  const pollStatus = useCallback(async (): Promise<{ view: ViewState; recurring: boolean }> => {
    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
      let status: CheckoutStatus;
      let isRecurring = false;
      try {
        const result = await getCheckoutStatusAction();
        status = result.status;
        isRecurring = result.recurring ?? false;
      } catch {
        status = 'unknown';
      }

      if (status === 'active') {
        // Only clear the order flow once the agreement is confirmed, so an
        // aborted checkout can be retried with the same details.
        resetOrderData();
        return { view: 'active', recurring: isRecurring };
      }

      if (status === 'cancelled') {
        return { view: 'cancelled', recurring: isRecurring };
      }

      // pending / unknown — wait and retry (unless this was the last attempt)
      if (attempt < MAX_POLL_ATTEMPTS - 1) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      }
    }

    // Still not confirmed after polling — likely awaiting confirmation in app
    return { view: 'pending', recurring: false };
  }, [resetOrderData]);

  const applyResult = ({ view, recurring }: { view: ViewState; recurring: boolean }) => {
    track('checkout_result', { status: view, recurring });
    setRecurring(recurring);
    setViewState(view);
  };

  useEffect(() => {
    pollStatus().then(applyResult);
  }, [pollStatus]);

  const retryCheck = () => {
    setViewState('loading');
    pollStatus().then(applyResult);
  };

  return (
    <PageShell>
      {viewState === 'loading' && <LoadingView />}
      {viewState === 'active' && <SuccessView recurring={recurring} />}
      {viewState === 'cancelled' && <CancelledView />}
      {viewState === 'pending' && <PendingView onRetry={retryCheck} />}
    </PageShell>
  );
}

function PageShell({ children }: { children: React.ReactNode }) {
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

      <AppHeader />

      <main className="mx-auto max-w-2xl px-5 py-12">{children}</main>
    </div>
  );
}

function LoadingView() {
  return (
    <div className="py-12 text-center">
      <Loader2 className="mx-auto size-10 animate-spin text-nordic-blue" />
      <p className="mt-4 text-medium-gray">Bekrefter avtalen …</p>
    </div>
  );
}

function StatusIcon({
  tone,
  children,
}: {
  tone: 'success' | 'error' | 'pending';
  children: React.ReactNode;
}) {
  const tones = {
    success: 'bg-sea-green/10 text-sea-green',
    error: 'bg-red-50 text-red-600',
    pending: 'bg-amber-50 text-amber-500',
  } as const;
  return (
    <div
      className={`mx-auto mb-8 flex size-20 items-center justify-center rounded-full ${tones[tone]}`}
    >
      {children}
    </div>
  );
}

function BackToDashboard() {
  return (
    <Link
      href="/dashboard"
      className="inline-flex items-center gap-1 text-sm font-medium text-medium-gray transition-colors hover:text-nordic-blue"
    >
      <ChevronLeft className="size-4" />
      Tilbake til dashbord
    </Link>
  );
}

function SuccessView({ recurring }: { recurring: boolean }) {
  return (
    <div className="text-center animate-in fade-in slide-in-from-bottom-3 duration-500">
      <StatusIcon tone="success">
        <Check className="size-10" strokeWidth={3} />
      </StatusIcon>

      <h1 className="font-serif text-4xl font-semibold leading-tight text-dark-gray">
        {recurring ? 'Fast henting er satt opp' : 'Bestillingen er bekreftet'}
      </h1>
      <p className="mx-auto mt-3 max-w-md text-medium-gray">
        {recurring
          ? 'Vi henter tøyet ditt på valgt dato, og deretter fast. Du kan avslutte når du vil.'
          : 'Vi henter tøyet ditt på valgt dato.'}
      </p>

      {/* What happens next */}
      <div className="mt-8 rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-6 text-left shadow-[var(--shadow-card)] backdrop-blur">
        <h3 className="font-serif text-lg font-semibold text-dark-gray">
          Hva skjer nå?
        </h3>
        <ul className="mt-3 space-y-2.5 text-sm text-medium-gray">
          <li className="flex items-start">
            <span className="mr-2 font-serif font-semibold text-sea-green">1.</span>
            Gjør klar vasken: Legg tøyet i egne poser. En vanlig handlepose er én pose. {WASH_RULE_CUSTOMER_TEXT}
          </li>
          <li className="flex items-start">
            <span className="mr-2 font-serif font-semibold text-sea-green">2.</span>
            Henting: Oppdraget er sendt til godkjente rensere i området, og du får en e-post når en renser har tatt det. Renseren henter tøyet på datoen du har valgt.
          </li>
          <li className="flex items-start">
            <span className="mr-2 font-serif font-semibold text-sea-green">3.</span>
            Levering og betaling: Vi leverer tøyet tilbake til deg når det er ferdig vasket. Du trenger ikke gjøre noe for å betale – det går automatisk via Vipps-avtalen din.
          </li>
        </ul>
      </div>

      {/* Pricing Notice */}
      <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-dashed border-sea-green/40 bg-sea-green/5 px-4 py-3 text-left">
        <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
        <div>
          <p className="text-sm leading-relaxed text-medium-gray">
            <span className="font-medium text-dark-gray">Betaling og pris:</span>{' '}
            Renseren setter prisen når de har sett hva du faktisk sender inn. Ingenting trekkes nå – det du skal betale, trekkes automatisk via Vipps i løpet av et par dager etter at prisen er satt.
          </p>
          <a
            target="_blank"
            href="/pris-kalkulator"
            rel="noopener noreferrer"
            className="mt-1 inline-block text-sm font-medium text-sea-green underline-offset-2 hover:underline"
          >
            Se prisliste og kalkulator
          </a>
        </div>
      </div>

      <div className="mt-8">
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-2 rounded-full bg-nordic-blue px-6 py-3.5 font-medium text-white shadow-soft transition-all hover:brightness-110 active:scale-[0.98]"
        >
          Gå til oversikten
          <ArrowRight className="size-4" />
        </Link>
      </div>
    </div>
  );
}

function CancelledView() {
  return (
    <div className="text-center animate-in fade-in slide-in-from-bottom-3 duration-500">
      <StatusIcon tone="error">
        <X className="size-10" strokeWidth={3} />
      </StatusIcon>

      <h1 className="font-serif text-4xl font-semibold leading-tight text-dark-gray">
        Betalingen ble avbrutt
      </h1>
      <p className="mx-auto mt-3 max-w-md text-medium-gray">
        Avtalen ble ikke fullført, og du har ikke blitt belastet. Ingen
        bestilling er opprettet.
      </p>

      <div className="mt-8 rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-6 text-left shadow-[var(--shadow-card)] backdrop-blur">
        <p className="text-sm text-medium-gray">
          Vil du prøve igjen? Bestillingsdetaljene dine er fortsatt lagret, så du
          kan fullføre der du slapp.
        </p>
      </div>

      <div className="mt-8 flex flex-col items-center gap-4">
        <Link
          href="/orders/confirm"
          className="inline-flex items-center gap-2 rounded-full bg-nordic-blue px-6 py-3.5 font-medium text-white shadow-soft transition-all hover:brightness-110 active:scale-[0.98]"
        >
          Prøv igjen
        </Link>
        <BackToDashboard />
      </div>
    </div>
  );
}

function PendingView({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="text-center animate-in fade-in slide-in-from-bottom-3 duration-500">
      <StatusIcon tone="pending">
        <Clock className="size-10" />
      </StatusIcon>

      <h1 className="font-serif text-4xl font-semibold leading-tight text-dark-gray">
        Venter på bekreftelse
      </h1>
      <p className="mx-auto mt-3 max-w-md text-medium-gray">
        Vi har ikke mottatt bekreftelse fra Vipps ennå. Fullfør avtalen i
        Vipps-appen hvis du ikke har gjort det.
      </p>

      <div className="mt-8 flex flex-col items-center gap-4">
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-2 rounded-full bg-nordic-blue px-6 py-3.5 font-medium text-white shadow-soft transition-all hover:brightness-110 active:scale-[0.98]"
        >
          Sjekk på nytt
        </button>
        <BackToDashboard />
      </div>
    </div>
  );
}

export default function OrderSuccessPage() {
  return (
    <Suspense
      fallback={
        <PageShell>
          <LoadingView />
        </PageShell>
      }
    >
      <OrderSuccessPageContent />
    </Suspense>
  );
}
