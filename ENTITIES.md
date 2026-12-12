# NooraCare Entity Model

**Global Notes:**

- All timestamp fields (`created_at`, `updated_at`) default to `now()` unless specified otherwise
- All `updated_at` fields automatically update on every record change
- Prices are stored in øre (1/100 NOK) and include VAT

---

## Core Entities

### User

**Description:** Base authentication entity for all platform users.

**Fields:**

- `id` (uuid, PK) - Unique identifier (Supabase Auth UUID)
- `email` (string, unique, required) - User email
  - **Validation:** max 255 chars
- `phone` (string, unique, required) - Phone number
- `full_name` (string, required) - Full name
  - **Validation:** Min 2 chars, max 100 chars
- `role` (enum → [UserRole](#userrole), required) - User role
  - **Default:** `customer`
- `created_at` (timestamp) - Account creation timestamp
- `updated_at` (timestamp) - Last update timestamp
- `last_login_at` (timestamp, nullable) - Last login timestamp
- `deleted_at` (timestamp, nullable) - Soft delete timestamp
  - **Note:** When set, user is marked as deleted but data retained for compliance
  - **Business Rule:** Anonymize PII (email → deleted_[id]@deleted.com, phone → null, full_name → "Deleted User") while preserving transactional data

**Relationships:**

- Has one Customer profile (if role = customer)
- Has one Cleaner profile (if role = cleaner)
- Has one Admin profile (if role = admin)
- Has one Driver profile (if role = driver)

**Indexes:**

- Unique: email, phone
- Index: role

---

### Customer

**Description:** Extended profile for customer users.

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `user_id` (uuid, FK → [User](#1-user).id, unique, required) - Reference to User
  - **On Delete:** CASCADE
- `email_preferences` (JSONB, default `{}`) - Optional e-mails the customer turned off: `{ <kind>: false }` with the kinds in `lib/config/email-preferences.ts`; a missing key means the e-mail is sent
- `created_at` (timestamp) - Profile creation timestamp
- `updated_at` (timestamp) - Last update timestamp
- `deleted_at` (timestamp, nullable) - Soft delete timestamp
  - **Note:** Set when parent User is deleted. Preserves order/payment history for accounting compliance.

**Relationships:**

- Belongs to User
- Has many Subscriptions (only one active/paused at a time)
- Has many Orders

**Indexes:**

- Unique: user_id

---

### Cleaner

**Description:** Extended profile for cleaner users.

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `user_id` (uuid, FK → [User](#1-user).id, unique, required) - Reference to User
  - **On Delete:** CASCADE
- `display_name` (string, required) - Public display name
  - **Validation:** Min 2 chars, max 100 chars
- `profile_image_url` (string, nullable) - Profile/logo URL
  - **Validation:** max 500 chars
- `bio` (text, nullable) - About/bio section
  - **Validation:** Max 1000 chars
- `verification_status` (enum → [CleanerVerificationStatus](#cleanerverificationstatus), required) - Verification status
  - **Default:** `pending`
- `business_type` (enum → [CleanerBusinessType](#cleanerbusinesstype), required) - Business type
- `tax_id` (string, unique, required) - Personal number or Organization number
- `business_name` (string, nullable) - Company name
  - **Validation:** Required if `business_type = 'business'`, max 200 chars
- `business_address` (text, nullable) - Registered business address
  - **Validation:** Required if `business_type = 'business'`, max 300 chars
  - **Note:** Stored as text for MVP. Contains legal business registration address for accounting/compliance purposes.
- `bank_account` (string, required) - Norwegian bank account
  - **Validation:** 11 digits with a valid MOD11 check digit (`validateBankAccount` in `lib/validation/cleaner.ts`); the DB only checks the 11 digits
- `base_street` (string, required) - Base operation street address
  - **Validation:** Min 3 chars, max 200 chars
- `base_postal_code` (string, required) - Base operation postal code
  - **Validation:** Exactly 4 digits
- `base_city` (string, required) - Base operation city
  - **Derived:** From `base_postal_code` via `getCityFromPostalCode` — never free-typed. Enforced in the onboarding UI and in `createCleanerProfileAction`.
  - **MVP Constraint:** Must be 'Bergen' or 'Oslo'
- `base_country` (string, required) - Base operation country
  - **Default:** `'Norway'`
  - **Validation:** Max 100 chars
- `base_special_instructions` (text, nullable) - Permanent access instructions for base location (not asked in onboarding while cleaners do their own pickup/delivery; shown on the dormant driver route)
  - **Validation:** Max 500 chars
- `experience_level` (enum → [CleanerExperienceLevel](#cleanerexperiencelevel), required) - Experience level
- `machine_brand` (string, nullable) - Washing machine brand and model from onboarding step 3
  - **Validation:** Max 100 chars
- `machine_capacity_kg` (smallint, nullable) - Machine capacity in whole kg
  - **Validation:** > 0
- `machine_year` (smallint, nullable) - Machine model year
  - **Validation:** 1900–2100 (DB); onboarding requires ≤ current year
- `machine_condition` (enum → [CleanerMachineCondition](#cleanermachinecondition), nullable) - Self-reported machine condition
  - **Note:** All four machine fields are `NULL` for profiles created before they were stored (migration `20260916120000`).
- `has_dryer` (boolean, required) - Whether the cleaner has a tumble dryer. Adds the dryer task and photo to the equipment check and picks the text of the drying step (`dryingCleanerText` in `lib/config/washing.ts`)
  - **Default:** `false`
  - **Set by:** onboarding step 3 («Har du tørketrommel?») and the cleaner settings page. Adds the dryer task and photo to the equipment check.
- `machine_photo_path` (text, nullable) - Path in the private storage bucket `cleaner-equipment` of the washing machine photo from onboarding step 3 (`<user id>/registration.jpg`)
  - **Note:** `NULL` for profiles created before the photo was stored (migration `20261202120000`). Also decides whether the approval starts the first equipment check period (see CleanerEquipmentCheck).
- `weekly_schedule` (jsonb, required) - Weekdays the cleaner takes pickups
  - **Format:** `{"mon": true, "tue": true, "wed": true, "thu": true, "fri": true, "sat": false, "sun": false}`
  - **Default:** Mon–Fri (`DEFAULT_WEEKLY_SCHEDULE` in `lib/config/cleaner-options.ts`, same as the column default)
  - **Set by:** onboarding step 4 (pre-selected Mon–Fri, at least one day required) and the cleaner settings page. Validated by `normalizeWeeklySchedule` + `hasAnyWeekday` in `lib/validation/cleaner.ts`.
  - **Note:** Read only at matching time (`findAvailableCleaner`, `getAvailableWeekdaysForCity`); changing it never touches already-assigned orders.
- `is_accepting_orders` (boolean) - Whether cleaner is accepting new assignments
  - **Default:** `true` (not asked in onboarding)
  - **Set by:** the cleaner settings page ("Tar imot nye oppdrag") and the admin cleaner detail page `/admin/cleaners/[cleanerId]` (pause/resume button, `setCleanerAcceptingOrdersAction`).
  - **Note:** Vacation mode. When false the cleaner is excluded from matching for new assignments only; orders already assigned proceed normally.
- `created_at` (timestamp) - Profile creation timestamp
- `updated_at` (timestamp) - Last update timestamp
- `approved_at` (timestamp, nullable) - Approval timestamp
- `suspended_at` (timestamp, nullable) - Suspension timestamp
- `rejected_at` (timestamp, nullable) - When an admin rejected the application («Avvis søknaden» on `/admin/cleaners/[cleanerId]`, `rejectCleaner`)
  - **Note:** Cleared, together with `rejection_reason` and `suspended_at`, when the cleaner is later approved (`setCleanerVerificationStatus('approved')`)
- `rejection_reason` (text, nullable) - The admin's reason, shown verbatim on the cleaner dashboard's "Søknaden din ble avvist" screen
  - **Validation:** Required when rejecting, max 500 chars (`CLEANER_REJECTION_REASON_MAX` in `lib/validation/cleaner.ts`; DB CHECK of the same size)
- `deleted_at` (timestamp, nullable) - Soft delete timestamp
  - **Note:** Set when parent User is deleted. Preserves order history and financial records.
  - **Business Rule:** On deletion, anonymize sensitive fields (tax_id, bank_account, business_address) while keeping operational data

**Relationships:**

- Belongs to User
- Has many Orders (assigned orders)
- Has many CleanerEquipmentChecks

**Indexes:**

- Unique: user_id, tax_id
- Index: verification_status, base_city

---

### Admin

**Description:** Platform administrator profile.

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `user_id` (uuid, FK → User.id, unique, required) - Reference to User
- `permissions` (string[], required) - Admin permissions
- `created_at` (timestamp) - Profile creation timestamp
- `updated_at` (timestamp) - Last update timestamp

**Relationships:**

- Belongs to User

**Indexes:**

- Unique: user_id

**Note (MVP):** The application does not read or write this table — admin access is `users.role = 'admin'`, and admin accounts are managed from the admin dashboard (Administratorer section). `permissions` remains a future hook.

---

### Driver

**Description:** Minimal profile for driver users. One driver serves exactly one city; the optional start point seeds the daily route. Rows are created by admins from the admin dashboard (Sjåfører section — no self-service onboarding).

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `user_id` (uuid, FK → User.id, unique, required) - Reference to User
  - **On Delete:** CASCADE
- `city` (string, required) - The one city this driver serves
  - **MVP Constraint:** Must be 'Bergen' or 'Oslo' (app-level, like Cleaner.base_city)
- `start_latitude` (double, nullable) - Stored route start point
- `start_longitude` (double, nullable) - Stored route start point
- `start_label` (string, nullable) - Display label for the start point (e.g. "Hjemme")
  - **Note:** Ignored unless both coordinates are set; the dashboard falls back to the city centre
- `created_at` (timestamp) - Profile creation timestamp
- `updated_at` (timestamp) - Last update timestamp

**Relationships:**

- Belongs to User

**Indexes:**

- Unique: user_id

---


### PaymentAgreement

**Description:** Vipps recurring agreement records, decoupled from subscriptions. Every checkout (both recurring and one-time) creates a payment agreement. Subscriptions optionally link to a payment agreement.

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `customer_id` (uuid, FK → Customer.id, required) - Customer reference
  - **On Delete:** CASCADE
- `provider` (text, required) - Payment provider name
  - **Default:** `'vipps'`
- `provider_agreement_id` (text, unique, required) - Vipps recurring agreement ID
  - **Format:** `agr_*` (Vipps format)
- `status` (text, required) - Agreement status
  - **Values:** `'pending'`, `'active'`, `'stopped'`, `'expired'`
  - **Default:** `'pending'`
- `provider_metadata` (jsonb, nullable) - Provider-specific metadata
  - **Note:** For one-time orders, stores `order_defaults` (address, preferences, pickup date) since there's no subscription to hold them.
  - **Note:** `promo` holds the locked promo snapshot when a code was applied at checkout.
  - **Note:** `terms_consent` (always written at checkout) records what the customer accepted: `{ terms_version, accepted_at, early_start_requested: true }`. `terms_version` is `TERMS_VERSION` from `src/lib/config/terms.ts` (an ISO date bumped whenever `/salgsvilkar` changes), `accepted_at` is the server timestamp, and `early_start_requested` records the express request to start the service within the 14-day withdrawal period (angrerettloven § 22 c). Written once, never updated.
- `created_at` (timestamp) - Creation timestamp
- `activated_at` (timestamp, nullable) - When agreement was activated by user
- `stopped_at` (timestamp, nullable) - When agreement was stopped
- `updated_at` (timestamp) - Last update timestamp

**Relationships:**

- Belongs to Customer
- Has zero or one Subscription (via `subscriptions.payment_agreement_id`)
- Has many Orders (via `orders.payment_agreement_id`)

**Indexes:**

- Foreign: customer_id
- Unique: provider_agreement_id
- Index: status

---

### Subscription

**Description:** Active customer subscriptions with FLEXIBLE pricing model. Only created for recurring orders (not one-time).

**Note:**
- A customer can only have ONE active or paused subscription at a time
- Uses Vipps FLEXIBLE pricing: orders generated with NULL price, cleaner calculates after weighing laundry
- No upfront billing - each order is charged individually by cleaner
- One-time orders do NOT create a subscription - they use PaymentAgreement directly

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `customer_id` (uuid, FK → Customer.id, required) - Customer reference
- `frequency` (enum → [SubscriptionFrequency](#subscriptionfrequency), required) - Pickup frequency (weekly, biweekly, monthly)
  - **Default:** `'weekly'`
- `status` (enum → [SubscriptionStatus](#subscriptionstatus), required) - Subscription status
  - **Default:** `pending_payment`
  - **Note:** Transitions to `active` when Vipps agreement is approved
- `payment_agreement_id` (uuid, FK → PaymentAgreement.id, nullable) - Link to the Vipps payment agreement
  - **Note:** Used to resolve provider_agreement_id for Vipps API calls
- `order_defaults` (jsonb, nullable) - Order generation defaults (single source of truth)
  - **Default:** `null`
  - **Structure:**
    - `initial_address` (object) - Service address for orders:
      - `street`, `postal_code`, `city`, `country`, `special_instructions`
    - `special_instructions` (string, nullable) - Recurring pickup instructions
    - `delivery_if_absent` (string, optional) - `'leave_at_door'` or `'other'`: what the cleaner does at delivery when nobody is home. Required at checkout; missing in defaults stored before the choice existed; a removed `'call_customer'` in old defaults is copied onto orders as `NULL` by `buildOrderData`
    - `delivery_instructions` (string, optional) - The customer's free-text delivery note; set only (and required) for `'other'`
    - `location_city` (string) - Service area city ('Bergen' or 'Oslo') - used for cleaner matching
    - `default_needs_ironing` (boolean) - Default ironing preference for orders
    - `default_cleaner_id` (uuid, nullable) - Default cleaner assignment (orders can be reassigned)
    - `first_pickup_date` (string) - ISO date (YYYY-MM-DD) for first order pickup
  - **Note:** All order generation settings stored here. Individual orders can have different cleaner, address, or preferences. Customers edit `initial_address` (street, postal code, pickup instructions, coordinates) from `/dashboard/settings`; `location_city` and `default_cleaner_id` never change after checkout.
- `started_at` (timestamp, nullable) - Subscription activation timestamp
  - **Note:** Set when Vipps agreement is activated. Null while `status = 'pending_payment'`.
- `paused_at` (timestamp, nullable) - Pause timestamp
- `cancelled_at` (timestamp, nullable) - Cancellation timestamp
- `created_at` (timestamp) - Creation timestamp
- `updated_at` (timestamp) - Last update timestamp

**Relationships:**

- Belongs to Customer
- Belongs to PaymentAgreement (nullable)
- Has many Orders (generated from subscription)
- Has many Payments (per-order billing, no recurring charges)
- Default cleaner stored in order_defaults.default_cleaner_id (not a foreign key - orders can be reassigned)

**Notes:**

- **FLEXIBLE Pricing Model:** No upfront subscription charges. Orders created with `total_cost_ore = NULL`, cleaner sets price after pickup.
- **Rolling Window:** System maintains 1 upcoming order at all times. When order completes, next order is auto-generated.
- Order generation defaults stored in `order_defaults` JSONB (address, cleaner, preferences).
- See [BUSINESS_LOGIC.md](./BUSINESS_LOGIC.md#subscription-creation--order-generation-flexible-pricing) for order generation workflow.

**Indexes:**

- Foreign: customer_id, payment_agreement_id
- Index: status
- Unique: (customer_id) WHERE status IN ('pending_payment', 'active', 'paused') - enforces one active/pending subscription per customer

---

### Order

**Description:** Laundry pickup and delivery orders with FLEXIBLE pricing. Customers submit laundry, cleaners weigh and calculate price, process laundry, and it's delivered back.

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `order_number` (string, unique, required) - Human-readable order number
  - **Format:** `XXXXXX` (6-character random alphanumeric)
  - **Examples:** `'A7K2X9'`, `'P3M8NV'`
- `customer_id` (uuid, FK → [Customer](#customer).id, required) - Customer reference
  - **On Delete:** CASCADE
- `subscription_id` (uuid, FK → [Subscription](#subscription).id, nullable) - Subscription reference
  - **Note:** Set if order is part of subscription, null for one-time orders
- `payment_agreement_id` (uuid, FK → [PaymentAgreement](#paymentagreement).id, nullable) - Payment agreement reference
  - **Note:** Set on the **first** order of an agreement (created by the `agreement-activated` webhook), for both subscription and one-time checkouts; rolling-window orders carry NULL and resolve the agreement through the subscription. The webhook's idempotency check (`getOrderByPaymentAgreementId`) and the checkout success page rely on this.
- `cleaner_id` (uuid, FK → [Cleaner](#cleaner).id, nullable) - Assigned cleaner
- `status` (enum → [OrderStatus](#orderstatus), required) - Order status
  - **Default:** `pending_assignment`
- **Address (Single address - pickup = delivery):**
  - `street` (string, required) - Service address street
    - **Validation:** Min 3 chars, max 200 chars
  - `postal_code` (string, required) - Service address postal code
    - **Validation:** Exactly 4 digits
  - `city` (string, required) - Service address city
    - **Validation:** Min 2 chars, max 100 chars
  - `country` (string, required) - Service address country
    - **Default:** `'Norway'`
    - **Validation:** Max 100 chars
  - `special_instructions_address` (text, nullable) - Address-specific instructions (e.g., gate code, entrance)
    - **Validation:** Max 500 chars
- **Scheduling:**
  - `scheduled_date` (date, required) - Scheduled pickup date
    - **Validation:** Must be >= today
  - `delivery_date` (date, required) - **Estimated** delivery date shown to the customer ("Estimert levering") while the order is active. An estimate only — never a commitment and never a gate for any logic; finishing and delivering earlier is desirable. Set at order creation (pickup date + 2 days); the cleaner can change it from pickup until delivery (`updateDeliveryDateAction`, today to 30 days ahead — the customer is e-mailed and a `delivery_date_changed` event is stored) and an admin can correct it silently. On delivery completion the column is overwritten with the **actual** delivery date (`completed_at` holds the precise timestamp).
    - **Validation:** Must be >= scheduled_date
- **Pickup Details:**
  - `special_instructions` (text, nullable) - One-time order notes
    - **Validation:** Max 1000 chars
    - **Examples:** "Call when arriving", "Extra dirty items", "Handle with care"
- **Delivery:**
  - `delivery_if_absent` (text, nullable) - What the cleaner does at delivery when nobody is home: `'leave_at_door'` or `'other'` (CHECK constraint). Required at checkout (`deliveryInputError` in `lib/config/delivery.ts`); `NULL` on orders created before the choice existed and on those that had the removed `'call_customer'` — the cleaner is then told to call the customer. The customer can change it on the order page until the order is `completed` or `cancelled` (`updateOrderDeliveryAction`); admins see it read-only
  - `delivery_instructions` (text, nullable) - The customer's free-text delivery note: required for `'other'` («Annet»), `NULL` for `'leave_at_door'` (`deliveryNote` in `lib/config/delivery.ts`)
    - **Validation:** Max 500 chars
- **Service Preferences:**
  - `needs_ironing` (boolean) - The customer ordered ironing (bedding only — see `BUSINESS_LOGIC.md` "Ironing"). Set at checkout and by the customer's order edit; ironing is priced only when this is true
    - **Default:** `false`
- **Pricing (Calculated by cleaner after pickup):**
  - `actual_weight_kg` (decimal, nullable) - Actual weight after pickup
  - `pricing_notes` (text, nullable) - The cleaner's note to the customer from the wash count (max 500 characters), or the admin's note from a price override; shown to the customer
  - `price_calculated_at` (timestamp, nullable) - When the wash was counted (or the price last overridden)
  - `total_cost_ore` (integer, nullable) - Total order cost in øre
    - **Default:** `NULL` (cleaner sets after weighing)
    - **Note:** Cleaner calculates based on weight, ironing, and other factors
    - **Note:** When a promo is applied, this stores the **discounted** amount actually charged (can be below the order minimum, or `0` for a fully-discounted order)
  - `cleaner_payout_ore` (integer, nullable) - The cleaner's share of the order in øre
    - **Default:** `NULL` (stamped together with `total_cost_ore` when the cleaner prices the order; frozen with the price)
    - **Note:** `calculateOrderPrice().cleaner_payout_ore` — `cleaner_payout_percent` (70 %) of the **full** service price, i.e. **before** any promo discount; a promo never lowers it
    - **Note:** Owed only once the order is `completed`; paid monthly by bank transfer (see [BUSINESS_LOGIC.md → Cleaner Payout](./BUSINESS_LOGIC.md#cleaner-payout))
  - `promo` (jsonb, nullable) - Locked promo-code snapshot, set on the **first** order of an agreement only
    - **Default:** `NULL` (no promo)
    - **Shape:** `{ promo_code_id, code, discount_type, discount_value, max_discount_ore, discount_ore? }`
    - **Note:** Discount terms are captured at checkout (so the deal survives if the code is later changed/deactivated); `discount_ore` is filled in when the cleaner prices the order
    - **Note:** Discount is **platform-absorbed** — it reduces `total_cost_ore` but not `cleaner_payout_ore`
- **Other:**
  - `declined_by_cleaner_ids` (uuid[], nullable) - Array of cleaner IDs who declined this order
    - **Note:** Used during reassignment to prevent offering order to same cleaner again
  - `assigned_at` (timestamp, nullable) - Cleaner assignment timestamp
  - `picked_up_at` (timestamp, nullable) - Actual pickup timestamp
  - `awaiting_price_approval_at` (timestamp, nullable) - When the price started waiting for the customer's approval (re-stamped by a new count that is still above the estimate; the daily reminder reads it)
  - `price_declined_at` (timestamp, nullable) - When the customer declined the price with a message
  - `ready_to_wash_at` (timestamp, nullable) - When the wash was counted and priced
  - `in_cleaning_at` (timestamp, nullable) - When the cleaner started the wash
  - `in_drying_at` (timestamp, nullable) - When the drying started
  - `in_ironing_at` (timestamp, nullable) - When the ironing started (orders with ironing of bedding only)
  - `returned_unwashed` (boolean, default false) - The laundry is delivered back unwashed because the customer declined the price. Set in the same write that moves the order to `ready_for_delivery` with `wash_loads` 0, `total_cost_ore` 0 and `cleaner_payout_ore` 0; such an order is never charged, paid out or evaluated
  - `ready_for_delivery_at` (timestamp, nullable) - When cleaner marked laundry as ready. Each status timestamp is stamped on entry; when a status is entered again the latest entry wins.
  - `out_for_delivery_at` (timestamp, nullable) - When a driver collected from the cleaner (dormant driver flow only)
  - `completed_at` (timestamp, nullable) - Order completion timestamp
  - `cancelled_at` (timestamp, nullable) - Cancellation timestamp
  - `cancellation_reason` (text, nullable) - Reason for cancellation
    - **Validation:** Max 500 chars
    - **Note:** Written by admin cancellation (`cancelOrderAdminAction`, required there) and shown to the customer on the order page; customer cancellation leaves it `NULL`
  - `admin_notes` (text, nullable) - Internal admin notes (`/admin/orders/[orderId]` → "Interne notater")
    - **Validation:** Max 2000 chars
    - **Note:** Admin dashboard only — never rendered on a customer or cleaner surface
  - `mission_accepted_at` (timestamp, nullable) - When cleaner accepted the order
  - `created_at` (timestamp) - Order creation timestamp
  - `updated_at` (timestamp) - Last update timestamp

**Relationships:**

- Belongs to Customer
- Belongs to Subscription (nullable)
- Belongs to PaymentAgreement (nullable)
- Assigned to Cleaner
- Has many Payments (one-time payment per order)

**Notes:**

- **FLEXIBLE Pricing:** Orders created with `total_cost_ore = NULL` and `cleaner_payout_ore = NULL`. Cleaner registers the loads after pickup; both are stamped in the same write.
- **Single Address Model:** Pickup and delivery use same address (simplified from previous two-address model).
- **No Plan Reference:** Removed subscription_plans table - pricing is fully flexible.

**Indexes:**

- Unique: order_number
- Foreign: customer_id, subscription_id, payment_agreement_id, cleaner_id
- Index: status, scheduled_date
- Composite: (customer_id, created_at DESC), (cleaner_id, status)

---

### Payment

**Description:** Payment transaction records. FLEXIBLE pricing model: each order has individual payment created by cleaner after calculating price.

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `customer_id` (uuid, FK → Customer.id, required) - Customer reference
- `order_id` (uuid, FK → Order.id, nullable) - Order reference (for per-order payments)
- `subscription_id` (uuid, FK → Subscription.id, nullable) - Subscription reference (for tracking, not billing)
- `payment_type` (enum, required) - Type: `recurring`, `one_time`, `refund`
  - **Note:** In FLEXIBLE model, most payments are `one_time` per order
- `amount_ore` (integer, required) - Amount in øre
  - **Constraints:** >= 0
- `status` (enum, required) - Status: `pending`, `authorized`, `captured`, `failed`, `refunded`, `cancelled`
  - **Flow (DIRECT_CAPTURE):** pending → captured / failed / cancelled; captured → refunded (full refund only — a partial refund keeps `captured` and records `refund_amount_ore`)
  - **Note:** `authorized` is only reached with RESERVE_CAPTURE, which the platform does not use
  - **Note:** a `pending` row with `provider_reference IS NULL` older than 15 min is an *orphan* (the Vipps call never completed); the deferred agreement stop ignores it and the admin overview counts it as failed
- `payment_provider` (enum, required) - Provider: `vipps`, `stripe`, `manual`
- `provider_reference` (string, nullable) - Merchant reference for webhook lookups
  - **Recurring API:** Vipps charge ID (chr_Xyz789)
  - **Indexed:** For fast webhook processing
- `provider_metadata` (jsonb, nullable) - Complete provider response data (single source of truth)
  - **Recurring:** `{"vipps_agreement_id": "agr_Abc123", "vipps_charge_id": "chr_Xyz789", "vipps_transaction_id": "txn_Def456", "vipps_status": "CHARGED"}`
  - **Note:** Stores all provider-specific details for debugging, reconciliation, and audit trail.
- `authorized_at` (timestamp, nullable) - Authorization timestamp (when funds reserved via RESERVE_CAPTURE)
- `captured_at` (timestamp, nullable) - Capture timestamp (when funds actually captured)
- `failed_at` (timestamp, nullable) - Failure timestamp
- `failure_reason` (text, nullable) - Failure reason
- `cancelled_at` (timestamp, nullable) - Cancellation timestamp (Vipps charge-canceled webhook)
- `refunded_at` (timestamp, nullable) - Refund timestamp
- `refund_amount_ore` (integer, nullable) - Refund amount in øre
  - **Constraints:** >= 0
- `refund_reason` (text, nullable) - Refund reason
- `created_at` (timestamp) - Payment creation timestamp
- `updated_at` (timestamp) - Last update timestamp

**Relationships:**

- Belongs to Customer
- Belongs to Order (nullable, for per-order payments)
- Belongs to Subscription (nullable, for association only)

**Notes:**

- **FLEXIBLE Pricing Model:** No upfront subscription billing. Cleaner creates individual charge per order after calculating price.
- **Vipps API:** Platform uses the Recurring API for both agreements and per-order charges.
- See [BUSINESS_LOGIC.md](./BUSINESS_LOGIC.md#payment-processing) for payment workflows.

**Indexes:**

- Index: provider_reference (for webhook lookups)
- Foreign: customer_id, order_id, subscription_id
- Index: status, payment_provider, payment_type, created_at
- Composite: (customer_id, created_at DESC), (subscription_id, created_at DESC)

---

### PromoCode

**Description:** Discount codes a customer can apply at checkout. Codes are **shared** (one code, many customers) but each customer may redeem a given code only **once**. The discount applies to the **first order** of an agreement and is **platform-absorbed** (cleaner payout is unaffected).

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `code` (string, unique, required) - The code customers type
  - **Note:** Stored uppercase; matched case-insensitively
- `discount_type` (enum → [PromoDiscountType](#promodiscounttype), required) - `percentage` or `fixed`
- `discount_value` (integer, required) - Percentage (1–100) for `percentage`, or amount in øre for `fixed`
  - **Constraints:** > 0
- `max_discount_ore` (integer, nullable) - Optional cap for percentage codes (in øre)
  - **Constraints:** >= 0; `NULL` = no cap
- `active` (boolean, required) - Whether the code can be redeemed
  - **Default:** `true`
- `valid_from` (timestamp, nullable) - Start of validity window (`NULL` = no start bound)
- `valid_until` (timestamp, nullable) - End of validity window (`NULL` = no expiry)
- `max_redemptions` (integer, nullable) - Optional global cap on total redemptions
  - **Constraints:** >= 0; `NULL` = unlimited
- `created_at` (timestamp) - Creation timestamp
- `updated_at` (timestamp) - Last update timestamp

**Relationships:**

- Has many PromoCodeRedemptions

**Notes:**

- **Validation** (at checkout): exists → active → within validity window → global cap not reached → not already redeemed by this customer.
- Managed in the admin dashboard at `/admin/promo-codes` (list, create, edit, activate/deactivate; redemptions listed per code). Editing or deactivating a code never changes discount snapshots already locked at checkout.

**Indexes:**

- Unique: code
- Index: code

---

### PromoCodeRedemption

**Description:** Ledger of promo-code usage. One row per `(promo_code_id, customer_id)` enforces "once per customer"; the row count for a code enforces `max_redemptions`.

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `promo_code_id` (uuid, FK → [PromoCode](#promocode).id, required) - Redeemed code
  - **On Delete:** CASCADE
- `customer_id` (uuid, FK → [Customer](#customer).id, required) - Redeeming customer
  - **On Delete:** CASCADE
- `payment_agreement_id` (uuid, FK → [PaymentAgreement](#paymentagreement).id, nullable) - Agreement the redemption belongs to
  - **On Delete:** SET NULL
- `order_id` (uuid, FK → [Order](#order).id, nullable) - First order the discount was stamped onto
  - **On Delete:** SET NULL
- `redeemed_at` (timestamp) - Redemption timestamp

**Relationships:**

- Belongs to PromoCode
- Belongs to Customer

**Notes:**

- **Recorded at first-order generation** (agreement activated), not at checkout — so abandoned checkouts don't consume a customer's single use.
- **Idempotent:** the `UNIQUE(promo_code_id, customer_id)` constraint makes webhook retries safe.

**Indexes:**

- Unique: (promo_code_id, customer_id)
- Foreign/Index: promo_code_id, customer_id

---

### OrderEvaluation

**Description:** A customer's answers to the evaluation form (`/evaluering/<order id>`), linked from the evaluation e-mail sent the day after every delivery. One row per order.

**Fields:**

- `id` (UUID, PK)
- `order_id` (UUID, FK → orders, UNIQUE, ON DELETE CASCADE) - The evaluated order
- `customer_id` (UUID, FK → customers, ON DELETE CASCADE) - Copied from the order at submit time
- `form_version` (text) - `EVALUATION_FORM_VERSION` when answered
- `answers` (JSONB) - One key per question that was asked, id from `lib/config/evaluation.ts` (all twelve the first time a customer answers, five afterwards); numbers for scales and prices (whole kroner), option values for choices, text or null for free text
- `created_at` (timestamp)

**Notes:**

- Written only by `submitEvaluationAction` with the service role; RLS is enabled with no policies and anon/authenticated hold no grants.
- The cleaner rating is derived, not stored: `getCleanerRating` averages `answers.satisfaction` over the evaluations of orders with that `cleaner_id`. The cleaner sees it from 3 ratings (`CLEANER_RATING_MIN_COUNT`).

### OrderEvent

**Description:** The order feed (table `order_events`): one row for every status change and every decision on an order. Shown as a timeline to the admin, the cleaner and the customer.

**Fields:**

- `id` (UUID, PK)
- `order_id` (UUID, FK → orders, ON DELETE CASCADE)
- `type` (text) - `status_changed`, `wash_counted`, `price_overridden`, `price_approved`, `price_declined`, `returned_unwashed`, `damage_documented`, `delivery_date_changed`
- `actor_role` (text) - `customer`, `cleaner`, `admin` or `system` (CHECK constraint)
- `actor_user_id` (UUID, nullable) - `users.id` of the person; NULL for `system`
- `data` (JSONB) - Per type, shapes in `src/lib/config/order-events.ts`: `status_changed` `{ from, to }`; `wash_counted` `{ wash_loads, ironed_bedding_sets, full_price_ore, discount_ore, total_cost_ore, note, needs_approval }`; `price_overridden` `{ wash_loads, ironed_bedding_sets, total_cost_ore, note }`; `price_approved` `{}`; `price_declined` `{ choice, message }`; `returned_unwashed` `{}`; `damage_documented` `{ count }`; `delivery_date_changed` `{ from, to }`
- `created_at` (timestamp)

**Notes:**

- `status_changed` rows are written by the trigger `log_order_status_change` (AFTER INSERT OR UPDATE OF status ON orders), never by application code. Everything else is written with `addOrderEvent` (`lib/database/order-events.ts`).
- Service role only: RLS is enabled with no policies and anon/authenticated hold no grants.
- Never stores a name or an e-mail address. The cleaner's note and the customer's message are stored as written.
- Index on `(order_id, created_at)`; the feed is read oldest first.

### CleanerEquipmentCheck

**Description:** One submitted equipment check of a cleaner (`/dashboard/cleaner/equipment-check`): the tasks they confirmed and the photos they took.

**Fields:**

- `id` (UUID, PK) - Made up by the form when it opens; the photos are stored under it
- `cleaner_id` (UUID, FK → cleaners, ON DELETE CASCADE)
- `submitted_at` (timestamp) - The check is valid for `EQUIPMENT_CHECK_INTERVAL_DAYS` days from here
- `had_dryer` (boolean) - `cleaners.has_dryer` at submit time
- `confirmed_tasks` (JSONB) - Array of task ids from `EQUIPMENT_CHECK_TASKS` (`lib/config/equipment-check.ts`)
- `photos` (JSONB) - `{ "<photo kind>": "<storage path>" }`, kinds from `EQUIPMENT_CHECK_PHOTOS`; paths in the bucket `cleaner-equipment` (`<user id>/checks/<check id>/<kind>.jpg`)
- `rejected_at` (timestamp, nullable) / `rejection_reason` (text, nullable, max 500) - Set together when an admin rejects the check

**Notes:**

- View `cleaner_latest_equipment_checks`: the newest row per cleaner (`security_invoker`).
- Whether a cleaner may get orders is derived, never stored: `equipmentCheckStatus` in `lib/config/equipment-check.ts`.
- Written only with the service role; RLS is enabled with no policies and anon/authenticated hold no grants. The bucket has no storage policies.

**Indexes:** (`cleaner_id`, `submitted_at` DESC)

### OrderDamageReport

**Description:** One damaged piece of laundry the cleaner documented before the wash (table `order_damage_reports`): a photo and an optional note. Shown to the cleaner, the customer (order page) and the admin (order page).

**Fields:**

- `id` (UUID, PK) - Made up by the cleaner's browser; also the file name of the photo
- `order_id` (UUID, FK → orders, ON DELETE CASCADE)
- `photo_path` (text) - Path in the private storage bucket `order-damage-photos` (`<order id>/<report id>.jpg`)
- `note` (text, nullable, max 500) - The cleaner's note
- `created_at` (timestamp)

**Notes:**

- Added and removed only by the order's cleaner (`addDamageReportAction` / `deleteDamageReportAction`) while the order is in `PRE_WASH_STATUSES`; read-only once the wash has started. At most `DAMAGE_REPORTS_MAX_PER_ORDER` (10) per order (`lib/config/damage-reports.ts`).
- Written only with the service role; RLS is enabled with no policies and anon/authenticated hold no grants. The bucket has no storage policies; pages show a photo through a signed URL valid for one hour.

**Indexes:** (`order_id`, `created_at`)

### RateLimitHit

**Description:** Fixed-window counters behind `isRateLimited` (`lib/utils/rate-limit.ts`). Not linked to any entity; rows older than a day are deleted by `rate_limit_hit` on every call.

**Fields:**

- `key` (text, PK part) - `<action>:<sha256 prefix of the IP address or user id>` — never a raw IP
- `window_start` (timestamp, PK part) - Start of the fixed window
- `hits` (integer) - Calls counted in that window

**Notes:**

- Written only through the `rate_limit_hit(p_key, p_window_seconds)` function with the service role; RLS is enabled with no policies and anon/authenticated hold no grants.

### WaitlistSignup

**Description:** Pre-launch waitlist that the coming-soon pages collected (`/` for customers, `/bli-renser` for cleaners) until launch; nothing writes to it any more. Standalone — not linked to users. Delete the table's rows no later than six months after launch (promised in `/personvern#venteliste`).

**Fields:**

- `id` (uuid, PK) - Unique identifier
- `email` (varchar(255), required) - Lowercased, trimmed
- `audience` (text, required) - `customer` | `cleaner`
- `city` (text, required) - `bergen` | `oslo`
- `created_at` (timestamp) - Signup time (also the consent timestamp — there is no checkbox; submitting the form is the consent, and the line under the button states exactly what it covers: one e-mail when we open, no newsletter)
- `offer_eligible` (boolean, required, default false) - `true` on the first 50 customer signups, set by the `waitlist_signups_mark_offer_eligible` BEFORE INSERT trigger (advisory-locked count of eligible rows) and never recomputed; cleaner rows are always `false`. The launch promo code goes to `WHERE offer_eligible`.

**Notes:**

- Was written only by the (now deleted) waitlist server action via the service role; RLS is enabled with no policies and anon/authenticated hold no grants.
- Signing up twice is a silent no-op (`UNIQUE(email, audience)` + upsert ignoring duplicates), so the form never reveals whether an email is already listed.
- Deleting an eligible row (consent withdrawn) frees the spot for the next *new* customer signup; the existing 51st row is not promoted.

**Indexes:**

- Unique: (email, audience)

---

**Note:** Customer e-mails are sent through Resend and not stored in the database — the Resend dashboard is the delivery log, and duplicate suppression uses Resend idempotency keys rather than a `*_sent_at` column (see BUSINESS_LOGIC.md → Customer E-mails).

---

## Enums

### UserRole

- `customer`
- `cleaner`
- `driver` - Picks up and delivers laundry. Minimal profile in `drivers` (one city + optional route start); accounts and profiles are created by admins from the admin dashboard (never self-service). Dormant in the first version — cleaners do pickup and delivery.
- `admin`

### CleanerVerificationStatus

- `pending` - Application submitted, awaiting review
- `approved` - Verified and active
- `rejected` - Application rejected by an admin with a reason (`rejected_at`, `rejection_reason`); can still be approved later
- `suspended` - Temporarily suspended

### CleanerBusinessType

- `individual` - Private individual
- `business` - Registered company

### CleanerExperienceLevel

- `beginner` - New to cleaning
- `some` - 1-2 years
- `experienced` - 3-5 years
- `expert` - 5+ years
- `professional` - Professional cleaning business

### CleanerMachineCondition

- `excellent` - Like new
- `very_good` - Minimal wear
- `good` - Normal wear
- `fair` - Some visible wear

### SubscriptionStatus

- `pending_payment` - Awaiting initial payment confirmation
- `active` - Subscription is active and generating orders
- `paused` - Temporarily paused by customer
- `cancelled` - Cancelled by customer or admin
- `expired` - Subscription period has ended

### SubscriptionFrequency

- `weekly` - Every week
- `biweekly` - Every 2 weeks
- `monthly` - Every month
- `on_demand` - As requested

### OrderStatus

- `pending_assignment` - Waiting for cleaner assignment (edge case: no available cleaners)
- `pickup_scheduled` - Cleaner assigned and pickup scheduled
- `picked_up` - Laundry picked up, at the cleaner, not counted yet
- `awaiting_price_approval` - Counted; the price is above the customer's estimate and waits for the customer's answer
- `price_declined` - The customer declined the price with a message; the cleaner counts again or returns the laundry unwashed
- `ready_to_wash` - Counted and priced, the wash is not started
- `in_cleaning` - Being washed
- `in_drying` - Washed, being dried (every order; entered from `in_cleaning`). The cleaner's instructions depend on `cleaners.has_dryer`
- `in_ironing` - Dried, being ironed (orders with ironing of bedding only; entered from `in_drying`)
- `ready_for_delivery` - Laundry cleaned and charged, ready to be delivered
- `out_for_delivery` - Driver collected from cleaner, en route to customer (driver flow only)
- `completed` - Clean laundry delivered to customer (final state)
- `cancelled` - Order cancelled (final state)

Groups of statuses used in code (`PRE_PICKUP_STATUSES`, `AT_CLEANER_STATUSES`, …) are defined once in `src/lib/utils/order-status.ts`.

### PromoDiscountType

- `percentage` - `discount_value` is a percentage (1–100), optionally capped by `max_discount_ore`
- `fixed` - `discount_value` is a fixed amount in øre

---

## Database Constraints & Validation

### Database-Level Constraints (Enforced by PostgreSQL)

**CHECK Constraints:**
- `Order`: `delivery_date >= scheduled_date` while the order is not `completed` - the delivery estimate cannot be before pickup. A completed order carries the actual delivery date, which may be earlier when the cleaner picked up ahead of schedule
- `PromoCode`: `discount_type IN ('percentage','fixed')`, `discount_value > 0`, `max_discount_ore >= 0` (or NULL), `max_redemptions >= 0` (or NULL)

**Unique Partial Indexes:**
- `Subscription`: `(customer_id) WHERE status IN ('pending_payment', 'active', 'paused')` - Only one active/pending subscription per customer

**Unique Constraints:**
- `PromoCode`: `code`
- `PromoCodeRedemption`: `(promo_code_id, customer_id)` - One redemption per customer per code

**Foreign Key Cascades:**
- `Customer.user_id` → `User.id` (ON DELETE CASCADE)
- `Cleaner.user_id` → `User.id` (ON DELETE CASCADE)
- `Order.customer_id` → `Customer.id` (ON DELETE CASCADE)

### Application-Level Validation (Enforced by Code)

**Business Rules:**
- Orders cannot be assigned to cleaner with `weekly_schedule` that doesn't include the pickup weekday
- Orders cannot be assigned to cleaner with `verification_status != 'approved'`
- Cleaner cannot receive assignments if `is_accepting_orders = false`
- `business_name` and `business_address` required if `Cleaner.business_type = 'business'`
- Order number must be unique and follow format `XXXXXX` (6-character random alphanumeric)
- **FLEXIBLE Pricing:** Orders created with `total_cost_ore = NULL`, cleaner calculates price after pickup

---

## Security & Privacy

- **RLS Policies:** Customers see own data only; cleaners see assigned orders only; admins have full access
- **Driver Role (MVP):** Dedicated `driver` users run the driver dashboard (`/dashboard/driver`); dormant in the first version — only the driver role can open it (no driver accounts exist), and no UI links to it. Privileged roles (`admin`, `driver`) cannot be self-selected at signup — `handle_new_user` only honors `customer`/`cleaner` from metadata.

---

## Related Documentation

See [BUSINESS_LOGIC.md](./BUSINESS_LOGIC.md) for workflows and [DASHBOARDS.md](./DASHBOARDS.md) for UI specifications.