// NooraCare Database Types
// Generated from ENTITIES.md specification

// =============================================================================
// ENUMS
// =============================================================================

export type UserRole = 'customer' | 'cleaner' | 'driver' | 'admin';

export type CleanerVerificationStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export type CleanerBusinessType = 'individual' | 'business';

export type CleanerExperienceLevel = 'beginner' | 'some' | 'experienced' | 'expert' | 'professional';

export type CleanerMachineCondition = 'excellent' | 'very_good' | 'good' | 'fair';

export type PaymentAgreementStatus = 'pending' | 'active' | 'stopped' | 'expired';

export type SubscriptionStatus = 'pending_payment' | 'active' | 'paused' | 'cancelled' | 'expired';

export type SubscriptionFrequency = 'weekly' | 'biweekly' | 'monthly' | 'on_demand';

export type Weekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

export type OrderStatus =
  | 'pending_assignment'
  | 'pickup_scheduled'
  | 'picked_up'
  | 'awaiting_price_approval'
  | 'price_declined'
  | 'ready_to_wash'
  | 'in_cleaning'
  | 'in_drying'
  | 'in_ironing'
  | 'ready_for_delivery'
  | 'out_for_delivery'
  | 'completed'
  | 'cancelled';

export type PaymentType = 'recurring' | 'one_time' | 'refund';

export type PaymentStatus = 'pending' | 'authorized' | 'captured' | 'failed' | 'refunded' | 'cancelled';

export type PaymentProvider = 'vipps' | 'stripe' | 'manual';

export type PromoDiscountType = 'percentage' | 'fixed';

/** What the cleaner does at delivery when nobody is home (orders.delivery_if_absent). */
export type DeliveryIfAbsent = 'leave_at_door' | 'other';

// =============================================================================
// ENTITY TYPES
// =============================================================================

export interface User {
  id: string;
  email: string;
  phone: string;
  full_name: string;
  role: UserRole;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
  deleted_at: string | null;
}

