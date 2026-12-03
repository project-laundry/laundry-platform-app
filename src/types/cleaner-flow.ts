import type {
  CleanerBusinessType,
  CleanerExperienceLevel,
  CleanerMachineCondition,
  WeeklySchedule,
} from './database';

export interface CleanerOnboardingData {
  // Step 1: business + payout
  businessType: CleanerBusinessType;
  taxId: string; // digits only (11 for individual, 9 for business)
  businessName?: string;
  businessAddress?: string;
  bankAccount: string; // digits only, 11

  // Step 2: base address (where the cleaner washes). baseSpecialInstructions is not asked while cleaners run their own pickup/delivery — kept for a future driver flow
  baseStreet: string;
  basePostalCode: string;
  baseCity: string;
  baseCountry: string;
  baseSpecialInstructions?: string;

  // Step 3: washing machine (kept as form strings; the server action converts)
  machineBrand: string;
  machineCapacityKg: string;
  machineYear: string;
  machineCondition: CleanerMachineCondition;
  // True once saveMachinePhotoAction stored the photo. The server never trusts
  // this flag — createCleanerProfileAction checks the bucket.
  machinePhotoUploaded: boolean;
  hasDryer: boolean;

  // Step 4: profile + pickup weekdays (defaults to Mon–Fri in the form)
  displayName: string;
  experienceLevel: CleanerExperienceLevel;
  weeklySchedule: WeeklySchedule;

  // Step 5: confirmation
  termsAccepted: boolean;
  privacyAccepted: boolean;
  informationAccuracyConfirmed: boolean;
}
