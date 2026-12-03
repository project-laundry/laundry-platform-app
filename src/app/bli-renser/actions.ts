"use server";

import { createClient } from "@/lib/supabase/server";
import { isRateLimited } from "@/lib/utils/rate-limit";
import { assertRole } from "@/lib/auth/require-role";
import {
  createCleaner,
  getCleanerByUserId,
  isTaxIdTaken,
} from "@/lib/database/cleaners";
import { geocodeAddress } from "@/lib/maps/geocoding";
import { sendAdminNewCleanerEmail } from "@/lib/services/staff-emails";
import {
  recognizeWashingMachine,
  type MachineRecognitionResult,
} from "@/lib/ai/machine-recognition";
import {
  equipmentPhotoExists,
  registrationPhotoPath,
  uploadEquipmentPhoto,
} from "@/lib/storage/equipment-photos";
import { getCityFromPostalCode, serviceAreaText } from "@/lib/config/postal-codes";
import {
  bankAccountError,
  hasAnyWeekday,
  normalizeWeeklySchedule,
  taxIdError,
  taxIdTakenMessage,
  validateTaxId,
  validateYear,
} from "@/lib/validation/cleaner";
import type { CleanerBusinessType } from "@/types/database";
import type { CleanerOnboardingData } from "@/types/cleaner-flow";

export interface CreateCleanerProfileResult {
  success: boolean;
  error?: string;
  cleanerId?: string;
}

const digitsOnly = (value: string) => value.replace(/\D/g, "");

/**
 * Step-1 pre-check: is this tax id already on another cleaner's row?
 * cleaners.tax_id is UNIQUE, but without this the duplicate only surfaces
 * when the final insert fails on step 5. Cleaner-only — the (steps) layout
 * guarantees the caller is a signed-in cleaner without a profile. A failed
 * role guard or a malformed id reports "not taken": the form proceeds and
 * createCleanerProfileAction rejects at the end instead.
 */
export async function checkTaxIdAvailabilityAction(input: {
  taxId: string;
  businessType: CleanerBusinessType;
}): Promise<{ taken: boolean }> {
  const { error } = await assertRole(["cleaner"]);
  if (error) {
    return { taken: false };
  }

  const taxId = digitsOnly(input.taxId ?? "");
  if (!validateTaxId(taxId, input.businessType)) {
    return { taken: false };
  }

  // Rate limited per cleaner account (#118). A limited caller gets "not
  // taken"; the UNIQUE constraint still rejects a duplicate on the final step.
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (await isRateLimited('tax-id-check', user?.id ?? 'unknown')) {
    return { taken: false };
  }

  return { taken: await isTaxIdTaken(taxId) };
}

export interface SaveMachinePhotoResult {
  /** True when the photo is stored. The step cannot be completed without it. */
  saved: boolean;
  recognition: MachineRecognitionResult;
}

/**
 * Step-3 photo: store the picture of the washing machine (required — the
 * admin sees it when approving the application) and ask Claude what machine
 * it shows so the form can pre-fill brand/model, capacity, year and condition.
 * The photo is stored at a fixed path per user, so a new photo replaces the
 * previous one. Cleaner-only. A failed role guard, an invalid payload, a
 * rate-limited caller or a failed upload reports `saved: false` and skips the
 * recognition; a stored photo that Claude cannot read is still saved.
 */
export async function saveMachinePhotoAction(input: {
  imageBase64: string;
}): Promise<SaveMachinePhotoResult> {
  const notSaved: SaveMachinePhotoResult = { saved: false, recognition: { status: "unavailable" } };

  const { auth, error } = await assertRole(["cleaner"]);
  if (error || !auth) {
    return notSaved;
  }

  if (await isRateLimited("equipment-photo", auth.authUserId, { limit: 40, windowSeconds: 600 })) {
    return notSaved;
  }

  const data = input.imageBase64 ?? "";
  const saved = await uploadEquipmentPhoto(registrationPhotoPath(auth.authUserId), data);
  if (!saved) {
    return notSaved;
  }

  return {
    saved: true,
    recognition: await recognizeWashingMachine({ data, mediaType: "image/jpeg" }),
  };
}

/**
 * Create a new cleaner profile
 * Called from the confirmation page after user accepts terms
 *
 * Flow:
 * 1. Verify user is authenticated
 * 2. Validate + normalise the submitted data (never trust the client)
 * 3. Check if user already has a cleaner profile, and that the tax id is
 *    not already on another cleaner (step 1 checks this too; this is the
 *    fallback for stale session data), and that the machine photo is stored
 * 4. Geocode the base address, create the cleaner record
 *
 * Note: User role is set to 'cleaner' during signup via the handle_new_user() trigger,
 * which reads the role from auth metadata. No role update is needed here.
 */