export interface Customer {
  id: string;
  user_id: string;
  /** Optional e-mails the customer turned off — see lib/config/email-preferences.ts. */
  email_preferences: Partial<Record<string, boolean>>;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface WeeklySchedule {
  mon: boolean;
  tue: boolean;
  wed: boolean;
  thu: boolean;
  fri: boolean;
  sat: boolean;
  sun: boolean;
}

export interface Cleaner {
  id: string;
  user_id: string;
  display_name: string;
  profile_image_url: string | null;
  bio: string | null;
  verification_status: CleanerVerificationStatus;
  business_type: CleanerBusinessType;
  tax_id: string;
  business_name: string | null;
  business_address: string | null;
  bank_account: string;
  base_street: string;
  base_postal_code: string;
  base_city: string;
  base_country: string;
  base_special_instructions: string | null;
  // Geocoded base coordinates (null until geocoded)
  latitude: number | null;
  longitude: number | null;
  experience_level: CleanerExperienceLevel;
  // Washing machine details from onboarding step 3 (null for profiles created before they were stored)
  machine_brand: string | null;
  machine_capacity_kg: number | null;
  machine_year: number | null;
  machine_condition: CleanerMachineCondition | null;
  // Tumble dryer (onboarding step 3 / settings) — adds the dryer task and photo to the equipment check, and picks the text of the drying step
  has_dryer: boolean;
  // Storage path of the washing machine photo from onboarding (null for profiles created before it was stored)
  machine_photo_path: string | null;
  weekly_schedule: WeeklySchedule;
  is_accepting_orders: boolean;
  created_at: string;
  updated_at: string;
  approved_at: string | null;
  suspended_at: string | null;
  // Set by the admin «Avvis søknaden» action; both cleared again when the cleaner is approved
  rejected_at: string | null;
  rejection_reason: string | null;
  deleted_at: string | null;
}

export interface Admin {
  id: string;
  user_id: string;
  permissions: string[];
  created_at: string;
  updated_at: string;
}

export interface Driver {
  id: string;
  user_id: string;
  // The one city this driver serves ('Bergen' or 'Oslo'); assigned at creation
  city: string;
  // Stored route start point (null → the dashboard falls back to the city centre)
  start_latitude: number | null;
  start_longitude: number | null;
  start_label: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentAgreement {
  id: string;
  customer_id: string;
  provider: string;
  provider_agreement_id: string;
  status: PaymentAgreementStatus;
  provider_metadata: Record<string, unknown> | null;
  created_at: string;
  activated_at: string | null;
  stopped_at: string | null;
  updated_at: string;
}

export interface Subscription {
  id: string;
  customer_id: string;
  // Subscription settings
  frequency: SubscriptionFrequency;
  // Status and metadata
  status: SubscriptionStatus;
  payment_agreement_id: string | null;
  order_defaults: SubscriptionOrderDefaults | null;
  started_at: string | null;
  paused_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Order generation defaults stored in subscriptions.order_defaults
 * Contains all default values for creating orders from a subscription
 */
export interface SubscriptionOrderDefaults {
  initial_address: {
    street: string;
    city: string;
    postal_code: string;
    country: string;
    special_instructions?: string;
    // Geocoded coordinates, propagated onto each generated order (null if geocoding failed)
    latitude?: number | null;
    longitude?: number | null;
  };
  special_instructions?: string;
  // What the cleaner does at delivery when nobody is home + the customer's
  // optional delivery note. Optional: defaults stored before the question
  // existed lack them.
  delivery_if_absent?: DeliveryIfAbsent;
  delivery_instructions?: string;
  location_city: 'Bergen' | 'Oslo';
  default_needs_ironing: boolean;
  default_cleaner_id: string | null;
  first_pickup_date: string; // ISO date string (YYYY-MM-DD) - replaces recurring_weekday
  // Customer's checkout selection, stamped onto every generated order.
  // Optional: subscriptions created before the estimate flow lack it.
  customer_estimate?: CustomerEstimate | null;
  [key: string]: unknown; // Allow additional fields from Vipps metadata
}

/**
 * Customer's self-reported selection from checkout plus the estimate total they
 * were shown (stored in orders.customer_estimate and order_defaults JSONB).
 * Informational — the binding price is set by the cleaner after pickup.
 */
export interface CustomerEstimate {
  bags: number;
  bedding_sets: number;
  iron_everyday_items: number;
  iron_formal_items: number;
  iron_bedding: boolean;
  estimated_total_ore: number;
}

/**
 * Ironing quantities per group (stored in orders.ironing_details JSONB).
 * Bedding is counted in sets.
 */
export interface OrderIroningDetails {
  everyday: number;
  shirts_dresses: number;
  bedding: number;
}

export interface Order {
  id: string;
  order_number: string;
  customer_id: string;
  subscription_id: string | null;
  payment_agreement_id: string | null;
  cleaner_id: string | null;
  status: OrderStatus;
  // Address (single address - pickup = delivery)
  street: string;
  postal_code: string;
  city: string;
  country: string;
  special_instructions_address: string | null;
  // Geocoded pickup coordinates (null until geocoded)
  latitude: number | null;
  longitude: number | null;
  // Scheduling
  scheduled_date: string;
  delivery_date: string;
  // Pickup details
  special_instructions: string | null;
  // Delivery when nobody is home (null on orders created before the choice
  // existed) and the customer's optional delivery note
  delivery_if_absent: DeliveryIfAbsent | null;
  delivery_instructions: string | null;
  // Service preferences
  needs_ironing: boolean;
  // Customer's checkout selection + estimate (null for pre-estimate orders)
  customer_estimate: CustomerEstimate | null;
  // Laundry details (cleaner input)
  wash_loads: number;
  ironing_details: OrderIroningDetails | null;
  // Pricing (calculated by cleaner)
  actual_weight_kg: number | null;
  pricing_notes: string | null;
  price_calculated_at: string | null;
  total_cost_ore: number | null;
  // Cleaner's share in øre, stamped with total_cost_ore at pricing time (before any
  // platform-absorbed promo discount). NULL until priced. Owed once completed.
  cleaner_payout_ore: number | null;
  // Promo code applied at checkout (first order only); null if none
  promo: OrderPromo | null;
  // Other
  declined_by_cleaner_ids: string[] | null;
  assigned_at: string | null;
  picked_up_at: string | null;
  // Stamped on entry to the status (latest entry wins)
  awaiting_price_approval_at: string | null;
  price_declined_at: string | null;
  ready_to_wash_at: string | null;
  in_cleaning_at: string | null;
  in_drying_at: string | null;
  in_ironing_at: string | null;
  ready_for_delivery_at: string | null;
  out_for_delivery_at: string | null;
  // The laundry is delivered back unwashed (the customer declined the price)
  returned_unwashed: boolean;
  completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  // Internal admin notes — admin dashboard only, never shown to customers or cleaners
  admin_notes: string | null;
  mission_accepted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Payment {
  id: string;
  customer_id: string;
  order_id: string | null;
  subscription_id: string | null;
  payment_type: PaymentType;
  amount_ore: number;
  status: PaymentStatus;
  payment_provider: PaymentProvider;
  provider_reference: string | null;
  provider_metadata: Record<string, unknown> | null;
  authorized_at: string | null;
  captured_at: string | null;
  failed_at: string | null;
  failure_reason: string | null;
  cancelled_at: string | null;
  refunded_at: string | null;
  refund_amount_ore: number | null;
  refund_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface PromoCode {
  id: string;
  code: string;
  discount_type: PromoDiscountType;
  discount_value: number; // percentage 1-100, or amount in øre for fixed
  max_discount_ore: number | null; // optional cap for percentage codes
  active: boolean;
  valid_from: string | null;
  valid_until: string | null;
  max_redemptions: number | null; // optional global cap; null = unlimited
  created_at: string;
  updated_at: string;
}

export interface PromoCodeRedemption {
  id: string;
  promo_code_id: string;
  customer_id: string;
  payment_agreement_id: string | null;
  order_id: string | null;
  redeemed_at: string;
}

/** A customer's answers to the evaluation form for one order (order_evaluations). */
export interface OrderEvaluation {
  id: string;
  order_id: string;
  customer_id: string;
  /** EVALUATION_FORM_VERSION at the time of answering. */
  form_version: string;
  /** Keyed by the question ids in lib/config/evaluation.ts. */
  answers: Record<string, number | string | null>;
  created_at: string;
}

/** One submitted equipment check of a cleaner (cleaner_equipment_checks). */
export interface CleanerEquipmentCheck {
  id: string;
  cleaner_id: string;
  submitted_at: string;
  /** cleaners.has_dryer at the time of the check. */
  had_dryer: boolean;
  /** Task ids from EQUIPMENT_CHECK_TASKS in lib/config/equipment-check.ts. */
  confirmed_tasks: string[];
  /** Photo kind (lib/config/equipment-check.ts) → storage path. */
  photos: Record<string, string>;
  rejected_at: string | null;
  rejection_reason: string | null;
}

/** One damaged piece the cleaner documented before the wash (order_damage_reports). */
export interface OrderDamageReport {
  id: string;
  order_id: string;
  /** Path in the private bucket order-damage-photos: <order id>/<report id>.jpg */
  photo_path: string;
  /** The cleaner's note; null when none was written. */
  note: string | null;
  created_at: string;
}

/**
 * Locked promo snapshot stored in orders.promo and payment_agreements.provider_metadata.promo.
 * Discount terms are captured at checkout so the deal survives even if the code is later
 * deactivated or changed. discount_ore is filled in when the cleaner prices the order.
 */
export interface OrderPromo {
  promo_code_id: string;
  code: string;
  discount_type: PromoDiscountType;
  discount_value: number;
  max_discount_ore: number | null;
  discount_ore?: number; // actual discount applied (set at pricing time)
}

// =============================================================================
/**
 * Checkout consent stored in payment_agreements.provider_metadata.terms_consent.
 * Written once by createSubscriptionAction (server clock, server-side version
 * constant) and never updated. early_start_requested records that the customer
 * expressly asked for the service to start within the 14-day withdrawal period
 * and acknowledged the right lapses once the wash is completed (angrerettloven
 * § 22 c); the action rejects checkouts without it, so it is always true here.
 */
export interface TermsConsent {
  terms_version: string; // TERMS_VERSION (ISO date) at acceptance time
  accepted_at: string; // ISO timestamp, server clock
  early_start_requested: true;
}

// HELPER TYPES FOR RELATIONSHIPS
// =============================================================================

export interface UserWithProfile extends User {
  customer?: Customer;
  cleaner?: Cleaner;
  admin?: Admin;
  driver?: Driver;
}

export interface CustomerWithRelations extends Customer {
  user?: User;
  subscriptions?: Subscription[];
  orders?: Order[];
}

export interface CleanerWithRelations extends Cleaner {
  user?: User;
  orders?: Order[];
}

export interface OrderWithRelations extends Order {
  customer?: Customer;
  cleaner?: Cleaner;
  subscription?: Subscription;
  payments?: Payment[];
}

export interface SubscriptionWithRelations extends Subscription {
  customer?: Customer;
  assigned_cleaner?: Cleaner;
  orders?: Order[];
  payments?: Payment[];
}

// =============================================================================
// VIPPS PAYMENT PROVIDER METADATA TYPES
// =============================================================================

/**
 * Vipps agreement status types
 */
export type VippsAgreementStatus = 'PENDING' | 'ACTIVE' | 'STOPPED' | 'EXPIRED';

/**
 * Vipps charge status types (RESERVE_CAPTURE flow)
 */
export type VippsChargeStatus = 'PENDING' | 'DUE' | 'RESERVED' | 'CHARGED' | 'FAILED' | 'CANCELLED' | 'REFUNDED' | 'PARTIALLY_CAPTURED';

/**
 * Vipps agreement metadata structure
 * Stored in payment_agreements.provider_metadata
 */
export interface VippsAgreementMetadata {
  vipps_agreement_id: string;
  vipps_initial_charge_id?: string;
  vipps_checkout_url?: string;
  agreement_status?: VippsAgreementStatus;
  created_at?: string;
  [key: string]: unknown;
}

/**
 * Vipps payment (charge) metadata structure
 * Stored in payments.provider_metadata
 */
export interface VippsPaymentMetadata {
  vipps_agreement_id: string;
  vipps_charge_id: string;
  vipps_transaction_id?: string;
  vipps_status?: VippsChargeStatus;
  retry_count?: number;
  last_retry_at?: string;
  reserved_at?: string;
  captured_at?: string;
  [key: string]: unknown;
}

// =============================================================================
// DATABASE ROW TYPES (for Supabase client)
// =============================================================================

export type Tables = {
  users: User;
  customers: Customer;
  cleaners: Cleaner;
  admins: Admin;
  drivers: Driver;
  payment_agreements: PaymentAgreement;
  subscriptions: Subscription;
  orders: Order;
  payments: Payment;
  promo_codes: PromoCode;
  promo_code_redemptions: PromoCodeRedemption;
};

export type TableName = keyof Tables;
