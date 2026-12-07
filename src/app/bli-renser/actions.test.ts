import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { CleanerOnboardingData } from '@/types/cleaner-flow';

const getUser = vi.fn();
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser } })),
}));
vi.mock('@/lib/database/cleaners', () => ({
  createCleaner: vi.fn(),
  getCleanerByUserId: vi.fn(),
  isTaxIdTaken: vi.fn(),
}));
vi.mock('@/lib/maps/geocoding', () => ({ geocodeAddress: vi.fn() }));
vi.mock('@/lib/services/staff-emails', () => ({ sendAdminNewCleanerEmail: vi.fn() }));
vi.mock('@/lib/auth/require-role', () => ({ assertRole: vi.fn() }));
vi.mock('@/lib/ai/machine-recognition', () => ({ recognizeWashingMachine: vi.fn() }));
vi.mock('@/lib/storage/equipment-photos', () => ({
  equipmentPhotoExists: vi.fn(),
  registrationPhotoPath: (userId: string) => `${userId}/registration.jpg`,
  uploadEquipmentPhoto: vi.fn(),
}));
vi.mock('@/lib/utils/rate-limit', () => ({ isRateLimited: vi.fn() }));

import { createCleaner, getCleanerByUserId, isTaxIdTaken } from '@/lib/database/cleaners';
import { geocodeAddress } from '@/lib/maps/geocoding';
import { sendAdminNewCleanerEmail } from '@/lib/services/staff-emails';
import { assertRole } from '@/lib/auth/require-role';
import { recognizeWashingMachine } from '@/lib/ai/machine-recognition';
import { equipmentPhotoExists, uploadEquipmentPhoto } from '@/lib/storage/equipment-photos';
import { isRateLimited } from '@/lib/utils/rate-limit';
import {
  checkTaxIdAvailabilityAction,
  createCleanerProfileAction,
  saveMachinePhotoAction,
} from './actions';

const m = (fn: unknown) => fn as Mock;

const baseData: CleanerOnboardingData = {
  businessType: 'individual',
  taxId: '01819000553',
  bankAccount: '12345678903',
  baseStreet: 'Testveien 1',
  basePostalCode: '5803',
  // Deliberately wrong: the server must ignore this and derive from the postal code.
  baseCity: 'Rådal',
  baseCountry: 'Norway',
  machineBrand: 'Miele',
  machineCapacityKg: '8',
  machineYear: '2020',
  machineCondition: 'good',
  machinePhotoUploaded: true,
  hasDryer: false,
  displayName: 'Test Renser',
  experienceLevel: 'some',
  weeklySchedule: { mon: true, tue: true, wed: true, thu: true, fri: true, sat: false, sun: false },
  termsAccepted: true,
  privacyAccepted: true,
  informationAccuracyConfirmed: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  m(getCleanerByUserId).mockResolvedValue(null); // no existing cleaner profile
  m(isTaxIdTaken).mockResolvedValue(false);
  m(geocodeAddress).mockResolvedValue(null);
  m(createCleaner).mockResolvedValue({ data: { id: 'cl-1' }, error: null });
  m(assertRole).mockResolvedValue({
    auth: { authUserId: 'user-1', dbUser: { id: 'user-1', role: 'cleaner' } },
    error: null,
  });
  m(recognizeWashingMachine).mockResolvedValue({ status: 'unavailable' });
  m(equipmentPhotoExists).mockResolvedValue(true);
  m(uploadEquipmentPhoto).mockResolvedValue(true);
  m(isRateLimited).mockResolvedValue(false);
});

