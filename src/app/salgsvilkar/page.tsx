import { Metadata } from "next";
import Link from "next/link";
import { Navbar } from '@/components/landing/Navbar';
import { Footer } from "@/components/landing/Footer";
import { formatTermsVersion } from "@/lib/config/terms";
import { CompanyContactCard } from "@/components/legal/CompanyContactCard";
import { SUBSCRIPTIONS_OFFERED } from "@/lib/config/subscriptions";
import { pickupNoticeText } from "@/lib/config/order-timing";
import { serviceAreaText } from "@/lib/config/postal-codes";

export const metadata: Metadata = {
  title: "Salgsvilkår | NooraCare",
  description: SUBSCRIPTIONS_OFFERED
    ? `Salgsvilkår for NooraCare – peer-to-peer vasketjeneste i ${serviceAreaText()}. Les om priser, betaling, levering, angrerett, abonnement og reklamasjon.`
    : `Salgsvilkår for NooraCare – peer-to-peer vasketjeneste i ${serviceAreaText()}. Les om priser, betaling, levering, angrerett og reklamasjon.`,
};

export default function SalgsvilkarPage() {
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
      <Navbar />
      <main className="min-h-screen pt-24 pb-16">
        <div className="mx-auto max-w-2xl px-5">
            {/* Header */}
            <header className="mb-12">
              <p className="text-sm font-medium uppercase tracking-[0.18em] text-sea-green">
                Vilkår
              </p>
              <h1 className="mt-2 mb-4 font-serif text-4xl font-semibold leading-tight text-dark-gray sm:text-5xl">
                Salgsvilkår
              </h1>
              <p className="text-sm text-medium-gray">
                Sist oppdatert: {formatTermsVersion()}
              </p>
            </header>

            {/* Intro */}
            <section className="mb-10">
              <p className="leading-relaxed text-dark-gray">
                Disse salgsvilkårene gjelder mellom NooraCare og deg som kunde
                ved bruk av tjenestene våre via{" "}
                <Link
                  href="/"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  nooracare.no
                </Link>
                . Ved å bestille en tjeneste
                {SUBSCRIPTIONS_OFFERED ? " eller inngå et abonnement" : ""}{" "}
                aksepterer du vilkårene som er beskrevet her.
              </p>
            </section>

            {/* 1. Parties */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                1. Om avtalen og partene
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Selger og avtalemotpart er NooraCare. Kjøper er den
                myndige privatpersonen som registrerer seg og bestiller
                tjenester via plattformen. Selve vaskeoppdraget utføres av
                lokale, selvstendige rensere som er tilknyttet NooraCare.
                NooraCare er ansvarlig for selve avtaleforholdet,
                betalingsformidling og kundeforholdet.
              </p>
              <CompanyContactCard label="Kontakt- og selskapsinformasjon:" />
            </section>

            {/* 2. Service description */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                2. Tjenestebeskrivelse
              </h2>
              {SUBSCRIPTIONS_OFFERED ? (
                <>
                  <p className="leading-relaxed text-dark-gray mb-4">
                    NooraCare formidler henting, vask og levering av klesvask i{" "}
                    {serviceAreaText()}. Tjenesten kan benyttes på
                    to måter:
                  </p>
                  <ul className="space-y-3 leading-relaxed text-dark-gray list-disc list-outside pl-6">
                    <li>
                      <span className="font-medium">Abonnement</span> – fast,
                      gjentakende henting med valgt frekvens. Betaling skjer via
                      Vipps.
                    </li>
                    <li>
                      <span className="font-medium">Enkeltbestilling</span> –
                      engangsoppdrag uten bindende abonnement. Betaling skjer via
                      Vipps.
                    </li>
                  </ul>
                </>
              ) : (
                <p className="leading-relaxed text-dark-gray">
                  NooraCare formidler henting, vask og levering av klesvask i{" "}
                  {serviceAreaText()}. Tjenesten bestilles som enkeltbestillinger –
                  ett oppdrag per bestilling. Betaling skjer via Vipps.
                </p>
              )}
              <p className="leading-relaxed text-dark-gray mt-4">
                Tjenesten leveres i {serviceAreaText()}. NooraCare kan avvise bestillinger som faller utenfor
                serviceområdet eller som ikke kan utføres med rimelig innsats.
              </p>
            </section>

            {/* 3. Prices */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                3. Priser
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Gjeldende priser vises i{" "}
                <Link
                  href="/pris-kalkulator"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  priskalkulatoren
                </Link>{" "}
                og i bestillingsflyten. Alle priser er oppgitt i norske kroner.
              </p>
              <p className="leading-relaxed text-dark-gray mb-4">
                Prisen du ser når du bestiller, er et estimat basert på det du
                selv oppgir. Etter henting teller renseren opp vasken, og du
                får den endelige prisen på e-post før vasken starter.
              </p>
              <p className="leading-relaxed text-dark-gray mb-4">
                Er den endelige prisen høyere enn estimatet ditt, starter ikke
                vasken før du har godkjent prisen i bestillingen din. Du får en
                påminnelse på e-post hver dag til du har svart. Er prisen lik
                eller lavere enn estimatet, trenger du ikke gjøre noe.
              </p>
              <p className="leading-relaxed text-dark-gray">
                Godkjenner du ikke prisen, kan du velge å få tøyet levert
                tilbake uvasket. Da betaler du ingenting. Du kan også skrive
                hva du ønsker i stedet. Renseren teller da opp på nytt, eller
                leverer tøyet tilbake uvasket uten kostnad for deg.
              </p>
            </section>

            {/* 4. Order placement */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                4. Bestilling og avtaleinngåelse
              </h2>
              <p className="leading-relaxed text-dark-gray">
                Bestilling skjer ved å fullføre bestillingsflyten på
                nettstedet. Bindende avtale anses inngått når betalingsavtalen
                er godkjent i Vipps og bestillingen vises i dashbordet ditt.
              </p>
            </section>

            {/* 5. Payment */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                5. Betaling
              </h2>
              {SUBSCRIPTIONS_OFFERED ? (
                <>
                  <p className="leading-relaxed text-dark-gray mb-4">
                    Betaling skjer via Vipps. For abonnement opprettes en Vipps
                    Recurring-avtale som gir NooraCare rett til å belaste deg per
                    gjennomførte oppdrag. Belastningen reserveres når renseren har
                    fastsatt endelig pris, og trekkes deretter fra Vipps.
                  </p>
                  <p className="leading-relaxed text-dark-gray">
                    Også for enkeltbestillinger opprettes en Vipps-avtale ved
                    bestilling, slik at endelig beløp kan belastes når renseren har
                    fastsatt prisen etter henting. NooraCare lagrer ikke
                    kortinformasjon – betalingsopplysninger håndteres av Vipps i
                    henhold til deres vilkår.
                  </p>
                </>
              ) : (
                <>
                  <p className="leading-relaxed text-dark-gray mb-4">
                    Betaling skjer via Vipps. Ved bestilling godkjenner du en
                    Vipps-avtale som gir NooraCare rett til å belaste deg for
                    oppdraget du har bestilt. Beløpet belastes når renseren har
                    fastsatt endelig pris etter henting.
                  </p>
                  <p className="leading-relaxed text-dark-gray">
                    NooraCare lagrer ikke kortinformasjon –
                    betalingsopplysninger håndteres av Vipps i henhold til deres
                    vilkår.
                  </p>
                </>
              )}
            </section>

            {/* 6. Pickup & delivery */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                6. Henting og levering
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Henting skjer på datoen du har valgt, innenfor hentevinduet
                som vises i bestillingen. Renseren henter tøyet og leverer det
                vaskede tøyet tilbake til samme adresse. Leveringsdatoen som
                vises er et estimat, ikke en fast avtale.
              </p>
              <p className="leading-relaxed text-dark-gray mb-4">
                Når du har bestilt, sendes oppdraget til godkjente rensere i
                området, og du får beskjed når en renser har tatt det. Hvis
                ingen renser kan ta oppdraget på datoen du har valgt, tar vi
                kontakt med deg for å finne en ny dato. Et oppdrag som ikke
                blir hentet, belastes du ikke for.
              </p>
              <p className="leading-relaxed text-dark-gray mb-4">
                Du er ansvarlig for å være tilgjengelig på adressen i
                hentevinduet, eller for å gi tydelige instruksjoner for
                kontaktløs henting og levering. Hvis henting ikke kan
                gjennomføres, tar renseren kontakt med deg. Må hentedagen
                flyttes, tar du kontakt med oss.
              </p>
              <p className="leading-relaxed text-dark-gray">
                Når du bestiller, velger du hva renseren skal gjøre hvis du
                ikke er hjemme når tøyet leveres. Har du valgt at tøyet skal
                settes utenfor døra, regnes tøyet som levert når renseren har
                satt det der, og du har selv ansvaret for det fra da av. Du
                kan endre valget i bestillingen din frem til tøyet er levert.
              </p>
            </section>

            {/* 7. Subscription terms while subscriptions are offered; otherwise the
                change and cancellation rules for a single order. Must match
                cancelOrderAction in app/orders/actions.ts. */}
            {SUBSCRIPTIONS_OFFERED ? (
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                7. Abonnement: bindingstid, endring og oppsigelse
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Abonnementet løper fra første henting og fortsetter med valgt
                frekvens inntil det sies opp. Det er ingen bindingstid utover
                det inneværende oppdraget – du kan når som helst pause eller
                avslutte abonnementet ditt.
              </p>
              <p className="leading-relaxed text-dark-gray mb-4">
                Endringer (frekvens, adresse, hentedag, spesielle
                instruksjoner) og oppsigelse gjøres via dashbordet ditt på{" "}
                <Link
                  href="/dashboard"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  nooracare.no/dashboard
                </Link>
                , eller ved å kontakte oss på{" "}
                <a
                  href="mailto:post@nooracare.no"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  post@nooracare.no
                </a>
                . Endringer trer i kraft fra og med neste planlagte henting,
                forutsatt at de er registrert senest 24 timer før hentingen.
              </p>
              <p className="leading-relaxed text-dark-gray">
                Når abonnementet sies opp, stoppes Vipps-avtalen og ingen
                ytterligere oppdrag genereres. Eventuelle oppdrag som allerede
                er bekreftet og under utførelse fullføres og faktureres på
                vanlig måte.
              </p>
            </section>
            ) : (
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                7. Endring og avbestilling
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Frem til tøyet er hentet kan du endre adresse, hva du sender
                og instruksjonene dine i bestillingen på{" "}
                <Link
                  href="/dashboard"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  nooracare.no/dashboard
                </Link>
                . {pickupNoticeText()} Hentedatoen kan du ikke endre selv
                etter at du har bestilt. Ta kontakt med oss hvis den må
                flyttes.
              </p>
              <p className="leading-relaxed text-dark-gray">
                Du kan avbestille kostnadsfritt samme sted inntil 24 timer før
                hentedagen. Da belastes du ikke, og Vipps-avtalen for
                bestillingen avsluttes. Senere enn 24 timer før hentedagen kan
                du ikke avbestille selv – ta kontakt med oss på{" "}
                <a
                  href="mailto:post@nooracare.no"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  post@nooracare.no
                </a>
                .
              </p>
            </section>
            )}

            {/* 8. Right of withdrawal */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                8. Angrerett
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                I henhold til angrerettloven har du som forbruker rett til å
                gå fra avtalen innen 14 dager fra avtaleinngåelsen, uten å
                oppgi grunn. Angreretten utøves ved å gi NooraCare en utvetydig
                melding på{" "}
                <a
                  href="mailto:post@nooracare.no"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  post@nooracare.no
                </a>
                . Standard angrerettskjema fra Forbrukertilsynet kan også
                brukes.
              </p>
              <p className="leading-relaxed text-dark-gray">
                Hvis du har bedt om at tjenesten påbegynnes innenfor
                angrefristen, og tjenesten er fullført med ditt samtykke, faller
                angreretten bort for den utførte tjenesten i samsvar med
                angrerettloven § 22 bokstav c. Er tjenesten kun delvis utført,
                skal du betale et beløp som står i forhold til det som er
                utført.
              </p>
            </section>

            {/* 9. Complaints */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                9. Reklamasjon og mangler
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Hvis tjenesten har en mangel – for eksempel skadet eller
                manglende tøy etter levering – må du melde fra til NooraCare
                innen rimelig tid etter at du oppdaget eller burde ha oppdaget
                mangelen, og senest innen de fristene som følger av
                forbrukerkjøpsloven og håndverkertjenesteloven.
              </p>
              <p className="leading-relaxed text-dark-gray">
                Reklamasjon sendes til{" "}
                <a
                  href="mailto:post@nooracare.no"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  post@nooracare.no
                </a>{" "}
                med ordrenummer og beskrivelse av forholdet. Vedlegg gjerne
                bilder. Vi tar kontakt så snart som mulig for å avklare
                retting, prisavslag, ny utførelse eller erstatning.
              </p>
            </section>

            {/* 10. Liability */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                10. Ansvar
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                NooraCare og våre rensere behandler tøyet ditt etter beste
                faglige skjønn og i tråd med vaskesymboler og instruksjoner du
                har gitt. Du er selv ansvarlig for å oppgi spesielle hensyn
                (for eksempel ømtålige plagg, fjerning av gjenstander fra
                lommer eller plagg som ikke tåler standard vask) før henting.
              </p>
              <p className="leading-relaxed text-dark-gray">
                NooraCare er ikke ansvarlig for skader som skyldes feil
                eller mangelfulle vaskesymboler, allerede eksisterende slitasje
                eller skade på plagget, eller forhold du har unnlatt å opplyse
                om. Vårt ansvar for dokumenterte skader er for øvrig begrenset
                til erstatning av plaggets verdi etter alminnelige norske
                forbrukerregler.
              </p>
            </section>

            {/* 11. Privacy */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                11. Personvern
              </h2>
              <p className="leading-relaxed text-dark-gray">
                NooraCare behandler personopplysninger i samsvar med
                personopplysningsloven og GDPR. Hvilke opplysninger vi
                behandler, hvorfor og hvordan, beskrives nærmere i vår
                personvernerklæring. Spørsmål om personvern kan rettes til{" "}
                <a
                  href="mailto:post@nooracare.no"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  post@nooracare.no
                </a>
                .
              </p>
            </section>

            {/* 12. Disputes */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                12. Tvisteløsning
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Vi oppfordrer deg alltid til å ta kontakt med oss først hvis
                noe ikke er som det skal være – de aller fleste saker løses
                raskt direkte mellom kunde og NooraCare.
              </p>
              <p className="leading-relaxed text-dark-gray">
                Dersom vi ikke blir enige, kan saken bringes inn for
                Forbrukertilsynet og Forbrukerklageutvalget. Forbrukere
                bosatt i andre EU/EØS-land kan også benytte EU-kommisjonens
                klageportal på{" "}
                <a
                  href="https://ec.europa.eu/consumers/odr"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  ec.europa.eu/consumers/odr
                </a>
                . Tvister er underlagt norsk rett med verneting i Bergen
                tingrett, med mindre annet følger av ufravikelig lovgivning.
              </p>
            </section>

            {/* 13. Changes */}
            <section className="mb-4">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                13. Endringer i vilkårene
              </h2>
              <p className="leading-relaxed text-dark-gray">
                NooraCare kan oppdatere disse salgsvilkårene. Vesentlige
                endringer som påvirker eksisterende kunder varsles på e-post
                eller i dashbordet i rimelig tid før de trer i kraft. Den
                til enhver tid gjeldende versjonen ligger på denne siden, med
                oppdatert dato øverst.
              </p>
            </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
