import {
  PRICING,
  CLEANER_MIN_PAYOUT_PER_ORDER_ORE,
  CLEANER_PAYOUT_TERMS_TEXT,
  formatKr,
} from '@/lib/config/pricing';
import { PICKUP_TIME_RANGE } from '@/lib/config/pickup-times';
import { serviceAreaText } from '@/lib/config/postal-codes';
import { EQUIPMENT_CHECK_INTERVAL_DAYS } from '@/lib/config/equipment-check';

/** Cleaner FAQ shown on the cleaner landing page (/bli-renser). */
export const CLEANER_FAQ = {
  where: {
    q: 'Hvor kan jeg være renser?',
    a: `Foreløpig i ${serviceAreaText()}. Postnummeret ditt må ligge i området vårt.`,
  },
  needs: {
    q: 'Hva trenger jeg?',
    a: `En egen vaskemaskin hjemme, en adresse i ${serviceAreaText('eller')} og mulighet til å hente og levere tøy hos kunder i byen din. Når du registrerer deg, tar du et bilde av vaskemaskinen.`,
  },
  missions: {
    q: 'Hvordan får jeg oppdrag?',
    a: 'Du velger dem selv. Når en kunde bestiller, dukker oppdraget opp under «Ledige oppdrag» i dashbordet ditt, og du får en e-post. Du ser hentedato, adresse og hva kunden sender, og tar de oppdragene som passer deg. Den første renseren som tar et oppdrag, får det. Må du likevel gi fra deg et oppdrag, gjør du det på oppdragssiden før henting.',
  },
  equipmentCheck: {
    q: 'Hva er utstyrskontrollen?',
    a: `Hver ${EQUIPMENT_CHECK_INTERVAL_DAYS}. dag rengjør du vaskemaskinen etter en kort liste (blant annet avløpsfilter, såpeskuff og gummilist), krysser av i dashbordet ditt og tar tre bilder. Har du tørketrommel, tar du også med lofilteret. Du får en e-post før kontrollen går ut. Uten gyldig kontroll kan du ikke ta nye oppdrag.`,
  },
  driving: {
    q: 'Må jeg hente eller levere tøy?',
    a: `Ja. Du henter posene hos kunden på dagen kunden har valgt og leverer det rene tøyet tilbake – begge deler mellom kl. ${PICKUP_TIME_RANGE.start} og ${PICKUP_TIME_RANGE.end}, så du kan hente og levere på samme runde. Adressen, telefonnummeret og kundens beskjeder ser du i oppdraget.`,
  },
  noShow: {
    q: 'Hva om kunden ikke er hjemme?',
    a: 'Ved levering følger du kundens valg, som står i oppdraget: sett tøyet utenfor døra, eller gjør det kunden har skrevet. Har kunden ikke valgt, ringer du før du setter tøyet igjen. Er kunden ikke hjemme ved henting, ring kunden fra oppdraget.',
  },
  earnings: {
    q: 'Hvor mye tjener jeg?',
    a: `Du får ${PRICING.cleaner_payout_percent} % av totalprisen på hvert oppdrag. Minste bestilling er ${formatKr(PRICING.minimum_order_ore)}, så du tjener minst ${formatKr(CLEANER_MIN_PAYOUT_PER_ORDER_ORE)} per oppdrag – og mer når kunden sender flere vask. En vask er én full maskin, inntil 5 kg.`,
  },
  ironing: {
    q: 'Må jeg stryke?',
    a: `Bare sengetøy, og bare når kunden har bestilt det – da står det i oppdraget. Kunden betaler ${formatKr(PRICING.ironing.bedding)} per sett for strykingen, og du får ${PRICING.cleaner_payout_percent} % av det, som av resten av prisen. Klær stryker du ikke.`,
  },
  turnaround: {
    q: 'Hvor raskt må tøyet være klart?',
    a: 'Kunden får en estimert leveringsdato ved bestilling. Marker oppdraget som klart så snart tøyet er tørt og brettet, og lever det til kunden. Jo raskere du er ferdig, jo fornøydere kunde.',
  },
  damage: {
    q: 'Hva om noe skjer med et plagg?',
    a: 'Følg vaskesymbolene og beskjedene kunden har lagt ved, så er du på trygg grunn. Skulle noe likevel gå galt, melder kunden fra til NooraCare, og vi håndterer reklamasjonen sammen med deg – du står aldri alene med kunden.',
  },
  payment: {
    q: 'Hvordan får jeg betalt?',
    a: `Kunden betaler med Vipps når du markerer oppdraget som klart. ${CLEANER_PAYOUT_TERMS_TEXT} Hvert fullførte oppdrag og din andel av det ser du under Historikk i dashbordet ditt.`,
  },
  approval: {
    q: 'Hvordan blir jeg godkjent?',
    a: 'Vi går gjennom søknaden din innen 1–2 virkedager. Du ser statusen i dashbordet ditt så snart den er behandlet.',
  },
} as const;