describe('createCleanerProfileAction', () => {
  it('e-mails the admins about the new cleaner after the profile is created', async () => {
    const result = await createCleanerProfileAction(baseData);

    expect(result).toEqual({ success: true, cleanerId: 'cl-1' });
    expect(sendAdminNewCleanerEmail).toHaveBeenCalledTimes(1);
    expect(sendAdminNewCleanerEmail).toHaveBeenCalledWith('cl-1');
  });

  it('does not e-mail the admins when the insert fails', async () => {
    m(createCleaner).mockResolvedValue({ data: null, error: { code: 'XX000' } });

    const result = await createCleanerProfileAction(baseData);

    expect(result.success).toBe(false);
    expect(sendAdminNewCleanerEmail).not.toHaveBeenCalled();
  });

  it('rejects when not authenticated', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });

    const result = await createCleanerProfileAction(baseData);

    expect(result.success).toBe(false);
    expect(createCleaner).not.toHaveBeenCalled();
    expect(sendAdminNewCleanerEmail).not.toHaveBeenCalled();
  });

  it('rejects a postal code outside the service area', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      basePostalCode: '5401',
    });

    expect(result).toEqual({
      success: false,
      error: 'Postnummeret er utenfor serviceområdet vårt (Bergen).',
    });
    expect(createCleaner).not.toHaveBeenCalled();
    expect(geocodeAddress).not.toHaveBeenCalled();
  });

  it('derives base_city from the postal code, ignoring the client-supplied city', async () => {
    const result = await createCleanerProfileAction(baseData);

    expect(result).toEqual({ success: true, cleanerId: 'cl-1' });
    expect(geocodeAddress).toHaveBeenCalledWith(
      expect.objectContaining({ city: 'Bergen' })
    );
    expect(createCleaner).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ base_city: 'Bergen' })
    );
  });

  it('strips formatting from the tax id and bank account before saving', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      taxId: '018190 00553',
      bankAccount: '1234.56.78903',
    });

    expect(result.success).toBe(true);
    expect(createCleaner).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ tax_id: '01819000553', bank_account: '12345678903' })
    );
  });

  it('rejects a bank account that is not 11 digits', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      bankAccount: '1234567890',
    });

    expect(result).toEqual({ success: false, error: 'Kontonummer må være 11 siffer' });
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('rejects a 9-digit tax id for an individual', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      taxId: '123456789',
    });

    expect(result).toEqual({ success: false, error: 'Fødselsnummer må være 11 siffer' });
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('rejects a bank account with a wrong check digit', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      bankAccount: '12345678901',
    });

    expect(result).toEqual({
      success: false,
      error: 'Kontonummeret er ikke gyldig. Sjekk at du har skrevet det riktig.',
    });
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('rejects a fødselsnummer with a wrong control digit', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      taxId: '01819000554',
    });

    expect(result).toEqual({
      success: false,
      error: 'Fødselsnummeret er ikke gyldig. Sjekk at du har skrevet det riktig.',
    });
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('rejects an organisasjonsnummer with a wrong check digit', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      businessType: 'business',
      taxId: '123456789',
      businessName: 'Vask AS',
      businessAddress: 'Vaskeveien 1, 5003 Bergen',
    });

    expect(result).toEqual({
      success: false,
      error: 'Organisasjonsnummeret er ikke gyldig. Sjekk at du har skrevet det riktig.',
    });
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('requires business name and address for a registered business', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      businessType: 'business',
      taxId: '123456785',
      businessName: 'Vask AS',
      businessAddress: '',
    });

    expect(result.success).toBe(false);
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('stores the washing machine details as numbers and enum', async () => {
    await createCleanerProfileAction(baseData);

    expect(createCleaner).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        machine_brand: 'Miele',
        machine_capacity_kg: 8,
        machine_year: 2020,
        machine_condition: 'good',
        has_dryer: false,
        machine_photo_path: 'user-1/registration.jpg',
      })
    );
  });

  it('stores the chosen pickup weekdays instead of hard-coding all seven', async () => {
    await createCleanerProfileAction({
      ...baseData,
      weeklySchedule: { mon: false, tue: true, wed: false, thu: true, fri: false, sat: true, sun: false },
    });

    expect(createCleaner).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        weekly_schedule: { mon: false, tue: true, wed: false, thu: true, fri: false, sat: true, sun: false },
      })
    );
    const payload = m(createCleaner).mock.calls[0][1];
    expect('is_accepting_orders' in payload).toBe(false);
  });

  it('rejects a schedule with no pickup weekdays, before any lookup', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      weeklySchedule: { mon: false, tue: false, wed: false, thu: false, fri: false, sat: false, sun: false },
    });

    expect(result).toEqual({ success: false, error: 'Velg minst én dag du tar imot henting' });
    expect(getCleanerByUserId).not.toHaveBeenCalled();
    expect(geocodeAddress).not.toHaveBeenCalled();
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('rejects a stale session that has no schedule at all', async () => {
    // A session persisted before step 4 asked for weekdays has no key at all.
    const withoutSchedule: Record<string, unknown> = { ...baseData };
    delete withoutSchedule.weeklySchedule;

    const result = await createCleanerProfileAction(
      withoutSchedule as unknown as CleanerOnboardingData
    );

    expect(result).toEqual({ success: false, error: 'Velg minst én dag du tar imot henting' });
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('rejects a non-integer machine capacity', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      machineCapacityKg: '7.5',
    });

    expect(result.success).toBe(false);
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('stores the optional note to the driver, null when blank', async () => {
    await createCleanerProfileAction({ ...baseData, baseSpecialInstructions: '  2. etasje  ' });
    expect(createCleaner).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({ base_special_instructions: '2. etasje' })
    );

    await createCleanerProfileAction({ ...baseData, baseSpecialInstructions: '   ' });
    expect(createCleaner).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({ base_special_instructions: null })
    );
  });

  it('rejects when the user already has a cleaner profile', async () => {
    m(getCleanerByUserId).mockResolvedValue({ id: 'cl-existing' });

    const result = await createCleanerProfileAction(baseData);

    expect(result).toEqual({ success: false, error: 'Du har allerede en renserprofil' });
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('rejects a tax id that is already on another cleaner, before geocoding', async () => {
    m(isTaxIdTaken).mockResolvedValue(true);

    const result = await createCleanerProfileAction(baseData);

    expect(result).toEqual({
      success: false,
      error:
        'Fødselsnummeret er allerede registrert på en annen renserkonto. Ta kontakt med oss hvis du mener dette er feil.',
    });
    expect(isTaxIdTaken).toHaveBeenCalledWith('01819000553');
    expect(geocodeAddress).not.toHaveBeenCalled();
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('uses the organisasjonsnummer wording for a business', async () => {
    m(isTaxIdTaken).mockResolvedValue(true);

    const result = await createCleanerProfileAction({
      ...baseData,
      businessType: 'business',
      taxId: '123456785',
      businessName: 'Vask AS',
      businessAddress: 'Vaskeveien 1, 0150 Oslo',
    });

    expect(result).toEqual({
      success: false,
      error:
        'Organisasjonsnummeret er allerede registrert på en annen renserkonto. Ta kontakt med oss hvis du mener dette er feil.',
    });
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('maps a unique violation from the insert to the tax id message', async () => {
    m(createCleaner).mockResolvedValue({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "cleaners_tax_id_key"',
      },
    });

    const result = await createCleanerProfileAction(baseData);

    expect(result).toEqual({
      success: false,
      error:
        'Fødselsnummeret er allerede registrert på en annen renserkonto. Ta kontakt med oss hvis du mener dette er feil.',
    });
  });

  it('keeps the generic message for other insert errors', async () => {
    m(createCleaner).mockResolvedValue({
      data: null,
      error: { code: '23514', message: 'check constraint violated' },
    });

    const result = await createCleanerProfileAction(baseData);

    expect(result).toEqual({
      success: false,
      error: 'Kunne ikke opprette renserprofil. Vennligst prøv igjen.',
    });
  });

  it('rejects when the machine photo is not in the bucket, whatever the client says', async () => {
    m(equipmentPhotoExists).mockResolvedValue(false);

    const result = await createCleanerProfileAction(baseData);

    expect(result.success).toBe(false);
    expect(equipmentPhotoExists).toHaveBeenCalledWith('user-1/registration.jpg');
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('rejects when storage cannot be asked about the photo', async () => {
    m(equipmentPhotoExists).mockResolvedValue(null);

    expect((await createCleanerProfileAction(baseData)).success).toBe(false);
    expect(createCleaner).not.toHaveBeenCalled();
  });

  it('rejects a missing dryer answer', async () => {
    const result = await createCleanerProfileAction({
      ...baseData,
      hasDryer: undefined as unknown as boolean,
    });

    expect(result.success).toBe(false);
    expect(createCleaner).not.toHaveBeenCalled();
  });
});

describe('checkTaxIdAvailabilityAction', () => {
  it('normalises the tax id to digits and reports what the lookup says', async () => {
    m(isTaxIdTaken).mockResolvedValue(true);

    const result = await checkTaxIdAvailabilityAction({
      taxId: '018190 00553',
      businessType: 'individual',
    });

    expect(result).toEqual({ taken: true });
    expect(isTaxIdTaken).toHaveBeenCalledWith('01819000553');
  });

  it('reports not taken when the lookup finds nothing', async () => {
    const result = await checkTaxIdAvailabilityAction({
      taxId: '01819000553',
      businessType: 'individual',
    });

    expect(result).toEqual({ taken: false });
    expect(isTaxIdTaken).toHaveBeenCalledWith('01819000553');
  });

  it('skips the lookup when the caller is not a cleaner', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await checkTaxIdAvailabilityAction({
      taxId: '01819000553',
      businessType: 'individual',
    });

    expect(result).toEqual({ taken: false });
    expect(isTaxIdTaken).not.toHaveBeenCalled();
  });

  it('skips the lookup when the tax id has the wrong length for the business type', async () => {
    const result = await checkTaxIdAvailabilityAction({
      taxId: '01819000553',
      businessType: 'business',
    });

    expect(result).toEqual({ taken: false });
    expect(isTaxIdTaken).not.toHaveBeenCalled();
  });

  it('skips the lookup when the tax id fails the checksum', async () => {
    const result = await checkTaxIdAvailabilityAction({
      taxId: '01819000554',
      businessType: 'individual',
    });

    expect(result).toEqual({ taken: false });
    expect(isTaxIdTaken).not.toHaveBeenCalled();
  });
});

describe('saveMachinePhotoAction', () => {
  const INPUT = { imageBase64: '/9j/4AAA' };

  it('stores the photo at the user\'s fixed path, then returns the recognition result', async () => {
    m(recognizeWashingMachine).mockResolvedValue({
      status: 'ok',
      suggestion: { brandModel: 'Bosch Serie 6', capacityKg: 9, year: null, condition: 'good' },
    });

    const result = await saveMachinePhotoAction(INPUT);

    expect(uploadEquipmentPhoto).toHaveBeenCalledWith('user-1/registration.jpg', '/9j/4AAA');
    expect(recognizeWashingMachine).toHaveBeenCalledWith({ data: '/9j/4AAA', mediaType: 'image/jpeg' });
    expect(result).toEqual({
      saved: true,
      recognition: {
        status: 'ok',
        suggestion: { brandModel: 'Bosch Serie 6', capacityKg: 9, year: null, condition: 'good' },
      },
    });
  });

  it('keeps the photo saved when the recognition is unavailable', async () => {
    const result = await saveMachinePhotoAction(INPUT);

    expect(result).toEqual({ saved: true, recognition: { status: 'unavailable' } });
  });

  it('stores nothing when the caller is not a cleaner', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await saveMachinePhotoAction(INPUT);

    expect(result).toEqual({ saved: false, recognition: { status: 'unavailable' } });
    expect(uploadEquipmentPhoto).not.toHaveBeenCalled();
    expect(recognizeWashingMachine).not.toHaveBeenCalled();
  });

  it('skips the recognition when the photo could not be stored', async () => {
    m(uploadEquipmentPhoto).mockResolvedValue(false);

    const result = await saveMachinePhotoAction(INPUT);

    expect(result.saved).toBe(false);
    expect(recognizeWashingMachine).not.toHaveBeenCalled();
  });

  it('stores nothing for a rate-limited caller', async () => {
    m(isRateLimited).mockResolvedValue(true);

    expect((await saveMachinePhotoAction(INPUT)).saved).toBe(false);
    expect(uploadEquipmentPhoto).not.toHaveBeenCalled();
  });
});