export async function createCleanerProfileAction(
  data: CleanerOnboardingData,
): Promise<CreateCleanerProfileResult> {
  try {
    const supabase = await createClient();

    // 1. Get authenticated user
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return {
        success: false,
        error: "Du må være innlogget for å opprette en renserprofil",
      };
    }

    // 2. Validate + normalise. The DB rejects non-digit bank accounts
    //    (cleaners_bank_account_format), so strip formatting here.
    const baseCity = getCityFromPostalCode(data.basePostalCode);
    if (!baseCity) {
      return {
        success: false,
        error: `Postnummeret er utenfor serviceområdet vårt (${serviceAreaText()}).`,
      };
    }

    const taxId = digitsOnly(data.taxId ?? "");
    const taxIdProblem = taxIdError(taxId, data.businessType);
    if (taxIdProblem) {
      return { success: false, error: taxIdProblem };
    }

    const bankAccount = digitsOnly(data.bankAccount ?? "");
    const bankAccountProblem = bankAccountError(bankAccount);
    if (bankAccountProblem) {
      return { success: false, error: bankAccountProblem };
    }

    const businessName = data.businessName?.trim() || null;
    const businessAddress = data.businessAddress?.trim() || null;
    if (data.businessType === "business" && (!businessName || !businessAddress)) {
      return {
        success: false,
        error: "Firmanavn og forretningsadresse er påkrevd for virksomheter",
      };
    }

    const displayName = (data.displayName ?? "").trim();
    if (displayName.length < 2) {
      return { success: false, error: "Visningsnavn må være minst 2 tegn" };
    }

    const machineBrand = (data.machineBrand ?? "").trim();
    const machineCapacityKg = Number(data.machineCapacityKg);
    const machineYear = Number(data.machineYear);
    if (!machineBrand) {
      return { success: false, error: "Merke og modell på vaskemaskinen er påkrevd" };
    }
    if (!Number.isInteger(machineCapacityKg) || machineCapacityKg <= 0) {
      return { success: false, error: "Oppgi vaskemaskinens kapasitet i hele kilo" };
    }
    if (!validateYear(data.machineYear ?? "")) {
      return { success: false, error: "Oppgi et gyldig årstall for vaskemaskinen" };
    }
    if (!data.machineCondition) {
      return { success: false, error: "Velg tilstand på vaskemaskinen" };
    }
    if (typeof data.hasDryer !== "boolean") {
      return { success: false, error: "Svar på om du har tørketrommel" };
    }

    // Step 4 asks for pickup weekdays (default Mon–Fri). Rebuild key-by-key so
    // nothing but real booleans reaches the jsonb column, and require at least
    // one day — the same rule as the settings page.
    const weeklySchedule = normalizeWeeklySchedule(data.weeklySchedule);
    if (!hasAnyWeekday(weeklySchedule)) {
      return { success: false, error: "Velg minst én dag du tar imot henting" };
    }

    // 3. Check if user already has a cleaner profile
    const existingCleaner = await getCleanerByUserId(user.id);
    if (existingCleaner) {
      return {
        success: false,
        error: "Du har allerede en renserprofil",
      };
    }

    // cleaners.tax_id is UNIQUE. Step 1 already ran this check, but the user
    // may reach here with stale session data.
    if (await isTaxIdTaken(taxId)) {
      return { success: false, error: taxIdTakenMessage(data.businessType) };
    }

    // The machine photo is required. The flag in the client's data is not
    // trusted — the photo must be in the bucket at this user's fixed path.
    const machinePhotoPath = registrationPhotoPath(user.id);
    if ((await equipmentPhotoExists(machinePhotoPath)) !== true) {
      return {
        success: false,
        error: "Ta et bilde av vaskemaskinen på steg 3 før du sender inn søknaden",
      };
    }

    // 4. Geocode the base address so the cleaner has coordinates for route
    //    optimization. Null on failure — the profile still saves.
    const baseCoords = await geocodeAddress({
      street: data.baseStreet,
      postal_code: data.basePostalCode,
      city: baseCity,
      country: data.baseCountry,
    });

    const { data: cleaner, error: createError } = await createCleaner(user.id, {
      display_name: displayName,
      profile_image_url: null, // File uploads skipped per requirements
      bio: null, // Not collected in onboarding
      verification_status: "pending",
      business_type: data.businessType,
      tax_id: taxId,
      business_name: data.businessType === "business" ? businessName : null,
      business_address: data.businessType === "business" ? businessAddress : null,
      bank_account: bankAccount,
      base_street: data.baseStreet.trim(),
      base_postal_code: data.basePostalCode,
      base_city: baseCity,
      base_country: data.baseCountry,
      base_special_instructions: data.baseSpecialInstructions?.trim() || null,
      latitude: baseCoords?.latitude ?? null,
      longitude: baseCoords?.longitude ?? null,
      experience_level: data.experienceLevel,
      machine_brand: machineBrand,
      machine_capacity_kg: machineCapacityKg,
      machine_year: machineYear,
      machine_condition: data.machineCondition,
      has_dryer: data.hasDryer,
      machine_photo_path: machinePhotoPath,
      weekly_schedule: weeklySchedule,
    });

    if (createError || !cleaner) {
      console.error("Error creating cleaner:", createError);
      // 23505 = unique_violation. user_id was checked above, so the only
      // other UNIQUE column that can fail is tax_id — a race between the
      // pre-check and the insert lands here.
      if (createError?.code === "23505") {
        return { success: false, error: taxIdTakenMessage(data.businessType) };
      }
      return {
        success: false,
        error: "Kunne ikke opprette renserprofil. Vennligst prøv igjen.",
      };
    }

    // Tell the admins there is an application to review (#158). Never throws;
    // a lost e-mail must not fail the registration.
    await sendAdminNewCleanerEmail(cleaner.id);

    return {
      success: true,
      cleanerId: cleaner.id,
    };
  } catch (error) {
    console.error("Unexpected error in createCleanerProfileAction:", error);
    return {
      success: false,
      error: "En uventet feil oppstod. Vennligst prøv igjen.",
    };
  }
}
