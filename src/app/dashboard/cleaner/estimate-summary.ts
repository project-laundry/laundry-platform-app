import { isIroningGroupOffered } from '@/lib/config/pricing';
import type { CustomerEstimate } from '@/types/database';

/** '3 poser klær, 1 sett sengetøy' — what the customer said at checkout. */
export function estimateSummary(estimate: CustomerEstimate): string {
  const parts: string[] = [];
  if (estimate.bags > 0) parts.push(`${estimate.bags} ${estimate.bags === 1 ? 'pose' : 'poser'} klær`);
  if (estimate.bedding_sets > 0) parts.push(`${estimate.bedding_sets} sett sengetøy`);
  if (isIroningGroupOffered('everyday') && estimate.iron_everyday_items > 0) {
    parts.push(`${estimate.iron_everyday_items} vanlige plagg til stryking`);
  }
  if (isIroningGroupOffered('shirts_dresses') && estimate.iron_formal_items > 0) {
    parts.push(`${estimate.iron_formal_items} skjorter/kjoler til stryking`);
  }
  if (isIroningGroupOffered('bedding') && estimate.iron_bedding && estimate.bedding_sets > 0) {
    parts.push('stryking av sengetøy');
  }
  return parts.join(', ');
}
