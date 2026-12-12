import { Metadata } from "next";
import Link from "next/link";
import { Navbar } from '@/components/landing/Navbar';
import { Footer } from "@/components/landing/Footer";
import { CompanyContactCard } from "@/components/legal/CompanyContactCard";
import { COMPANY } from "@/lib/config/company";
import { SUBSCRIPTIONS_OFFERED } from "@/lib/config/subscriptions";
import { ConsentSettingsButton } from "@/components/analytics/ConsentSettingsButton";

export const metadata: Metadata = {
  title: "Personvernerklæring | NooraCare",
  description:
    "Personvernerklæring for NooraCare-kunder. Les om hvilke personopplysninger vi behandler, hvorfor, hvor lenge og hvilke rettigheter du har etter GDPR og personopplysningsloven.",
};

export default function PersonvernPage() {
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
                For kunder
              </p>
              <h1 className="mt-2 mb-4 font-serif text-4xl font-semibold leading-tight text-dark-gray sm:text-5xl">
                Personvernerklæring
              </h1>
              <p className="text-sm text-medium-gray">
                Sist oppdatert: 12.12.2026
              </p>
              <p className="text-sm text-medium-gray mt-2">
                Denne erklæringen gjelder for kunder. Er du tilknyttet
                NooraCare som renser, finner du{" "}
                <Link
                  href="/personvern-renser"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  egen erklæring for rensere her
                </Link>
                .
              </p>
            </header>

            {/* Intro */}
            <section className="mb-10">
              <p className="leading-relaxed text-dark-gray">
                {COMPANY.legalName} behandler personopplysninger om deg når du
                bruker tjenestene våre. Denne erklæringen forklarer hvilke
                opplysninger vi samler inn, hvorfor, hvor lenge vi
                oppbevarer dem, hvem vi deler dem med og hvilke rettigheter
                du har etter EUs personvernforordning (GDPR) og
                personopplysningsloven.
              </p>
            </section>

            {/* Waitlist (pre-launch) — linked from the coming-soon pages */}
            <section id="venteliste" className="mb-10 scroll-mt-24">
              <div className="rounded-3xl border border-dashed border-sea-green/40 bg-sea-green/5 p-6">
                <h2 className="mb-3 font-serif text-xl font-semibold text-dark-gray">
                  Venteliste før lansering
                </h2>
                <p className="leading-relaxed text-dark-gray">
                  Melder du deg på ventelisten vår (som kunde eller renser),
                  lagrer vi e-postadressen din, byen du velger og tidspunktet
                  for påmeldingen. Vi bruker dette til én ting: å sende deg én
                  e-post når NooraCare åpner i byen din. Er du kunde og blant de
                  første på listen, inneholder den e-posten også
                  lanseringstilbudet. Vi sender ikke nyhetsbrev eller annen
                  markedsføring til ventelisten. Rettslig grunnlag er samtykket
                  ditt (GDPR art. 6 nr. 1 bokstav a), som du kan trekke tilbake
                  når som helst ved å skrive til{" "}
                  <a
                    href="mailto:post@nooracare.no"
                    className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                  >
                    post@nooracare.no
                  </a>
                  {" "}– da sletter vi adressen din med en gang. Vi deler den
                  ikke med andre, og vi sletter alle adressene på ventelisten
                  senest seks måneder etter lansering.
                </p>
              </div>
            </section>

            {/* 1. Controller */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                1. Behandlingsansvarlig
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                {COMPANY.legalName} er behandlingsansvarlig for behandlingen av
                personopplysningene som beskrives her.
              </p>
              <CompanyContactCard label="Kontaktopplysninger:" showPhone={false} />
            </section>

            {/* 2. What we process */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                2. Hvilke personopplysninger vi behandler
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Vi behandler følgende kategorier opplysninger om deg som
                kunde:
              </p>
              <ul className="space-y-3 leading-relaxed text-dark-gray list-disc list-outside pl-6 mb-4">
                <li>
                  <span className="font-medium">Kontoopplysninger:</span> fullt
                  navn, e-postadresse, telefonnummer, intern bruker-ID,
                  tidspunkt for siste innlogging, opprettelses- og
                  oppdateringstidspunkt.
                </li>
                <li>
                  <span className="font-medium">Bestillingsopplysninger:</span>{" "}
                  henteadresse (gateadresse, postnummer, by, land),
                  spesielle instruksjoner for henting og levering, planlagte
                  hente- og leveringsdatoer, mengde vask (for eksempel
                  mørke/lyse vasker), faktisk vekt, notater fra renseren,
                  bilder og notater renseren registrerer hvis tøyet har skader
                  før vask, og svaret ditt når du godkjenner eller avslår en
                  pris – også det du skriver til renseren hvis du avslår.
                </li>
                <li>
                  <span className="font-medium">Betalingsopplysninger:</span>{" "}
                  beløp, status, referanse til Vipps-avtale eller
                  Vipps-transaksjon, samt metadata fra Vipps som er
                  nødvendige for å håndtere reservasjon, belastning,
                  tilbakebetaling og avstemming. NooraCare lagrer aldri
                  kortnummer eller annen sensitiv betalingsinformasjon –
                  dette håndteres av Vipps.
                </li>
                <li>
                  <span className="font-medium">Kommunikasjon:</span> e-post
                  og meldinger du sender til kundeservice, samt eventuelle
                  reklamasjoner og dokumentasjon knyttet til disse.
                </li>
                <li>
                  <span className="font-medium">Tilbakemeldinger:</span> svarene
                  du gir hvis du fyller ut evalueringsskjemaet vi sender etter
                  en bestilling. Det er frivillig å svare. Svaret på hvor
                  fornøyd du er totalt, teller med i en gjennomsnittlig
                  vurdering av renseren som utførte oppdraget. Renseren ser
                  bare gjennomsnittet og antall vurderinger, og først når
                  minst tre kunder har svart – aldri svarene dine.
                </li>
              </ul>
              <p className="leading-relaxed text-dark-gray">
                Vi behandler ikke særlige kategorier av personopplysninger
                (for eksempel helseopplysninger) som del av tjenesten.
              </p>
            </section>

            {/* 3. Purpose & legal basis */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                3. Formål og rettslig grunnlag
              </h2>
              <ul className="space-y-3 leading-relaxed text-dark-gray list-disc list-outside pl-6">
                <li>
                  <span className="font-medium">
                    Levere tjenesten du har bestilt
                  </span>{" "}
                  – opprette konto, ta imot bestillinger, koordinere henting
                  og levering
                  {SUBSCRIPTIONS_OFFERED ? ", håndtere abonnementer" : ""}.
                  Rettslig grunnlag:
                  oppfyllelse av avtale (GDPR art. 6 nr. 1 bokstav b).
                </li>
                <li>
                  <span className="font-medium">Behandle betalinger</span> via
                  Vipps. Rettslig grunnlag: oppfyllelse av avtale (art. 6 nr.
                  1 bokstav b).
                </li>
                <li>
                  <span className="font-medium">
                    Oppfylle lovpålagte krav
                  </span>{" "}
                  – herunder regnskapsplikt etter bokføringsloven (5 års
                  oppbevaringstid for transaksjonsdata). Rettslig grunnlag:
                  rettslig forpliktelse (art. 6 nr. 1 bokstav c).
                </li>
                <li>
                  <span className="font-medium">
                    Kundeservice, sikkerhet og forbedring av tjenesten
                  </span>{" "}
                  – svare på henvendelser, etterforske svindel og misbruk,
                  feilsøke teknikk. Rettslig grunnlag: berettiget interesse
                  (art. 6 nr. 1 bokstav f), avveid mot dine personvernhensyn.
                </li>
              </ul>
            </section>

            {/* 4. Recipients */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                4. Hvem mottar opplysningene
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Vi deler opplysninger med følgende kategorier av mottakere:
              </p>
              <ul className="space-y-3 leading-relaxed text-dark-gray list-disc list-outside pl-6 mb-4">
                <li>
                  <span className="font-medium">Supabase</span> – leverandør
                  av autentisering og databasehosting. Behandler
                  kontoopplysninger, bestillingsdata og betalingsmetadata
                  som databehandler under databehandleravtale.
                </li>
                <li>
                  <span className="font-medium">Vipps Mobilepay</span> –
                  betalingsformidler. Mottar navn, e-post, telefonnummer,
                  ordrebeløp og en intern referanse for å opprette
                  betalingsavtale eller gjennomføre engangsbetaling. Vipps er
                  selv behandlingsansvarlig for sin egen behandling og
                  følger sin egen personvernerklæring.
                </li>
                <li>
                  <span className="font-medium">
                    Rensere tilknyttet plattformen
                  </span>{" "}
                  – godkjente rensere i byen din ser henteadresse, hentedato
                  og hva du har oppgitt at du sender for en bestilling som
                  ennå ikke har fått renser, slik at de kan velge om de tar
                  oppdraget. Renseren som tar oppdraget, får i tillegg
                  tilgang til navn, telefonnummer, henteinstruksjoner og
                  vaskeinstruksjoner, slik at tøyet kan hentes og leveres.
                  Renserne er
                  selvstendige tjenesteytere og opptrer som databehandler
                  for NooraCare i den utstrekning de behandler dine
                  opplysninger på vegne av oss.
                </li>
                <li>
                  <span className="font-medium">PostHog</span> –
                  analyseverktøy med servere i EU. Mottar sidevisninger,
                  klikk og hvor langt du ruller. Uten samtykke skjer dette
                  uten informasjonskapsler: IP-adressen din brukes bare til å
                  lage en anonym kode som byttes ut hver dag, og lagres ikke.
                  Har du trykket «Godta» i samtykkeboksen, bruker PostHog
                  informasjonskapsler for å kjenne igjen nettleseren din og
                  tar opp hvordan sidene vises og brukes (klikk, rulling og
                  navigasjon). Det du skriver i skjemaer tas aldri opp, og
                  innloggingssidene, dashbordet og bestillingene dine tas
                  ikke opp. Opptak slettes automatisk etter 30 dager. Tekniske
                  feilmeldinger fra nettstedet sendes også hit, slik at vi kan
                  rette feil. PostHog
                  får aldri navn, e-post, adresse eller telefonnummer fra oss.
                  Behandler dette som databehandler under databehandleravtale.
                </li>
                <li>
                  <span className="font-medium">Offentlige myndigheter</span>{" "}
                  – dersom vi er rettslig forpliktet til å utlevere
                  opplysninger.
                </li>
              </ul>
              <p className="leading-relaxed text-dark-gray">
                Vi selger aldri personopplysninger og deler dem ikke for
                markedsføringsformål.
              </p>
            </section>

            {/* 5. Cross-border transfers */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                5. Overføring til tredjeland
              </h2>
              <p className="leading-relaxed text-dark-gray">
                Personopplysningene dine behandles primært innenfor EU/EØS.
                Dersom en databehandler benytter infrastruktur utenfor
                EU/EØS, sikrer vi overføringen ved hjelp av EU-kommisjonens
                standard personvernbestemmelser (SCC) eller annen godkjent
                overføringsmekanisme. Eventuelle endringer vil framgå av
                denne erklæringen.
              </p>
            </section>

            {/* 6. Cookies */}
            <section id="informasjonskapsler" className="scroll-mt-24 mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                6. Informasjonskapsler
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Vi bruker nødvendige informasjonskapsler for å holde deg
                innlogget og opprettholde sesjonen din. Disse settes av
                Supabase Auth og fornyes automatisk så lenge du er logget
                inn. Vi bruker ikke informasjonskapsler til markedsføring.
              </p>
              <p className="leading-relaxed text-dark-gray mb-4">
                Bruksstatistikken vår (PostHog, se punkt 4) virker i
                utgangspunktet uten informasjonskapsler: ingenting lagres i
                nettleseren din, og vi kan ikke kjenne deg igjen fra én dag
                til den neste. Bare hvis du trykker «Godta» i samtykkeboksen,
                bruker PostHog informasjonskapsler og lagring i nettleseren
                til statistikk og opptak av besøket ditt. Det rettslige
                grunnlaget er da samtykket ditt (ekomloven § 3-15 og GDPR
                art. 6 nr. 1 bokstav a).
              </p>
              <p className="leading-relaxed text-dark-gray">
                Svaret ditt huskes i nettleseren, slik at vi ikke spør på
                nytt. Du kan når som helst ombestemme deg:{" "}
                <ConsentSettingsButton />. Trekker du samtykket, slettes
                informasjonskapslene til PostHog, og opptak stanses.
              </p>
            </section>

            {/* 7. Retention */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                7. Lagringstid
              </h2>
              <ul className="space-y-3 leading-relaxed text-dark-gray list-disc list-outside pl-6">
                <li>
                  <span className="font-medium">Kontoopplysninger</span>{" "}
                  oppbevares så lenge du har en aktiv konto hos oss.
                </li>
                <li>
                  <span className="font-medium">
                    Bestillings- og betalingsdata
                  </span>{" "}
                  oppbevares i minst 5 år etter regnskapsårets slutt, slik
                  bokføringsloven krever.
                </li>
                <li>
                  <span className="font-medium">Ved sletting av konto</span>{" "}
                  anonymiserer vi e-post, telefonnummer og navn, samtidig
                  som vi beholder ordre- og betalingshistorikk i
                  anonymisert form for å oppfylle lovpålagte krav.
                </li>
              </ul>
            </section>

            {/* 8. Security */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                8. Sikkerhet
              </h2>
              <p className="leading-relaxed text-dark-gray">
                Vi har innført tekniske og organisatoriske tiltak for å
                beskytte personopplysningene dine, blant annet kryptering
                under transport (HTTPS) og i hvile, tilgangsstyring på
                radnivå (Row Level Security) i databasen, og begrenset
                tilgang for ansatte til det som er nødvendig for arbeidet
                deres. Ved et alvorlig sikkerhetsbrudd som utgjør en risiko
                for deg, varsler vi Datatilsynet og deg i samsvar med GDPR.
              </p>
            </section>

            {/* 9. Rights */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                9. Dine rettigheter
              </h2>
              <p className="leading-relaxed text-dark-gray mb-4">
                Du har følgende rettigheter etter personvernforordningen:
              </p>
              <ul className="space-y-3 leading-relaxed text-dark-gray list-disc list-outside pl-6 mb-4">
                <li>Innsyn i opplysningene vi behandler om deg (art. 15).</li>
                <li>Retting av uriktige opplysninger (art. 16).</li>
                <li>
                  Sletting av opplysninger (art. 17), med mindre vi er
                  pålagt å oppbevare dem for eksempel etter
                  bokføringsloven.
                </li>
                <li>Begrensning av behandlingen (art. 18).</li>
                <li>
                  Dataportabilitet for opplysninger du selv har gitt oss
                  (art. 20).
                </li>
                <li>
                  Innsigelse mot behandling som bygger på berettiget
                  interesse (art. 21).
                </li>
                <li>Trekke tilbake samtykke der behandlingen bygger på det.</li>
              </ul>
              <p className="leading-relaxed text-dark-gray">
                For å utøve rettighetene dine kan du kontakte oss på{" "}
                <a
                  href="mailto:post@nooracare.no"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  post@nooracare.no
                </a>
                . Vi besvarer henvendelsen din uten ugrunnet opphold og
                senest innen 30 dager.
              </p>
            </section>

            {/* 10. Right to complain */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                10. Klagerett
              </h2>
              <p className="leading-relaxed text-dark-gray">
                Hvis du mener vi behandler personopplysninger i strid med
                regelverket, kan du klage til Datatilsynet. Du finner
                kontaktinformasjon og veiledning på{" "}
                <a
                  href="https://www.datatilsynet.no"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  datatilsynet.no
                </a>
                . Vi setter likevel pris på om du tar kontakt med oss
                først, slik at vi kan rette opp eventuelle feil.
              </p>
            </section>

            {/* 11. Changes */}
            <section className="mb-10">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                11. Endringer i erklæringen
              </h2>
              <p className="leading-relaxed text-dark-gray">
                NooraCare kan oppdatere denne erklæringen ved endringer i
                tjenesten eller regelverket. Vesentlige endringer som
                påvirker deg vil bli varslet på e-post eller i dashbordet i
                rimelig tid før de trer i kraft. Den til enhver tid
                gjeldende versjonen ligger på denne siden, med oppdatert
                dato øverst.
              </p>
            </section>

            {/* 12. Contact */}
            <section className="mb-4">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-dark-gray">
                12. Kontakt oss
              </h2>
              <p className="leading-relaxed text-dark-gray">
                Spørsmål om personvern eller om denne erklæringen kan
                rettes til{" "}
                <a
                  href="mailto:post@nooracare.no"
                  className="text-nordic-blue underline underline-offset-2 hover:text-nordic-blue-light"
                >
                  post@nooracare.no
                </a>
                .
              </p>
            </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
