# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is **NooraCare**, a peer-to-peer laundry platform that connects customers with local cleaners in Norway. The first version launches in **Bergen only**; Oslo is built but not offered (`OFFERED_CITIES` in `lib/config/postal-codes.ts`). The platform offers pickup and delivery laundry services. The first version sells one-time orders only; subscriptions are built but hidden.

The application supports four user roles:

- **Customers**: Order laundry pickups — one-time orders only in the first version. Subscriptions (recurring pickups) are built but hidden behind `SUBSCRIPTIONS_OFFERED = false` in `lib/config/subscriptions.ts`: the server turns every checkout into a one-time order and the UI shows no frequency choice or subscription wording. Keep this code; it is intentionally dormant. A customer who already has a subscription still reaches `/dashboard/subscription` to cancel it
- **Cleaners**: Accept missions, pick up at the customer, wash, and deliver back
- **Drivers** (dormant): Built to pick up and deliver along a daily optimized route, but not used in the first version — cleaners pick up and deliver, only the driver role can open the driver dashboard, and no UI links to the driver pages. Keep this code; it is intentionally unused
- **Admins**: Manage operations and platform oversight

## Development Philosophy

**This is an MVP.** Always prioritize the simplest solution that works:

- Choose simple, straightforward implementations over complex architectures
- Avoid over-engineering - build what's needed now, not what might be needed later
- Prefer existing patterns and libraries over custom solutions
- Keep code readable and maintainable rather than clever
- **Always choose the tidier path**: when two designs both work, take the one that keeps things cleanly separated and named for what they hold (e.g. a dedicated storage bucket and module per kind of data, a shared helper instead of a copy), even when reusing something that almost fits would be less code. Don't ask which one to take — pick the tidier one and say so
- **Clean up unused code**: When removing a component, function, or import, always check if it's still used elsewhere. If not, delete the file/function entirely. Don't leave dead code in the codebase.
- **Testing**: The project uses Vitest. Add unit or integration tests whenever you judge them necessary — especially for business logic, payment/webhook flows, and server actions (follow the existing patterns in `*.test.ts` files). Don't add tests for trivial changes or where setup cost outweighs the value (e.g. presentational components, given there's no component-test infra).

## Technology Stack

- **Framework**: Next.js 16 with TypeScript and App Router
- **UI**: Tailwind CSS v4
- **Runtime**: React 19.2
- **Path Aliases**: `@/*` maps to `./src/*`
- **Language**: Norwegian (locale `no`)

## Development Status

**This project is currently in the development phase.**

Key implications:
- Database changes can be made without complex migrations
- No need to backfill or preserve legacy data structures
- Breaking changes are acceptable if they improve the architecture
- Focus on clean, maintainable code over backward compatibility

## Backend & Database

- **Database**: Supabase (PostgreSQL)
- **Migrations**:
  - Always create migration files in `supabase/migrations/` instead of applying changes directly via Supabase MCP
  - Use format `YYYYMMDDHHMMSS_description.sql`
  - **IMPORTANT**: Claude must never apply migrations itself (no `supabase db push`, no Supabase MCP `execute_sql`/`apply_migration`) — only create the migration file and inform the user
  - **CI applies migrations automatically on push** — `.github/workflows/staging.yaml` runs `supabase db push` against the staging project on every push to `develop`, and `.github/workflows/production.yaml` does the same against production on every push to `main`. So once a migration file is committed and pushed, it lands on the corresponding database without any manual `db push` — see `ENVIRONMENTS.md` for the full promotion flow. This means the migration ships as soon as the branch is pushed, not only once someone runs it by hand.
- **Auth e-mails**: Supabase Auth sends through Resend (custom SMTP, `NooraCare <no-reply@nooracare.no>`). The Norwegian templates in `supabase/templates/` are the source of truth, wired into `supabase/config.toml` for local `supabase start`; the hosted projects are configured by hand — after any template/subject change, paste it into **both** dashboards. Links are token links (`{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=…&redirect_to={{ .RedirectTo }}`, verified by `app/auth/callback` with `verifyOtp`) so they work on any device — never `{{ .ConfirmationURL }}`, which only works in the browser that started the flow. Site URL, redirect allowlist, rate limit and leaked-password protection per project: `ENVIRONMENTS.md` → "Supabase Auth e-mails". No `supabase config push` anywhere
- **Schema Documentation**:
  - See `ENTITIES.md` for complete database schema, entity definitions, relationships, and data integrity rules
  - See `BUSINESS_LOGIC.md` for application workflows, operational rules, and business process definitions
  - See `DASHBOARDS.md` for role-based UI specifications (Admin, Cleaner, Customer dashboards)
  - See `ENVIRONMENTS.md` for staging/production setup, branch→environment mapping, and the env var matrix
  - See `EMAILS.md` for every e-mail the app sends (overview tables, triggers, idempotency keys, crons) and how to add one
- **Design System**:
  - See `BRANDBOOK.md` for the visual design system (colors, typography, component recipes). All UI must follow it — copy its recipes instead of inventing new styles

## Development Commands

```bash
npm run dev        # Start development server (localhost:3000)
npm run build      # Build for production
npm run start      # Start production server
npm run lint       # Run ESLint
npm test           # Run unit/integration tests (Vitest)
npm run test:watch # Run tests in watch mode
```

## Project Structure

```
src/
├── app/                    # Next.js App Router pages
│   ├── page.tsx            # Customer landing page (launched): photo hero with one «Bestill henting» button (→ /orders/wash; signed-out visitors are sent to signup first and back afterwards), the illustrated how-it-works story, the price tiles and the closing «Bestill henting» block. No testimonials until there are real ones
│   ├── opengraph-image.tsx # Social share image for /, rendered by lib/og-image.tsx (bli-renser has its own)
│   ├── not-found.tsx       # Root 404 (unmatched URLs + every notFound() call)
│   ├── robots.ts           # /robots.txt (rendered per request from the Host header): nooracare.no allows the public pages and disallows /admin, /dashboard, /orders, /auth, /api, /ingest and the onboarding steps; every other host (staging, previews, localhost) answers Disallow: /
│   ├── sitemap.ts          # /sitemap.xml: the public marketing and legal pages (SITEMAP_PATHS in lib/config/site.ts) on the canonical host
│   ├── admin/              # Admin dashboard (layout = shell + role guard; page = overview: count tiles + attention sections «I dag» / «Forsinket» / «Venter på tildeling» / «Utstyrskontroll mangler» / «Betalinger å følge opp» / «Ordre ikke generert» from lib/database/admin-attention.ts; a failed query shows an error, never 0 or an empty list)
│   │   ├── orders/         # Order list + per-order detail page (edit details, cleaner (re)assignment, «Belast på nytt» retry of a failed Vipps charge, the wash count on the cleaner's behalf (picked_up, and again while a price above the estimate waits for the customer or is declined), the «Prisgodkjenning» card (PriceDecisionControl: «Godkjenn på vegne av kunden» / «Lever tilbake uvasket», and the customer's decline text), price override of a counted order while nothing is charged, «Marker som hentet» / «Start vask» / «Marker som klar» / «Marker som levert» fallbacks, the order feed («Tidslinje», OrderTimeline), pre-pickup cancel with a customer-visible reason, internal admin_notes)
│   │   ├── cleaners/       # Cleaner list (links only) + per-cleaner detail page [cleanerId] with all onboarding data (tax id/bank account behind RevealField), the registration photo of the machine, the equipment check status and history with photos («Avvis kontrollen» → rejectEquipmentCheckAction on the newest check), orders + payout sums, and the actions: approve, reject with reason (CleanerRejectControl → rejectCleanerAction), deactivate/reactivate (verification_status), pause/resume new orders (is_accepting_orders); «Kundevurdering» = the cleaner's mean rating and count (getCleanerRating), shown from the first rating
│   │   ├── customers/      # Customer list + per-customer detail
│   │   ├── payments/       # Payment list (read-only)
│   │   ├── payouts/        # Monthly cleaner payout report (read-only): one row per cleaner for a ?month=YYYY-MM (default previous month) — completed orders (orders delivered back unwashed are listed with 0 kr), what customers paid, promo discount absorbed, stamped payout sum to transfer, bank account behind RevealField; lib/database/cleaner-payouts.ts (query, null on failure) + lib/services/cleaner-payout-report.ts (pure grouping)
│   │   ├── evaluations/    # Customer evaluations (read-only): averages per numeric question + every answer set, newest first
│   │   ├── promo-codes/    # Promo code list, create/edit, redemptions per code
│   │   ├── drivers/        # Driver list, create/edit (account + profile) — dormant, not in AdminNav
│   │   ├── admins/         # Admin user list (deactivated ones marked), create/edit, deactivate/reactivate another admin (AdminActiveButton → setAdminActiveAction)
│   │   └── view-as/        # «Se som kunde/renser»: ViewAsButton (on the customer and cleaner detail pages) + startViewAsAction / stopViewAsAction (set/clear the nc_view_as cookie)
│   ├── api/                # API routes
│   │   ├── cron/
│   │   │   ├── admin-digest/ # Daily admin digest (Vercel cron in vercel.json, 06:00 UTC, Production only): CRON_SECRET bearer check → getAdminAttention → buildAdminDigest → sendEmail (lib/email/send.ts), plain text to every admin user
│   │   │   ├── pickup-reminders/ # Daily pickup reminder (Vercel cron in vercel.json, 16:00 UTC, Production only): CRON_SECRET bearer check → getOrdersForPickupReminder(tomorrowInOslo()) → sendPickupReminderEmail per order, one at a time → { date, sent, failed } (502 when any send failed)
│   │   │   ├── evaluation-requests/ # Daily evaluation e-mail (Vercel cron in vercel.json, 09:00 UTC, Production only): CRON_SECRET bearer check → getOrdersDeliveredOn(yesterdayInOslo()) (never an order delivered back unwashed) minus getEvaluatedOrderIds → sendEvaluationRequestEmail per order, one at a time → { date, sent, skipped, failed } (502 when any send failed)
│   │   │   ├── price-approval-reminders/ # Daily price-approval reminder (Vercel cron in vercel.json, 08:00 UTC, Production only): CRON_SECRET bearer check → getOrdersForPriceApprovalReminder(todayInOslo()) (orders in awaiting_price_approval since before today, Norwegian calendar) → sendPriceApprovalReminderEmail per order, one at a time → { date, sent, failed } (502 when any send failed)
│   │   │   ├── equipment-check-reminders/ # Daily equipment check reminder (Vercel cron in vercel.json, 07:00 UTC, Production only): CRON_SECRET bearer check → getCleanersForEquipmentReminder + getLatestEquipmentChecks → equipmentCheckReminderKind → sendCleanerEquipmentCheckReminderEmail per cleaner → { date, sent, failed } (502 when any send failed)
│   │   │   └── unmatched-orders/ # Daily «Oppdrag uten renser» (Vercel cron in vercel.json, 10:00 UTC, Production only): CRON_SECRET bearer check → getOrdersWaitingForCleaner → unmatchedAlertReason → buildAdminUnmatchedOrdersEmail → sendToAdmins → { date, orders, sent }; nothing sent when no order qualifies
│   │   └── webhooks/
│   │       └── vipps/
│   │           └── recurring/ # Vipps Recurring API webhooks (agreement activation, charge events)
│   ├── auth/               # Authentication flow
│   │   ├── address/        # Address input step
│   │   ├── callback/       # Supabase e-mail link landing: `?token_hash=&type=&redirect_to=` (verifyOtp — what the templates send; the return path is the `next` inside `redirect_to`) or legacy PKCE `?code=` (exchangeCodeForSession); sanitizes ?next=; recovery links (type=recovery or next=/auth/reset-password) always go to reset-password, failures to forgot-password?expired=1
│   │   ├── error/          # Invalid/expired confirmation link (callback redirects here for non-recovery links, keeping ?next= for the login button)
│   │   ├── forgot-password/ # Password reset step 1: e-mail → resetPasswordForEmail (redirectTo = callback?next=/auth/reset-password); always shows "sent"; ?expired=1 shows the expired-link note
│   │   ├── login/          # Login page (honors ?next= for same-site paths — signed-out visitors to the order flow are sent to signup/login by proxy.ts and returned through it); "Glemt passord?" → forgot-password; sign-in and resend errors are mapped to Norwegian by lib/auth/login-errors.ts, never shown raw
│   │   ├── reset-password/ # Password reset step 2: server page requires a session (else → forgot-password?expired=1), ResetPasswordForm calls updateUser({ password }) then → /dashboard
│   │   ├── signup/         # Sign up page (passes ?next= through to the confirmation callback and to auth/success)
│   │   └── success/        # Registration success («sjekk e-posten»; its login/retry links keep ?next=)
│   ├── bli-renser/         # Cleaner landing page (page.tsx, «Registrer deg» → signup) + onboarding flow below. faq.ts = the cleaner FAQ
│   │   ├── signup/         # Account creation (+ signup/success: "check your email")
│   │   ├── (steps)/        # Route group: server layout = cleaner-only + no-profile guard; StepGuard = step order
│   │   │   ├── business/   # Step 1: business type, tax id (uniqueness pre-check), bank account
│   │   │   ├── services/   # Step 2: base address (where the cleaner washes)
│   │   │   ├── equipment/  # Step 3: required photo of the washing machine → saveMachinePhotoAction stores it (bucket cleaner-equipment, <user id>/registration.jpg) and pre-fills the fields from it; machine fields (cleaners.machine_*); «Har du tørketrommel?» (cleaners.has_dryer)
│   │   │   ├── profile/    # Step 4: display name + experience (is_accepting_orders is not asked)
│   │   │   └── confirm/    # Step 5: summary + consent → createCleanerProfileAction
│   │   └── success/        # Application submitted
│   ├── dashboard/          # User dashboards (page.tsx = customer dashboard; header gear icon → settings/)
│   │   ├── settings/       # Customer "Min konto": name + phone (users row via updateUserContact), password (browser supabase.auth.updateUser, links to /auth/forgot-password), subscription pickup address + instructions (rewrites order_defaults.initial_address, same city only, optionally copied onto the not-yet-picked-up order); emails/ = which e-mails the customer gets (switch per kind from lib/config/email-preferences.ts, five locked; signed-out visitors go through login with ?next= and come back)
│   │   ├── subscription/   # Subscription details + cancel flow — dormant while SUBSCRIPTIONS_OFFERED is false (redirects to /dashboard unless the customer already has a subscription)
│   │   ├── cleaner/        # Cleaner dashboard: page.tsx = active orders grouped by next step (Dagens runde / Kommende hentinger / Hos deg — every order between pickup and "ready", each with what to do next) + «Ledige oppdrag» (AvailableOrderList: the `pending_assignment` orders in the cleaner's city from getAvailableOrdersForCleaner, only for a cleaner who may take one; «Ta oppdraget» → acceptOrderAction; the cleaner's estimated payout as the one prominent price, the customer's price folded into «Se hva kunden betaler»; street address but no customer name, phone or instructions) + one income row + one rating row («Din vurdering»: the mean satisfaction score from getCleanerRating, a number only from CLEANER_RATING_MIN_COUNT (3) ratings, row left out when the read fails) + the equipment check: an amber «Du kan ikke ta nye oppdrag» card above the orders while the check is not valid, one row with the expiry date while it is — «Dagens runde» is one trip of pickups due today (+ overdue) AND every ready-to-deliver order, each marked Hent/Lever, ordered as the shortest round trip from the cleaner's base (`optimizeRoundTrip` in `lib/utils/route.ts`, straight-line) and «Åpne ruten» opens it in Google Maps (`buildRoundTripUrl`); [orderId]/ = the order journey Hent → Tell opp → Vask → Lever, one step card at a time: page.tsx has ONE switch (order.status) that picks the step component — PickupStep (pickup_scheduled), CountStep (picked_up: count the washes and the bedding sets to iron, note to the customer — required when the price is above the customer's estimate, which sends the order to the customer for approval instead of to "ready to wash"), AwaitingApprovalStep (awaiting_price_approval: read-only, the cleaner waits), PriceDeclinedStep (price_declined: the customer's text, then «Tell opp på nytt» = CountStep again, or «Lever tilbake uvasket»), StartWashStep (ready_to_wash: a checklist to tick before «Start vask» works), WashingStep (in_cleaning: «Vasken er ferdig – start tørking»), DryingStep (in_drying: instructions by the cleaner's has_dryer — dryingCleanerText in lib/config/washing.ts; «Tøyet er klart til levering» charges — on an order with ironing the button is «Tørkingen er ferdig – start stryking» instead), IroningStep (in_ironing: «Tøyet er klart til levering» charges; that button with its checklist and confirm is MarkReadyControl, shared by the drying and the ironing step; the checklists are startWashChecklist / READY_CHECKLIST in lib/config/washing.ts, rendered by Checklist + useChecklist in step-ui.tsx, and never stored), DeliverStep (ready_for_delivery); shared pieces in step-ui.tsx (a server component must not import its constants); «Historikk» = the order feed (OrderTimeline); in «Om ordren» the «Estimert levering» row has «Endre» from pickup until delivery (DeliveryDateRow → updateDeliveryDateAction; not rendered in «Se som»); earnings/ = monthly payout, finished orders, VAT limit; equipment-check/ = the equipment check (status, task list, photos → uploadEquipmentCheckPhotoAction / submitEquipmentCheckAction; form hidden in «Se som»); settings/ = profile + availability (is_accepting_orders) + «Jeg har tørketrommel» (has_dryer), then «Konto»: contact info (name + phone, e-mail read-only) and password — the customer page's ContactForm / PasswordForm from dashboard/settings/, password form hidden in «Se som»
│   │   └── driver/         # Driver dashboard (daily route) — dormant, driver role only
│   ├── evaluering/[orderId]/ # Customer evaluation form (public, no login — the order UUID in the link in the evaluation e-mail is the key; `?satisfaction=1…5` from the e-mail's score buttons pre-selects the first answer and nothing is saved until the customer sends the form): the full 12-question form until the customer has answered the first-time questions once, then the 5-question short form — decided server-side by `needsFullEvaluation`, never by the client; questions from lib/config/evaluation.ts, completed orders only and never one delivered back unwashed (`returned_unwashed`), one answer set per order (submitEvaluationAction, rate limited per IP) → order_evaluations
│   └── orders/             # Customer order flow (3 steps; requires an account from step 1 — proxy.ts redirects signed-out page loads under /orders via orderAuthRedirect in lib/auth/next-path.ts: the three steps → /auth/signup?next=, other order pages → /auth/login?next=)
│       ├── [orderId]/      # Order cancel (the customer cannot move the pickup date)
│       ├── details/        # Customer order details (OrderDetailsView). While the order is awaiting_price_approval the page starts with PriceApprovalCard («Godkjenn» / «Avslå» → «Lever tøyet tilbake uvasket» or «Annet» with a text); while price_declined it shows what the customer answered
│       ├── wash/           # Step 1: what to wash (bags, bedding, ironing)
│       ├── pickup/         # Step 2: address + pickup date + «Antatt levering» (pickup date + DAYS_PICKUP_TO_DELIVERY, same 15–18 window — pickup and delivery share PICKUP_TIME_RANGE) + the required «Levering» choice (what the cleaner does when nobody is home: leave at the door, or «Annet» with a required note — lib/config/delivery.ts) (the frequency section is hidden while SUBSCRIPTIONS_OFFERED is false)
│       ├── confirm/        # Step 3: review + promo code + required terms/angrerett consent + Vipps handoff
│       ├── success/        # Order success (polls getCheckoutStatusAction: DB agreement status + first-order presence; Vipps only as abort fallback while pending)
│       ├── layout.tsx      # Step route guards (redirects to /orders/wash)
│       └── actions.ts      # Server actions
├── assets/brand/          # Logo PNGs (primary/secondary/submerke, normal + negativ); favicons are app/icon.png + app/apple-icon.png
├── components/             # Reusable UI components
│   ├── auth/               # Auth components (empty)
│   ├── analytics/          # TrackSectionView — invisible IntersectionObserver marker that fires one analytics event when scrolled into view (used by HowItWorksStory); ConsentBanner (the cookie banner, mounted in the root layout, also starts/stops session replay per page) and ConsentSettingsButton (re-opens it from the privacy pages)
│   ├── coming-soon/        # Shell of the customer landing page (light hero with optional photo and an `action` slot for the «Bestill henting» button, CrossPromo); HowItWorksStory.tsx = the illustrated 5-step story. The folder name is historical — nothing is coming-soon any more
│   ├── landing/            # Navbar (legal/contact/price pages), Footer, AccountLink (client: «Logg inn» → /auth/login, or «Min side» → /dashboard once the browser finds a Supabase session; used by the customer landing shell, Navbar and the bli-renser bar — the pages stay static, nobody is redirected)
│   ├── forms/              # Form components (empty)
│   ├── layout/             # Layout components (empty)
│   ├── orders/             # Customer order page pieces (OrderDetailsView, OrderProgress, the Editable* forms) and OrderTimeline — the order feed as a list for admin, cleaner and customer (wording from lib/config/order-events.ts; `events = null` shows an error line)
│   ├── legal/              # CompanyContactCard — the company details box shared by /salgsvilkar, /personvern and /personvern-renser (values from lib/config/company.ts) — the phone row is hidden on /personvern (showPhone={false})
│   └── ui/                 # UI elements
│       ├── LogoutButton.tsx
│       ├── NavigationProgress.tsx # Top progress bar on every App Router navigation (mounted in the root layout); set from onRouterTransitionStart via lib/navigation/progress.ts, resets by itself when the navigation is done
│       └── LinkPendingIcon.tsx    # Wraps a <Link>'s icon: spinner in its place while that link's page loads (useLinkStatus). See BRANDBOOK.md §5
├── hooks/                  # Custom React hooks (empty)
├── lib/                    # Core utilities and business logic
│   ├── analytics/          # PostHog, cookieless: config.ts = host allowlist (nooracare.no, www, test), autocapture URL ignorelist, session replay blocklist, the AnalyticsEvent union (pure, tested); posthog.ts = initAnalytics() + track() + consent (acceptAnalytics / declineAnalytics / analyticsConsent / syncRecording) — the only file that imports posthog-js
│   ├── ai/                 # Claude integration: machine-recognition.ts (photo → machine suggestion, never throws), config.ts (ANTHROPIC_API_KEY)
│   ├── auth/               # requireRole/assertRole guards (require-role.ts); signup error mapping (signup-errors.ts); password-reset paths + error mapping (password-reset.ts); login error mapping (login-errors.ts); ?next= sanitizing (next-path.ts); the admin «Se som» view (view-as.ts: getViewer / requireViewer / getViewerCustomer — see Middleware)
│   ├── config/
│   │   ├── company.ts      # COMPANY (legal name, org number, postal address, phone, e-mail, Instagram/Facebook URLs) + formatOrgNumber/phoneHref/formatPostalAddress — the ONLY place these values live; footer, /kontakt, the legal pages and bli-renser/success read from it. Confirm the values before launch
│   │   ├── damage-reports.ts # Damage reports (the cleaner's photos and notes of damaged laundry before the wash): DAMAGE_REPORTS_MAX_PER_ORDER (10), DAMAGE_NOTE_MAX_LENGTH (500), damageNote / damageNoteError, DamageReportView (what the pages render). Pure
│   │   ├── delivery.ts     # The delivery choice for "nobody home": DELIVERY_IF_ABSENT_OPTIONS (leave_at_door / other), DELIVERY_QUESTION, DELIVERY_NOTE_LABEL/PLACEHOLDER, isDeliveryIfAbsent, deliveryInputError (the ONE validation rule — checkout and updateOrderDeliveryAction; a note is required for `other`), deliveryNote (the note to store: trimmed for `other`, null for the other choices), deliveryIfAbsentLabel (customer/admin), deliveryCleanerText (cleaner, incl. the "not chosen — call the customer" text for older orders), deliveryEmailSentence («Prisen er satt» e-mail). Required at checkout, stored on orders.delivery_if_absent / delivery_instructions
│   │   ├── postal-codes.ts # POSTAL_CODE_RANGES (Bergen, Oslo) + OFFERED_CITIES (['Bergen'] in the first version) — the one switch for where we operate: getCityFromPostalCode answers null for a city that is not offered, so Oslo postal codes are "outside the service area" in the order flow, address edits, cleaner onboarding and settings; serviceAreaText('og' | 'eller') renders every "vi er i …" sentence (landing badge, footer, FAQ, error messages, /salgsvilkar, share image). To open Oslo, add it to OFFERED_CITIES and bump TERMS_VERSION — keep the Oslo code, it is intentionally dormant
│   │   ├── email-preferences.ts # CUSTOMER_EMAIL_KINDS (fifteen kinds, five optional: cleaner_confirmed, pickup_reminder, picked_up, delivered, evaluation), wantsEmail(preferences, kind), cleanEmailPreferences, EMAIL_PREFERENCES_PATH. Add a new customer e-mail here
│   │   ├── equipment-check.ts # The cleaner equipment check: EQUIPMENT_CHECK_INTERVAL_DAYS (14 — the one place the interval lives), EQUIPMENT_CHECK_REMINDER_DAYS_BEFORE (3), EQUIPMENT_CHECK_TASKS / EQUIPMENT_CHECK_PHOTOS (+ equipmentCheckTasks/Photos(hasDryer)), equipmentCheckStatus(cleaner, latestCheck, now) — THE validity rule ('valid' | 'expired' | 'rejected' | 'missing'), filterByValidEquipmentCheck (the gate for taking new orders), equipmentCheckReminderKind (cron), equipmentCheckStatusText. See Equipment Check
│   │   ├── evaluation.ts   # The evaluation form: EVALUATION_QUESTIONS (id, type scale/choice/price/text, Norwegian texts, `firstTimeOnly` on the seven first-time questions), evaluationQuestions(full) (all or the five short-form questions), EVALUATION_FORM_VERSION (bump when a question changes; never reuse an id), validateEvaluationAnswers(input, questions), hasAnsweredFirstTimeQuestions, formatEvaluationAnswer, averageEvaluationAnswer, SATISFACTION_QUESTION + prefilledSatisfaction (the question the evaluation e-mail asks with link buttons), evaluationPath(orderId, satisfaction?), the cleaner rating: CLEANER_RATING_MIN_COUNT (3), cleanerRating(answerSets) → { average, count }, isCleanerRatingShown, formatRating
│   │   ├── order-timing.ts # ORDER_TIMING: `minimum_days_notice` (0 = same-day pickup, 1 = the day before, 2 = two days before …), `same_day_cutoff` ('15:00' Norwegian time = when the pickup window opens; only used with 0 days) and the pickup→delivery days. earliestPickupDate(now) is the ONE rule for the first bookable pickup date — used by the date chips in the order flow and validateCheckoutInput; pickupNoticeText() renders the rule in /salgsvilkar section 7. The same file holds the customer's self-service cancel deadline, whole days in the Norwegian calendar: `canCancelOrderSelf` (cancel until midnight at the start of the day before the pickup day — used by `cancelOrderAction` and `CancelOrderButton`), plus its Norwegian texts. Admins are not bound by it. The customer cannot move the pickup date. The same file holds the cleaner's rule for a new estimated delivery date: `DELIVERY_ESTIMATE_MAX_DAYS_AHEAD` (30), `deliveryEstimateRange(scheduledDate)` (today … today + 30 days, never before the pickup date) and `deliveryEstimateError(newDate, order)` — used by `updateDeliveryDateAction` and the date field on the cleaner's order page
│   │   ├── order-events.ts # The order feed (table order_events): OrderEventType, OrderEvent, the data shape of every event type (NewOrderEvent), and describeOrderEvent(event, audience) → { label, detail } | null — ALL Norwegian feed wording for customer / cleaner / admin lives here. status_changed rows are written by the DB trigger log_order_status_change, never by application code
│   │   ├── order-pool.ts   # The daily «Oppdrag uten renser» rule: UNMATCHED_ALERT_HOURS (24), unmatchedAlertReason(order, now) → 'overdue' | 'today' | 'tomorrow' | 'waited' | null, UNMATCHED_REASON_TEXT. Pure
│   │   ├── price-approval.ts # The customer's answer to a price above the estimate: PRICE_DECLINE_OPTIONS (`return` = deliver back unwashed, free / `other` = a required text, max PRICE_DECLINE_MESSAGE_MAX_LENGTH 500), priceDeclineInputError (the ONE validation rule — the approval card and declinePrice), priceDeclineMessage, latestPriceDeclineMessage(events) (the customer's text from the newest price_declined event — cleaner, customer and admin order pages). Pure
│   │   ├── pricing.ts      # Pricing constants and both calculators: calculateOrderPrice (cleaner-binding: per 5kg load + 3 ironing groups) and calculateCustomerEstimate (customer estimate: per bag/set/piece). One bag = one bedding set = one wash = 299 kr (`per_bag_ore`, `per_bedding_set_ore`, `price_per_load_ore` are kept equal on purpose so the customer's estimate and the cleaner's final price agree — change them together). Ironing: `OFFERED_IRONING_GROUPS` (`['bedding']`) is the one switch — customers can order ironing of bedding for 50 kr per set (`PRICING.ironing.bedding`), ironing of clothes exists in the model but is hidden; `isIroningGroupOffered`, the derived `IRONING_OFFERED`, `withoutUnofferedIroning` (customer selection), `offeredIroningDetails` + `ironingDetailsError` (the counts a cleaner or admin registers, priced only when the order has `needs_ironing`). See BUSINESS_LOGIC.md "Ironing". CLEANER_MIN_PAYOUT_PER_ORDER_ORE is the "minst 350 kr per oppdrag" cleaner marketing leads with (70 % of the 500 kr order minimum); `estimatedCleanerPayoutOre(estimatedTotalOre)` is the «Du får ca. X kr» on «Ledige oppdrag» (70 % of the customer's estimate, never below that minimum). `isPriceAboveEstimate(fullPriceOre, estimatedTotalOre)` is the ONE rule for "the customer must approve the price" (full price before promo strictly above the checkout estimate; no estimate → never) — used by `submitWashCount` and both count forms
│   │   ├── washing.ts      # How the laundry is washed and packed — the ONE place for the rule and its texts: every bag is washed on its own, at DEFAULT_WASH_TEMPERATURE (30) unless the customer's wash instructions say otherwise, bedding on its own at BEDDING_WASH_TEMPERATURE (60). PACKING_RULE + PACKING_GUIDE («Slik pakker du» on order step 1, next to the optional wash-instructions field → orders.special_instructions), WASH_RULE_CUSTOMER_TEXT (success page, pickup reminder e-mail, order page), WASH_RULE_CLEANER_TEXT (the cleaner's «Tøyet vaskes» step), dryingCleanerText(hasDryer) (the cleaner's «Tøyet tørkes» step: tumble dryer or hung up), the cleaner's checklists startWashChecklist(hasWashInstructions) (before «Start vask»; the wash-instructions item only when the customer wrote some) and READY_CHECKLIST (before «Tøyet er klart til levering») — ticks are browser state, never stored, washInstructionsError (max 500 characters — checkout and updateOrderSpecialInstructionsAction), WASH_NOTE_MAX_LENGTH (500 — the cleaner's note to the customer on the wash count)
│   │   ├── subscriptions.ts # SUBSCRIPTIONS_OFFERED (false in the first version) — the one switch that hides recurring pickups: order flow, dashboard empty state, Min konto, /salgsvilkar section 7 (which then shows the one-time change/cancellation rules instead), /personvern, admin customer card; createSubscriptionAction forces 'on_demand' while it is false. See BUSINESS_LOGIC.md "Subscriptions (not in the first version)"
│   │   ├── site.ts         # SITE_URL (`https://nooracare.no`, a constant — never NEXT_PUBLIC_APP_URL), isIndexableHost, SITEMAP_PATHS and ROBOTS_DISALLOW for app/robots.ts and app/sitemap.ts. Add a new public page to SITEMAP_PATHS
│   │   └── terms.ts        # TERMS_VERSION (ISO date of the current /salgsvilkar text, bump on every terms change) + formatTermsVersion; stamped into payment_agreements.provider_metadata.terms_consent at checkout
│   ├── database/           # Database CRUD operations
│   │   ├── admin-attention.ts  # Today/overdue/waiting/failed lists for /admin and the digest; every list is `T[] | null` (null = query failed). Rules: overdue pickup = scheduled_date < today (Oslo) and not picked up; ready too long = ready_for_delivery_at older than READY_TOO_LONG_DAYS; «Hentet, ikke startet vask» (`preWashStuck`) = status in PRE_WASH_STATUSES and picked_up_at older than PRE_WASH_STUCK_HOURS (24); payments = failed + orphan pending + stale pending (STALE_PENDING_DAYS, lib/utils/payment-status.ts) + cancelled charges whose order is still unpaid (price above 0, no live payment, the cancelled row is the newest); `ordersNotCharged` = orders in ready_for_delivery/out_for_delivery/completed with a price above 0 and no payment row at all, shown first in «Betalinger å følge opp» as «Ikke belastet» (UNCHARGED_ORDER_LABEL); "order not generated" = active subscription/agreement older than ACTIVATION_GRACE_MINUTES with no (active) order. delivery_date is never used for lateness
│   │   ├── cleaners.ts     # Cleaner queries (getAvailableCleanersForCity and canCleanerTakeNewOrders require a valid equipment check)
│   │   ├── evaluations.ts  # order_evaluations (one row per order, answers JSONB): getOrderForEvaluation, hasEvaluation, getEvaluatedOrderIds, createEvaluation ('created' | 'duplicate' | 'error'), needsFullEvaluation (full form until the customer has answered the first-time questions once; false when the read fails), getAllEvaluations, getCleanerRating(cleanerId) (mean satisfaction over all evaluated orders with that orders.cleaner_id, computed on read; null when the read fails)
│   │   ├── equipment-checks.ts # cleaner_equipment_checks: getLatestEquipmentChecks(cleanerIds) (view cleaner_latest_equipment_checks; null = read failed), getEquipmentChecksByCleanerId, createEquipmentCheck ('created' | 'duplicate' | 'error'), rejectEquipmentCheck (guarded), getCleanersForEquipmentReminder, getCleanersWithoutValidEquipmentCheck (admin attention). Must not import cleaners.ts
│   │   ├── damage-reports.ts # order_damage_reports (service role only): getDamageReports(orderId) (oldest first; null = read failed), getDamageReportViews(orderId) (with signed photo URLs — cleaner, customer and admin order pages), createDamageReport ('created' | 'duplicate' | 'error'), deleteDamageReport
│   │   ├── order-events.ts # order_events (service role only): addOrderEvent(event) → the stored row or null (never throws; application events only) and getOrderEvents(orderId) → OrderEvent[] oldest first, or null when the read failed
│   │   ├── customers.ts    # Customer queries
│   │   ├── orders.ts       # Order CRUD
│   │   ├── payment-agreements.ts  # Payment agreement CRUD (Vipps agreement lifecycle)
│   │   ├── payments.ts     # Payment operations (includes Vipps metadata management)
│   │   ├── promo-codes.ts  # Promo code validation & redemption (shared, once-per-customer)
│   │   └── subscriptions.ts   # Subscription operations (recurring order management)
│   ├── email/
│   │   ├── admin-mail.ts   # sendToAdmins({ subject, text, idempotencyKey? }) → { recipients, sent }: one message PER admin (`users.role = 'admin'`, not deleted), key suffixed with the admin's user id — a bouncing admin address must never suppress the others' copy. Used by the digest, the staff order alerts and the error alerts
│   │   ├── send.ts         # sendEmail(): the ONE Resend transport (fetch → POST /emails, optional Idempotency-Key, never throws, { ok } | { ok: false, error }); CUSTOMER_EMAIL_FROM. Used by the admin digest and the customer e-mails. Never sends to an invented test address (`isUndeliverableTestAddress`: example.com/.org/.net, test.no, the TLDs .test/.example/.invalid/.localhost) — those return `{ ok: true, skipped: true }`, a success for every caller
│   │   ├── customer-emails.ts # Pure builders for the customer e-mails → { subject, text, html }: buildOrderConfirmationEmail (#23), buildWashCountedEmail («Vasken er talt opp»: count, price lines, discount, the cleaner's note), buildPriceApprovalEmail (price above the estimate: the note, the price lines, the customer's estimate, link to the order page; `kind` 'request' | 'reminder'), buildReturnedUnwashedEmail, buildPriceReceiptEmail (#26, short: laundry done + payment sent to Vipps), buildPaymentFailedEmail (#28), buildOrderDeliveredEmail (#27), buildEvaluationRequestEmail, buildOrderPickedUpEmail (#25), buildPickupReminderEmail (#24), buildOrderCancelledEmail + buildPickupRescheduledEmail (#29), buildDeliveryDateChangedEmail («Ny estimert levering»), buildCleanerConfirmedEmail (#30), buildCleanerWithdrewEmail. Text and HTML rendered from one block list; HTML wrapper mirrors supabase/templates/
│   │   └── staff-emails.ts # Pure builders for the staff e-mails: buildCleanerNewOrderEmail («Nytt oppdrag», { subject, text, html } with the customer-emails block list and HTML wrapper), buildCleanerNewMissionEmail («Ledig oppdrag») and buildCleanerPickupRescheduledEmail («Ny hentedato») in the same format, buildCleanerPriceApprovedEmail («Prisen er godkjent») and buildCleanerPriceDeclinedEmail («Kunden avslo prisen», return or the customer's text), buildAdminNewOrderEmail, buildAdminOrderUnassignedEmail, buildAdminUnmatchedOrdersEmail and buildAdminNewCleanerEmail (plain text { subject, text })
│   ├── payments/           # Payment processing integrations
│   │   └── vipps/          # Vipps integration (Recurring API)
│   │       ├── base-client.ts      # Shared OAuth and HTTP utilities
│   │       ├── recurring-client.ts # Recurring API client (agreements, charges)
│   │       ├── webhook-auth.ts     # Shared webhook HMAC-SHA256 verification
│   │       ├── service.ts          # High-level Vipps service layer
│   │       └── config.ts           # Vipps configuration validation
│   ├── services/
│   │   ├── admin-digest.ts      # buildAdminDigest(attention, { appUrl, now }) → { subject, text } (pure, plain text)
│   │   ├── customer-emails.ts   # sendOrderConfirmationEmail / sendWashCountedEmail / sendPriceApprovalRequestEmail / sendReturnedUnwashedEmail / sendPriceReceiptEmail / sendPaymentFailedEmail / sendOrderDeliveredEmail / sendOrderPickedUpEmail / sendOrderCancelledEmail / sendPickupRescheduledEmail / sendDeliveryDateChangedEmail / sendCleanerConfirmedEmail / sendCleanerWithdrewEmail — load (getOrderForCustomerEmail, getPaymentById, getPaymentsByOrderId), build, send; NEVER throw, return void (callers: Vipps webhook, wash-flow, price-approval, ready-order, retryChargeAction, complete-order, markOrderPickedUpAction, adminMarkPickedUpAction, cancelOrderAction, updateDeliveryDateAction, cancelOrderAdminAction, updateOrderDetailsAction, assignCleanerAction, acceptOrderAction, declineCleanerOrder); sendPickupReminderEmail(order) → boolean for the pickup-reminders cron (#24); sendEvaluationRequestEmail(order) → boolean for the evaluation-requests cron; sendPriceApprovalReminderEmail(order, date) → boolean for the price-approval-reminders cron
│   │   ├── error-alerts.ts      # reportError(source, error, details?) — logs and e-mails an unexpected error to every admin, at most once per hour per error; NEVER throws. See Error Alerts
│   │   ├── wash-flow.ts         # The steps between pickup and "ready", shared by the cleaner's and the admin's actions: submitWashCount(order, input, actor) — validates, prices (calculateOrderPrice + applyPromoDiscount), ONE guarded write with count and price: to ready_to_wash + «Vasken er talt opp», or — price above the customer's estimate (isPriceAboveEstimate), note required — to awaiting_price_approval + the approval request e-mail; from CLEANER_COUNT_STATUSES for the cleaner, ADMIN_COUNT_STATUSES for an admin; wash_counted event; startWash(orderId) — guarded ready_to_wash → in_cleaning; startDrying(orderId) — guarded in_cleaning → in_drying (every order); startIroning(orderId) — guarded in_drying → in_ironing (orders with ironing). Not a server action
│   │   ├── price-approval.ts    # The answer to a price above the estimate (not a server action; behind the customer's, cleaner's and admin's actions): approvePrice(orderId, actor) — guarded awaiting_price_approval → ready_to_wash, price_approved event, e-mail to the cleaner; declinePrice(orderId, input, actor) — `other`: guarded → price_declined, price_declined event with the text, e-mail to the cleaner; `return`: returnOrderUnwashed; returnOrderUnwashed(orderId, fromStatus, actor) — ONE guarded write to ready_for_delivery with 0 washes, 0 kr, 0 payout, returned_unwashed, no charge
│   │   ├── order-generation.ts  # Subscription to orders logic
│   │   ├── staff-emails.ts      # sendCleanersNewMissionEmail(orderId) / sendCleanerNewOrderEmail(orderId) / sendAdminNewOrderEmail(orderId) / sendAdminOrderUnassignedEmail(orderId, declinedByName) — load (getOrderForStaffEmail, getUsersByRole), build, send; NEVER throw, return void (callers: Vipps webhook, assignCleanerAction, declineCleanerOrder); sendCleanerPickupRescheduledEmails(orderId, before) after a pickup date change (caller: updateOrderDetailsAction); sendAdminNewCleanerEmail(cleanerId) — «Ny renser venter på godkjenning» to every admin (caller: createCleanerProfileAction). sendCleanerPriceApprovedEmail(orderId, eventId, approvedBy) and sendCleanerPriceDeclinedEmail(orderId, eventId, decline) — to the order's cleaner after the customer's (or the admin's) answer to a price above the estimate (caller: `lib/services/price-approval.ts`). See `EMAILS.md`
│   │   └── staff-accounts.ts    # Staff (driver/admin) account creation: auth user + role flip + cleanup; setStaffAccountActive(userId, active) = Supabase Auth ban + users.deleted_at
│   ├── storage/
│   │   ├── damage-photos.ts # Private bucket order-damage-photos (service role only, no storage policies): damagePhotoPath(orderId, reportId), uploadDamagePhoto (JPEG only, never throws), removeDamagePhoto, signDamagePhotoUrls (1 hour)
│   │   └── equipment-photos.ts # Private bucket cleaner-equipment (service role only, no storage policies): registrationPhotoPath / checkPhotoPath (always under the cleaner's user id), uploadEquipmentPhoto (JPEG only, never throws), equipmentPhotoExists (null = could not ask), signEquipmentPhotoUrls (1 hour, admin page)
│   ├── supabase/
│   │   ├── client.ts       # Browser Supabase client
│   │   ├── server.ts       # Server Supabase client
│   │   └── index.ts        # Exports
│   ├── utils/
│   │   ├── rate-limit.ts   # isRateLimited(action, subject, limit?) — fixed-window counter in Postgres (`rate_limit_hit`, table `rate_limit_hits`), subject hashed, FAILS OPEN; used by checkSignupAvailabilityAction (per IP), validatePromoCodeAction and checkTaxIdAvailabilityAction (per account), 10 calls / 10 min
│   │   ├── order-status.ts # Status labels, badge variants, ORDER_STATUS_SEQUENCE and the status GROUPS (PRE_PICKUP_STATUSES, PRE_WASH_STATUSES, WASHING_STATUSES, AT_CLEANER_STATUSES, DELIVERY_STATUSES, CHARGED_STATUSES, TERMINAL_STATUSES, ACTIVE_STATUSES, ADMIN_PRICEABLE_STATUSES, CLEANER_COUNT_STATUSES, ADMIN_COUNT_STATUSES, DELIVERY_DATE_EDITABLE_STATUSES) — the ONE place a list of statuses is written; never type a status list where it is used. CUSTOMER_PROGRESS_STEPS + customerProgressStatus = the six segments of the customer progress bar
│   │   ├── date.ts         # Date/weekday utilities; todayInOslo / tomorrowInOslo / yesterdayInOslo for "the customer's day" (the server runs in UTC)
│   │   ├── email.ts        # isValidEmail (loose e-mail shape check)
│   │   ├── resize-image.ts # Browser-only: fileToJpegBase64 — downscale a picked photo to a ≤1024 px JPEG (≤ 900 000 base64 chars) before a server action (machine photo, equipment check photos)
│   │   └── order-number.ts # Order number generation
│   ├── og-image.tsx        # Shared next/og renderer for the social share images (Fjord + stacked logo; Fraunces fetched at build, falls back silently)
├── types/
│   ├── database.ts         # Complete entity types and enums
│   └── index.ts            # General type exports
├── instrumentation.ts      # onRequestError → reportError: every unhandled server error is e-mailed to the admins (production builds only)
├── instrumentation-client.ts # Browser entry (Next convention): initAnalytics({ key: NEXT_PUBLIC_POSTHOG_KEY, hostname }); onRouterTransitionStart → notifyNavigationStart (the top progress bar)
└── proxy.ts                # Trailing-slash redirect + Supabase session refresh + order-flow login requirement; matcher skips /ingest (PostHog proxy), /robots.txt and /sitemap.xml
```

**Customer-facing wording:** customers count **poser** (`PRICING.per_bag_ore`), and the per-bag price is never shown without the order minimum next to it ("299 kr per pose, minste bestilling 500 kr") — on its own it reads as a 119 kr order. Cleaners count **vask** — one full machine, up to 5 kg (`PRICING.price_per_load_ore`); mention the kilos only where a cleaner needs the definition (FAQ, payout box, dashboard), never on customer surfaces. Cleaner earnings are quoted as the guaranteed minimum per order (`CLEANER_MIN_PAYOUT_PER_ORDER_ORE`), not a per-load figure. "Nabo" is a sales pitch, not a description: fine in headlines, tab titles, share images and cross-promos, but whoever actually washes is "en lokal renser" / "en godkjent renser i området" — never "i nabolaget". Don't promise turnaround times, free delivery, ironing of clothes or a quality guarantee anywhere — see the honest-claims note in `components/coming-soon/HowItWorksStory.tsx`. Ironing of bedding is a paid option (50 kr per set) shown only in the order flow, the order edit and the price list on `/pris-kalkulator` — not on the landing page. NooraCare's phone number is for cleaners only: customer surfaces (HelpContact, /kontakt, /personvern, the footer unless a cleaner page passes `showPhone`) show only the e-mail address; the number stays in the company box on /salgsvilkar as required seller information.

## Architecture Patterns

### Server Actions

Server actions handle mutations from the UI:

- `app/orders/actions.ts` - Subscription creation, Vipps agreement creation, customer queries; `cancelOrderAction` e-mails the customer after the write (see `EMAILS.md`) and refuses once `canCancelOrderSelf` is false; there is no customer action for moving the pickup date — only an admin can (`updateOrderDetailsAction`); `cancelOrderAction` also stops a one-time order's Vipps agreement right after the cancel write (`stopVippsAgreementForOneTimeOrder`, see One-Time Agreement Stop); `updateOrderDeliveryAction` changes the delivery choice and note (`delivery_if_absent`, `delivery_instructions`) — the only customer edit that stays open after pickup, until the order is `completed` or `cancelled`; `approvePriceAction(orderId)` and `declinePriceAction(orderId, { choice, message })` — the customer's answer to a price above the estimate, only while the order is `awaiting_price_approval` (`lib/services/price-approval.ts`); no `revalidatePath`, the card refreshes the page
- `app/auth/actions.ts` - Public signup pre-check (`checkSignupAvailabilityAction`): both signup forms call it before `supabase.auth.signUp` because Supabase Auth hides which constraint failed inside `handle_new_user`; the `signUp` result is then mapped by `lib/auth/signup-errors.ts`
- `app/bli-renser/actions.ts` - Cleaner profile creation (`createCleanerProfileAction`, which e-mails every admin «Ny renser venter på godkjenning» after the insert — see `EMAILS.md`) and the step-1 tax id pre-check (`checkTaxIdAvailabilityAction`): `cleaners.tax_id` is UNIQUE, so the business form checks it before advancing instead of letting the final insert fail on step 5; the action also maps a `23505` from the insert to the same message as a race fallback; and the step-3 photo action (`saveMachinePhotoAction`): guards with `assertRole(["cleaner"])`, stores the photo at `<user id>/registration.jpg` (required — `createCleanerProfileAction` refuses when it is not in the bucket) and returns `{ saved, recognition }`, where `recognition` is `lib/ai/machine-recognition.ts`'s result for the form to pre-fill from. Bank account, fødselsnummer and organisasjonsnummer are checksum-validated (MOD11) by `bankAccountError` / `taxIdError` in `lib/validation/cleaner.ts` — the same functions the business step, the cleaner settings form and `updateCleanerSettingsAction` use (settings checks the account number only when it changes)
- `app/dashboard/settings/actions.ts` - Customer account page: `updateContactAction` (name/phone → `updateUserContact`, phone stored as `+47` + 8 digits; allowed for customers and cleaners — the cleaner settings page uses it too) and `updateSubscriptionAddressAction` (rewrites `order_defaults.initial_address` on the active subscription — city derived from the postal code must equal `location_city`; validated via `validateAddress`, coordinates replaced; optional copy onto `pending_assignment`/`pickup_scheduled` orders via `updateUpcomingOrdersAddressBySubscriptionId`). Password change is client-side (`supabase.auth.updateUser`), no action; `updateEmailPreferencesAction` (`customers.email_preferences`)
- `app/admin/orders/actions.ts` - Cleaner (re)assignment (every assignment e-mails the newly assigned cleaner «Nytt oppdrag», see `EMAILS.md`; assigning a `pending_assignment` order also sends the customer the "cleaner confirmed" e-mail, see `EMAILS.md`), admin order edits (dates, address — a changed pickup date e-mails the customer and sends the order's cleaner «Ny hentedato»), `retryChargeAction` (re-creates the Vipps charge for an order with no live payment — gated by `hasLivePayment` in `lib/utils/payment-status.ts`), `cancelOrderAdminAction` (pre-pickup only, reason required → `cancellation_reason`, shown in the customer's cancellation e-mail, no 24 h rule, rolling window regenerates for an active subscription, a one-time order's Vipps agreement is stopped right after the cancel write), `adminMarkPickedUpAction` (`pickup_scheduled → picked_up`), `adminSubmitWashCountAction` (the wash count on the cleaner's behalf, from `ADMIN_COUNT_STATUSES` — `submitWashCount` in `lib/services/wash-flow.ts`, so the customer gets «Vasken er talt opp» or the approval request), `adminApprovePriceAction` («Godkjenn på vegne av kunden», no customer e-mail), `adminReturnUnwashedAction` (from `awaiting_price_approval` or `price_declined`), `adminStartWashAction` (`ready_to_wash → in_cleaning`), `overrideOrderPriceAction` (`ADMIN_PRICEABLE_STATUSES` — counted and not delivered — or `completed` with a price above 0, and no live payment, never an order with `returned_unwashed` — saving a price never charges, changes no status and sends no e-mail; same formula as the count via `calculateOrderPrice` + `applyPromoDiscount`, writes `updateOrderPricingByAdmin` and a `price_overridden` event; for an order with ironing ordered the admin can also correct the number of bedding sets), `adminMarkReadyAction` (exit for an order stuck in `in_cleaning`, `in_drying` or `in_ironing`; it skips the phases that are left — shares `lib/services/ready-order.ts` with the cleaner's «Tøyet er klart til levering», so it charges the customer), `updateAdminNotesAction` (`orders.admin_notes`, any status)
- `app/dashboard/cleaner/actions.ts` - The cleaner's order steps, one guarded transition each: `markOrderPickedUpAction` (`pickup_scheduled → picked_up`), `submitWashCountAction` (from `picked_up` or `price_declined`, to `ready_to_wash` or — price above the estimate — `awaiting_price_approval`, with count, price and the customer e-mail — `lib/services/wash-flow.ts`), `returnUnwashedAction` (`price_declined → ready_for_delivery`, 0 kr, no charge — `lib/services/price-approval.ts`), `startWashAction` (`ready_to_wash → in_cleaning`), `startDryingAction` (`in_cleaning → in_drying`, every order), `startIroningAction` (`in_drying → in_ironing`, orders with ironing only), `markOrderReadyForDelivery` (`in_drying → ready_for_delivery`, or `in_ironing → ready_for_delivery` for an order with ironing — refused while the order is `in_cleaning`, and for an order with ironing while it is `in_drying` — + the Vipps charge), `markOrderDeliveredAction`; `updateDeliveryDateAction` (the cleaner's new estimated delivery date from pickup until delivery: one guarded write `updateOrderDeliveryDateGuarded`, a `delivery_date_changed` event, the customer e-mail «Ny estimert levering») ; `acceptOrderAction` («Ta oppdraget»: a cleaner who may take new orders — `canCleanerTakeNewOrders` — takes a `pending_assignment` order in their city with the guarded `assignCleanerToPendingOrder`; the customer gets «Renseren din er på plass») and `declineCleanerOrder` (the cleaner gives a `pickup_scheduled` order back: guarded `declineOrder`, then the customer e-mail «Renseren kan ikke ta oppdraget», «Ledig oppdrag» to the other cleaners and «Ordre venter på renser» to every admin — nothing is re-assigned automatically; see `EMAILS.md`)
- `app/dashboard/cleaner/equipment-check/actions.ts` - `uploadEquipmentCheckPhotoAction` (one photo per call, stored under the session user's own folder, rate limited) and `submitEquipmentCheckAction` (every task ticked + every photo in the bucket → one `cleaner_equipment_checks` row; valid at once). See Equipment Check
- `app/admin/cleaners|drivers|admins|promo-codes/actions.ts` - Admin dashboard mutations (cleaner approve/deactivate + `rejectCleanerAction` with a required reason, `rejectEquipmentCheckAction` (newest check only, required reason, e-mails the cleaner), staff account create/edit, promo code create/edit)

**Note:** Vipps agreement creation uses server actions (not API routes) for consistency with the codebase pattern. API routes are only used where external services need to call in (webhooks, callbacks, cron).

### Database Access

All database operations use dedicated functions in `lib/database/`:

- Always use server-side Supabase client (`lib/supabase/server.ts`)
- Each entity has its own file with CRUD operations
- Type-safe with interfaces from `types/database.ts`

### Types

`src/types/database.ts` contains all entity types and enums:

- **Enums**: UserRole, OrderStatus, PaymentStatus, SubscriptionStatus, PaymentAgreementStatus, etc.
- **Entities**: User, Customer, Cleaner, PaymentAgreement, Order, Subscription, Payment, etc.

### Middleware

`src/proxy.ts` (Next 16 proxy convention) refreshes Supabase auth sessions on every request. On every host, a signed-out page load under `/orders/*` is redirected to signup/login with `?next=` (`orderAuthRedirect`). There is no pre-launch gate any more: both the customer and the cleaner side are public on `nooracare.no`. The matcher skips `/ingest`, the PostHog reverse proxy (`next.config.ts` rewrites to `eu.i.posthog.com`), so analytics requests cost no Supabase call. Because `skipTrailingSlashRedirect` is on for that proxy, the first thing `proxy.ts` does is 308 `/foo/` → `/foo` for app paths, so canonical URLs are unchanged. Role guards live in `src/lib/auth/require-role.ts` (`requireRole` for pages/layouts, `assertRole` for server actions); privileged roles (`admin`, `driver`) can never be chosen at signup — the `handle_new_user` trigger only honors `customer`/`cleaner` metadata. A deactivated administrator (`users.deleted_at` set from `/admin/admins`) is treated as signed out by both guards. **«Se som» (admin view-as):** from a customer's or cleaner's admin page an admin can open that person's pages read-only. `startViewAsAction` sets the httpOnly cookie `nc_view_as` (target user id, 1 hour); `getViewer()` in `src/lib/auth/view-as.ts` honours it only when the real session is an active admin and the target is a customer or cleaner. Every server page under `/dashboard` and the customer order pages (`/orders/details/[orderId]`, `/orders/[orderId]/cancel`) resolve the user with `getViewer` / `requireViewer` / `getViewerCustomer` — a new customer or cleaner page must do the same and never call `supabase.auth.getUser()` itself. Server actions must NOT use the viewer: they stay on `assertRole` / the real session, which is what makes the view read-only. `ViewAsBanner` (dashboard layout + the two order pages) shows whose view it is and ends it. Browser-side writes need hiding by hand in view mode (the password form on `/dashboard/settings` is; the approve/decline buttons of `PriceApprovalCard` are hidden through `viewOnly`).

## Maps & Geocoding

Addresses are geocoded into `latitude`/`longitude` so the (dormant) driver dashboard can build an optimized route and the cleaner gets a map link.

- **Service**: `lib/maps/geocoding.ts` (`geocodeAddress` → `{ latitude, longitude } | null`, never throws) and `lib/maps/config.ts` (`GOOGLE_MAPS_API_KEY`).
- **Geocode at the source, propagate by copy**: addresses are geocoded once where they enter the system — checkout and address edit (`app/orders/actions.ts`) and cleaner onboarding (`app/bli-renser/actions.ts`). Customer coords are stored in `subscriptions.order_defaults.initial_address` and copied onto every generated order by `lib/services/order-generation.ts`. Cleaner coords live on the `cleaners` row.
- **Graceful degradation**: geocoding failures return `null`; the address still saves with `latitude`/`longitude` as `NULL`. `saveOrderCoords` / `saveCleanerCoords` exist for lazily backfilling rows that are missing coordinates.
- **Env**: `GOOGLE_MAPS_API_KEY` (enable the **Geocoding API**; Routes API will be added for route optimization).

## Machine Photo Recognition

Cleaner onboarding step 3 requires a photo of the washing machine. The photo is stored (see Equipment Check) and the same photo pre-fills the machine fields.

- **Service**: `lib/ai/machine-recognition.ts` (`recognizeWashingMachine` → `{ status: 'ok', suggestion } | { status: 'no_machine' } | { status: 'unavailable' }`, never throws) and `lib/ai/config.ts` (`ANTHROPIC_API_KEY`). Uses `@anthropic-ai/sdk` `messages.parse` with a zod 4 schema via `zodOutputFormat`, model `claude-opus-5`, `output_config.effort: 'medium'`.
- **Client-side resize is mandatory**: `lib/utils/resize-image.ts` downscales the picked file to a ≤1024 px JPEG before calling `saveMachinePhotoAction`. Server actions reject bodies over 1 MB, and the Claude API doesn't accept HEIC — do not raise `bodySizeLimit` instead.
- **Suggestions overwrite, nulls don't**: each of the four fields (brand/model, capacity, year, condition) is independently nullable; non-null values replace what's typed, null leaves it. The cleaner edits freely afterwards; the store is only written on submit as before.
- **Graceful degradation**: missing key, API error, refusal, unparsable output → `unavailable`; a photo without a washing machine → `no_machine`. Both show a short message; the step is always completable manually. The photo is still stored in both cases.
- **Env**: `ANTHROPIC_API_KEY` (optional; see `ENVIRONMENTS.md`).

## Equipment Check

Cleaners prove their equipment with photos: one of the washing machine at registration, and a recurring equipment check. A cleaner without a valid check gets no new orders.

- **Rule** (`equipmentCheckStatus` in `lib/config/equipment-check.ts`, the only place): the newest check counts. Rejected → blocked. Otherwise valid for `EQUIPMENT_CHECK_INTERVAL_DAYS` (14) days from `submitted_at`. A cleaner with no check is valid for the interval from `approved_at` only when they registered with a stored photo (`machine_photo_path`); cleaners from before the feature are blocked until their first check.
- **No stored state:** blocked is derived on every read. Never add a column for it.
- **Gate:** `withValidEquipmentCheck` inside `getAvailableCleanersForCity` and `canCleanerTakeNewOrders` (`lib/database/cleaners.ts`). That covers «Ledige oppdrag» and `acceptOrderAction`, the «Ledig oppdrag» e-mail, and the admin's dropdown + `assignCleanerAction`. It fails closed (checks unreadable → nobody can take an order). Orders a cleaner already holds are never touched.
- **The check:** `/dashboard/cleaner/equipment-check` — tick every task (`EQUIPMENT_CHECK_TASKS`), take three photos (`EQUIPMENT_CHECK_PHOTOS`; four with `cleaners.has_dryer`), send in. Valid at once, no admin approval, no AI check.
- **Photos:** private bucket `cleaner-equipment`, service role only. Photos go through server actions as ≤ 900 000-character base64 JPEGs (`lib/utils/resize-image.ts`), one per call; the path is always built server-side from the session's user id (`lib/storage/equipment-photos.ts`). Never accept a path from the browser, never make the bucket public, never raise `bodySizeLimit`. Kept indefinitely.
- **Admin:** `/admin/cleaners/[cleanerId]` shows the registration photo, the status and the last 10 checks with photos (signed URLs, 1 hour). «Avvis kontrollen» (`rejectEquipmentCheckAction`, newest check only, required reason) blocks the cleaner until a new check and e-mails the reason. The overview and the digest list approved cleaners without a valid check who accept orders or hold active ones.
- **E-mails:** daily cron `/api/cron/equipment-check-reminders` (07:00 UTC): one e-mail `EQUIPMENT_CHECK_REMINDER_DAYS_BEFORE` (3) days before the expiry day and one on the expiry day, only to approved cleaners with `is_accepting_orders`. See `EMAILS.md`.

## Analytics

PostHog (EU cloud), **cookieless unless the visitor accepts the consent banner** (#91, #138). `cookieless_mode: 'on_reject'` + `opt_out_capturing_by_default: true`, `person_profiles: 'never'`, no `identify()`:

- **Before an answer and after «Avvis»** — cookieless: no cookies, no local/session storage except PostHog's remembered answer (`__ph_opt_in_out_<key>` in localStorage after «Avvis»), anonymous id hashed on PostHog's servers and rotated daily, no session replay.
- **After «Godta»** — PostHog uses cookies and browser storage, and **session replay** runs. Everything typed is masked (`maskAllInputs`), elements marked `data-ph-mask` are masked (the address on `/orders/confirm`), and replay never records the pages in `RECORDING_URL_BLOCKLIST` (`lib/analytics/config.ts`): `/admin`, `/dashboard`, cleaner signup/onboarding, the per-order pages and `/auth/*`. `syncRecording(pathname)` starts/stops it on every navigation.
- **The banner** is `components/analytics/ConsentBanner.tsx`, mounted in `app/layout.tsx`; «Avvis» and «Godta» are styled identically on purpose (refusing must be as easy as accepting). `ConsentSettingsButton` on both privacy pages (section 6, `#informasjonskapsler`) re-opens it; a withdrawn consent deletes PostHog's cookies. It renders nothing where analytics is off. When adding a page that shows personal data as text, add it to the blocklist or mark the text `data-ph-mask`.

The SDK is initialised in `src/instrumentation-client.ts` → `lib/analytics/posthog.ts` (the only file that imports posthog-js) only when `NEXT_PUBLIC_POSTHOG_KEY` is set **and** the hostname is `nooracare.no` / `www.nooracare.no` / `test.nooracare.no` (`lib/analytics/config.ts`); localhost and previews send nothing. Events go through the same-origin proxy `/ingest` (`next.config.ts` rewrites; the www→apex redirect and `proxy.ts` both leave `/ingest` alone). Page views (incl. client-side navigation), page leaves (scroll depth), heatmaps, rageclicks and autocapture clicks are automatic; autocapture is off on `/admin`, `/dashboard`, the cleaner signup and onboarding steps and the per-order pages. `$pageview` and `$pageleave` from `/admin` and `/dashboard` are dropped in the browser (`before_send` → `isDroppedPageEvent` in `lib/analytics/config.ts`) so staff, cleaner and «Se som» sessions do not inflate the totals; every other event from there, browser errors included, is still sent. Custom events are the `AnalyticsEvent` union in `lib/analytics/config.ts` and are sent with `track()` from client components — never send e-mail, name, address, phone, user ids or form input. Landing-page CTAs carry `data-ph-capture-attribute-cta="…"` (`audience-switch` = the landing «Logg inn» pill, `my-page` = «Min side» for signed-in visitors, `price-list`, `cross-promo`) so autocapture clicks can be filtered by `cta`. The PostHog project settings **Cookieless tracking** (or cookieless events are discarded) and **Record user sessions** (or no replay) must be on (`ENVIRONMENTS.md` → "PostHog").

| Event | Fired where | Properties |
|---|---|---|
| `how_it_works_viewed` | `TrackSectionView` inside `HowItWorksStory` | — |
| `calculator_used` | `EstimateCalculator`, first selection change per mount | — |
| `order_step_completed` | wash → pickup, pickup → confirm | `step` (1 or 2); step 1: `bags`, `bedding_sets`, `estimate_ore`; step 2: `city`, `recurring`, `frequency` |
| `checkout_login_wall_shown` | confirm page when `signedIn === false` (rare: signed-out visitors are sent to signup before step 1) | — |
| `promo_code_applied` | confirm page after validation | `valid`, `code` (upper-cased), `reason` (`'error'` or `null`) |
| `checkout_vipps_started` | confirm page, after `createSubscriptionAction` succeeded, before leaving (sendBeacon) | `recurring`, `frequency`, `city`, `estimate_ore`, `promo`, `auto_accept` |
| `checkout_result` | success page `applyResult` | `status` (`'active' \| 'cancelled' \| 'pending'`), `recurring` |
| `signup_submitted` | customer signup page after the server answered | `ok`, `reason` (`'taken' \| 'error' \| null`), `from_order_flow` |
| `login_submitted` | login page after `signInWithPassword` | `ok`, `from_order_flow` |

Cookieless ids rotate daily, so funnels use a conversion window of 1 day, and the signup funnel ends at the "check your e-mail" page (the confirmation click cannot be linked).

- **Env**: `NEXT_PUBLIC_POSTHOG_KEY` (one PostHog project per environment; see `ENVIRONMENTS.md`).

## Error Alerts

Error tracking (#119) has two destinations. **PostHog error tracking** collects everything: uncaught browser errors and unhandled promise rejections (`capture_exceptions: true` in `lib/analytics/posthog.ts`) and every server error passed to `reportError` (`lib/analytics/server-errors.ts`, `posthog-node`, sent immediately as the anonymous source `server`; only where `NEXT_PUBLIC_POSTHOG_KEY` is set, i.e. production). **E-mail** is for what needs action the same day: `reportError(source, error, details?)` in `lib/services/error-alerts.ts` logs the error, sends it to PostHog and e-mails it as plain text to every admin (`users.role = 'admin'`, `deleted_at IS NULL`, sender `ADMIN_DIGEST_FROM`) through the shared `sendEmail` transport. It **never throws, returns void and must be awaited**. The same source + message is mailed at most once per hour (Resend `Idempotency-Key` `error-alert/<hash>/<YYYY-MM-DDTHH>`). The mail carries the error text, a trimmed stack and the ids the caller passes — never a request body or customer data.

- **Unhandled errors:** `src/instrumentation.ts` → `onRequestError` reports every error Next.js catches in a page render, route handler or server action (path without query string). Production builds only (staging and production; never `next dev`); `notFound()`/`redirect()` digests are skipped.
- **Swallowed failures that are reported explicitly:** the Vipps webhook's 500 path (e.g. first-order generation failed after activation), `charge-failed` and `charge-creation-failed` webhooks, a failed charge creation in `markOrderReadyAndCharge`, every failed Vipps agreement stop (`stopVippsAgreementForOneTimeOrder`, `stopVippsAgreementForCancelledSubscription`, the stop after capture), and a failed rolling-window order generation in `completeDeliveredOrder`. Two alerts are not code failures but money that will not arrive: «Vipps-avtale stoppet utenfor NooraCare – ordren kan ikke belastes» (`recurring.agreement-stopped.v1` with an actor other than `MERCHANT`, one e-mail per order that still needs payment — not cancelled, and either not priced yet or priced above 0 with nothing captured; the order is never cancelled automatically) and «Vipps-belastning kansellert – ordren er ikke betalt» (`recurring.charge-canceled.v1`, unless another live payment covers the order or the webhook is a redelivery). Both carry order id, order number, the Vipps agreement id and a `tiltak` line.
- When adding a `catch` that keeps the customer or Vipps unaffected by swallowing an error, call `await reportError(...)` there instead of only `console.error`.
- **Env:** `RESEND_API_KEY`, optional `ADMIN_DIGEST_FROM` — nothing new.

## Wash Flow and Order Feed

The full design is in `PLAN_WASH_FLOW.md`. What is built: a cleaner-run order goes `pickup_scheduled → picked_up → ready_to_wash → in_cleaning → in_drying → ready_for_delivery → completed`; a price above the customer's estimate detours through `awaiting_price_approval` (and `price_declined`) before `ready_to_wash`, or ends as laundry delivered back unwashed.

- **Count = price.** Right after pickup the cleaner counts the washes (`CountStep` → `submitWashCountAction` → `submitWashCount` in `lib/services/wash-flow.ts`). One guarded write stores count, price, payout and the note and moves the order to `ready_to_wash`; then the `wash_counted` event and the customer e-mail «Vasken er talt opp». The cleaner cannot change the count afterwards; an admin can (`overrideOrderPriceAction`).
- **Charge at "ready".** `markOrderReadyAndCharge` (`lib/services/ready-order.ts`) is still the only place a charge is created (from `in_drying`, or from `in_ironing` for an order with ironing; the admin fallback also from `in_cleaning`). There is no price guard: a counted price is charged as it is.
- **Drying is its own phase.** Every order goes `in_cleaning → in_drying`: the washing step's button is «Vasken er ferdig – start tørking» (`startDryingAction` → `startDrying` in `lib/services/wash-flow.ts`). The drying step («Tøyet tørkes») shows `dryingCleanerText(cleaner.has_dryer)` from `lib/config/washing.ts` — the cleaner's current profile value, nothing is stored on the order. No e-mail when drying starts; the customer sees «Tørkes» and the feed line.
- **Ironing is its own phase.** An order with ironing (`IRONING_OFFERED && order.needs_ironing`) goes `in_drying → in_ironing → ready_for_delivery`: the drying step's button is «Tørkingen er ferdig – start stryking» (`startIroningAction` → `startIroning` in `lib/services/wash-flow.ts`), and «Tøyet er klart til levering» is on the ironing step. `markOrderReadyAndCharge` accepts `in_cleaning`, `in_drying` and `in_ironing` (`WASHING_STATUSES`) and guards the write on the status it read; the rules "no order may skip drying" and "an order with ironing may not skip ironing" live in the cleaner's `markOrderReadyForDelivery`, so the admin's «Marker som klar» can skip them. No e-mail when ironing starts; the customer sees «Strykes» and the feed line.
- **Price approval.** `isPriceAboveEstimate` (`lib/config/pricing.ts`): the full price before promo is strictly above `customer_estimate.estimated_total_ore`. Then the note is required and the count sends the order to `awaiting_price_approval` with the approval request e-mail instead of «Vasken er talt opp»; a daily cron (`/api/cron/price-approval-reminders`) reminds the customer for as long as it waits. The customer answers on `/orders/details/[orderId]` (`PriceApprovalCard` → `approvePriceAction` / `declinePriceAction` → `lib/services/price-approval.ts`): approve → `ready_to_wash` + e-mail to the cleaner; decline «Annet» with a text → `price_declined` + e-mail to the cleaner, who counts again (same rule again) or returns the laundry; decline «Lever tøyet tilbake uvasket» → returned. The cleaner cannot count while the order waits; an admin can count, approve on the customer's behalf and return unwashed.
- **Returned unwashed.** `returnOrderUnwashed`: ONE guarded write to `ready_for_delivery` with `wash_loads` 0, `total_cost_ore` 0, `cleaner_payout_ore` 0, `returned_unwashed` true (a promo stays redeemed, its `discount_ore` becomes 0). No payment row, no charge — `markOrderReadyAndCharge` is not used. Delivery and completion are the normal steps; the order gets no evaluation e-mail and cannot be evaluated, and its price cannot be overridden. The customer who chose it gets a `price_declined` event (`choice: 'return'`) and no e-mail; a return by the cleaner or an admin writes a `returned_unwashed` event and e-mails the customer (an admin's return also e-mails the cleaner).
- **Status lists** live only in `lib/utils/order-status.ts` (the groups). A new status goes into the type, the two label maps, `ORDER_STATUS_SEQUENCE`, the right groups, `customerProgressStatus`, both timestamp maps in `lib/database/orders.ts`, `STATUS_CONFIG` + `JOURNEY_POSITION` on the cleaner order page, and `describeOrderEvent`.
- **Order feed:** table `order_events`. The DB trigger `log_order_status_change` writes a `status_changed` row for every new order and every status change; application code writes the decisions with `addOrderEvent` (`wash_counted`, `price_overridden`, …). `OrderTimeline` renders it for the admin («Tidslinje»), the cleaner and the customer («Historikk»); the wording per audience is `describeOrderEvent` in `lib/config/order-events.ts`. An event never stores a name or an e-mail address.
- **Damage reports:** from pickup until «Start vask» (`PRE_WASH_STATUSES`) the cleaner can document damaged laundry in the «Skader på tøyet» card on the order page (`DamageReportsCard` → `addDamageReportAction` / `deleteDamageReportAction`): one photo + an optional note per report, at most `DAMAGE_REPORTS_MAX_PER_ORDER` (10). Photos go through the server action as ≤ 900 000-character base64 JPEGs (`lib/utils/resize-image.ts`) into the private bucket `order-damage-photos` at `<order id>/<report id>.jpg` — the path is built server-side, never taken from the browser. The start checklist has an item for it; the server does not require a report. `startWash(orderId, actor)` locks the reports and writes one `damage_documented` event when the order has any. `DamageReportList` shows them to the customer (`/orders/details/[orderId]`, «Skader registrert før vask») and the admin (`/admin/orders/[orderId]`), read-only. No e-mail. Hidden controls in «Se som».
- **New estimated delivery date:** while the order is in `DELIVERY_DATE_EDITABLE_STATUSES` (at the cleaner, or ready for delivery) the cleaner can change `orders.delivery_date` from «Om ordren» on the order page (`DeliveryDateRow` → `updateDeliveryDateAction`): today to `DELIVERY_ESTIMATE_MAX_DAYS_AHEAD` (30) days ahead, never before the pickup date, no reason asked. The write is guarded on cleaner, status and the previous date; then a `delivery_date_changed` event and the always-sent customer e-mail «Ny estimert levering». The date stays an estimate — never gate logic on it. The admin's edit of the same field (`updateOrderDetailsAction`) sends nothing and writes no event.
- **Admin:** every cleaner step has a fallback on `/admin/orders/[orderId]`, and `/admin` + the daily digest list «Hentet, ikke startet vask» (picked up more than `PRE_WASH_STUCK_HOURS` ago, wash not started).

## E-mails

Every e-mail the app sends — customer, cleaner, admin and the Supabase Auth e-mails — is described in `EMAILS.md`: the overview tables, the exact trigger and idempotency key of each one, the pickup-reminder and digest crons, and the steps for adding a new e-mail. Read it before touching anything in `lib/email/` or `lib/services/*-emails.ts`. The rules in short:

- One transport: `sendEmail` in `lib/email/send.ts` (Resend REST via `fetch`, never throws). Sender functions never throw and return void — a lost e-mail must never fail a webhook or a server action.
- Idempotency is Resend's `Idempotency-Key` (`<event>/<entity id>`); nothing about sent e-mails is stored in the DB.
- A new customer e-mail gets a builder ending in `finishCustomer(...)`, a kind in `lib/config/email-preferences.ts` (optional or always sent) and a row in `EMAILS.md`.
- Update `EMAILS.md` in the same change as the code.

## Payment Processing

### Vipps Integration

The platform uses Vipps Recurring API for production payments with DIRECT_CAPTURE flow (no separate capture call — but not instant: each charge is created with `due` = the day after and `retryDays: 3`, so Vipps draws the money on the due date at the earliest and retries for 3 days; until the `charge-captured` webhook the payment row stays `pending`, and the order may already be delivered. UI copy therefore never says the customer «er belastet» at charge creation — it says the payment «er sendt til Vipps» and is drawn «i løpet av et par dager»). Both recurring subscriptions and one-time orders go through the Recurring API — a one-time order creates a Vipps agreement (with a placeholder monthly interval) but no Subscription record, and is charged exactly once:

**Key Files:**
- `lib/database/payment-agreements.ts` - Payment agreement CRUD (Vipps agreement lifecycle, decoupled from subscriptions)
- `lib/payments/vipps/recurring-client.ts` - Vipps Recurring API client (agreements, charges)
- `lib/payments/vipps/base-client.ts` - Shared OAuth and HTTP utilities
- `lib/payments/vipps/webhook-auth.ts` - Shared webhook authentication (HMAC-SHA256)
- `lib/payments/vipps/service.ts` - High-level service layer orchestrating Vipps + database operations
- `lib/payments/vipps/config.ts` - Configuration validation and environment checks
- `app/orders/actions.ts` - Server actions including checkout flow (creates PaymentAgreement + optional Subscription)
- `app/api/webhooks/vipps/recurring/route.ts` - **Critical** webhook handler for Recurring API events - handles agreement activation, order generation, and charge events. Activation is idempotent (status-guarded updates + `getOrderByPaymentAgreementId` existence check — Vipps delivers at-least-once). Answers 500 only on transient failures so Vipps retries; permanent conditions (unknown agreement/charge, malformed body) get 200 because Vipps holds back later webhooks until it sees a 200. charge-failed and charge-creation-failed mark the payment failed and send the customer the payment-failed e-mail (non-blocking). charge-canceled marks the payment cancelled (500 when that write fails) and an agreement stopped by anyone but us keeps its orders untouched; both alert the admins through `reportError` (see Error Alerts) — nothing in the app cancels a Vipps charge itself (`cancelCharge` has no caller).
- `lib/services/order-generation.ts` - Order generation service (calculates pickup dates based on subscription frequency)


**Environment Variables:**
- `VIPPS_CLIENT_ID` - Vipps API client ID
- `VIPPS_CLIENT_SECRET` - Vipps API client secret
- `VIPPS_SUBSCRIPTION_KEY` - Vipps API subscription key
- `VIPPS_MERCHANT_SERIAL_NUMBER` - Vipps merchant serial number (MSN)
- `VIPPS_API_URL` - Vipps API base URL — **required, no default**: exactly `https://apitest.vipps.no` (test) or `https://api.vipps.no` (prod). Anything else makes `createVippsRecurringClient()` throw (fail closed, see `lib/payments/vipps/config.ts` `getVippsApiUrl`)
- `VIPPS_WEBHOOK_SECRET` - Shared webhook secret for HMAC-SHA256 signature verification
- `VIPPS_WEBHOOK_SECRET_RECURRING` - Optional: Recurring API webhook-specific secret (overrides VIPPS_WEBHOOK_SECRET)
- `NEXT_PUBLIC_VIPPS_ALLOW_FORCE_ACCEPT` - Opt-in (`true`) for the test-only force-accept helper (`forceAcceptAgreementAction` + the "Auto-godkjenn avtale" checkbox on `/orders/confirm`). Honoured only together with the test `VIPPS_API_URL` (`isVippsForceAcceptAllowed`). Set locally and on Vercel Preview (`develop`); never in Production

**Webhook Configuration:**
The platform exposes a single webhook endpoint, registered per Vipps environment with `npm run webhooks -- register …` (`scripts/manage-webhooks.ts`; the Vipps portal only lists webhooks). Production registration + verification steps live in `ENVIRONMENTS.md` → Launch checklist:

1. **Recurring API Webhook**: `https://yourdomain.com/api/webhooks/vipps/recurring`
   - Subscribe to all `recurring.charge.*` events except `charge-reserved` (captured, canceled, refunded, failed, creation-failed — DIRECT_CAPTURE never emits `charge-reserved`)
   - Subscribe to all `recurring.agreement.*` events (activated, rejected, stopped, expired)

The webhook uses HMAC-SHA256 signature verification with `VIPPS_WEBHOOK_SECRET` (or the endpoint-specific `VIPPS_WEBHOOK_SECRET_RECURRING`).

**Testing:**
- Manual payment option (`payment_provider = 'manual'`) preserved for development
- Vipps test environment available at https://apitest.vipps.no

**Key Database Schema:**
- **New Table:** `payment_agreements` - Decoupled Vipps agreement lifecycle from subscriptions
  - `provider_agreement_id` - Vipps agreement ID (unique)
  - `status` - pending/active/stopped/expired
  - `provider_metadata` - Always stores `terms_consent` (`{ terms_version, accepted_at, early_start_requested }`, written by `createSubscriptionAction`; `TERMS_VERSION` lives in `lib/config/terms.ts` and also renders the "Sist oppdatert" date on `/salgsvilkar`); for one-time orders also stores `order_defaults`; `promo` when a code was applied
- **Removed Tables:** `subscription_plans`, `bag_deliveries` (FLEXIBLE pricing eliminated need for plans)
- **Removed Fields:** `subscriptions.provider_agreement_id` (moved to `payment_agreements`), `subscriptions.next_billing_date`, `subscriptions.billing_cost_ore`, `subscriptions.recurring_weekday`, `subscriptions.expires_at`, `orders.plan_id`, `orders.extra_kg`, `orders.delicate_items_count`
- `subscriptions.payment_agreement_id` - FK to `payment_agreements` (replaces `provider_agreement_id`)
- `subscriptions.order_defaults` - Stores order generation defaults (JSONB):
  - `initial_address` - Pickup/delivery address
  - `special_instructions` - Pickup details
  - `location_city` - Service area (Bergen/Oslo)
  - `default_needs_ironing` - Ironing preference, derived server-side from the customer's selection at checkout
  - `first_pickup_date` - ISO date for first order pickup (replaces recurring_weekday)
  - `customer_estimate` - Customer's checkout selection + estimate total (stamped onto every generated order)
  - `delivery_if_absent` / `delivery_instructions` - The customer's required choice for delivery when nobody is home (`leave_at_door` | `other`) and the delivery note, set only for `other` (stamped onto every generated order)
- `orders.payment_agreement_id` - FK to `payment_agreements` (for one-time orders without subscription)
- `orders.customer_estimate` - (JSONB, nullable) Customer's self-reported selection from checkout: `{bags, bedding_sets, iron_everyday_items, iron_formal_items, iron_bedding, estimated_total_ore}`. Informational — the binding price is set by the cleaner
- `orders.delivery_if_absent` - (text, nullable) `leave_at_door` | `other`: what the cleaner does at delivery when nobody is home. Required at checkout, NULL only on older orders; the customer can change it until delivery. `orders.delivery_instructions` - (text, nullable, max 500) the delivery note — the text box only appears for «Annet» (`other`), where it is required; null for `leave_at_door`. Texts and validation in `lib/config/delivery.ts`
- `orders.total_cost_ore` - **NULLABLE** (NULL until cleaner sets price)
- `orders.cleaner_payout_ore` - **NULLABLE** cleaner's share in øre, stamped with `total_cost_ore` at pricing time from `calculateOrderPrice().cleaner_payout_ore` (full price, before promo); frozen with the price. Paid monthly by manual bank transfer by the 15th of the next month — the sentence cleaners see is `CLEANER_PAYOUT_TERMS_TEXT` in `lib/config/pricing.ts`; monthly sums in `lib/utils/payout.ts`; the admin's per-month transfer list is `/admin/payouts`
- `orders.actual_weight_kg` - Actual weight after pickup
- `orders.pricing_notes` - The cleaner's note to the customer from the wash count (or the admin's note from a price override); shown to the customer
- `orders.price_calculated_at` - When the wash was counted (or the price last overridden)
- `payments.provider_reference` - Merchant reference for webhook lookups (Vipps charge ID, chr_*)
- `payments.provider_metadata` - Stores Vipps charge/transaction details (JSONB)

**Promo Codes (first-order discounts):**
- **New Tables:** `promo_codes` (shared codes: percentage/fixed, optional cap, validity window, optional global redemption cap) and `promo_code_redemptions` (ledger; `UNIQUE(promo_code_id, customer_id)` enforces once-per-customer)
- **New Field:** `orders.promo` (JSONB) - locked discount snapshot stamped onto the **first** order only; `discount_ore` filled in when the cleaner prices the order
- Flow: customer enters code at checkout → validated + snapshot locked into `payment_agreements.provider_metadata.promo` → stamped onto first order + redemption recorded in the agreement-activated webhook → discount applied when cleaner prices the order (`total_cost_ore` = full − discount; **platform-absorbed**, `cleaner_payout_ore` stays the share of the full price; charge can fall below the 500 kr minimum, and a 0 total skips the Vipps charge)
- Before the order is priced, the customer sees the estimate with the code applied: `estimateAfterPromo(estimated_total_ore, promo)` in `lib/config/pricing.ts` (same rule as the real discount) feeds the `/orders/confirm` summary and sticky bar (terms returned by `validatePromoCodeAction`, kept as `promoTerms` in the order-flow store), the customer order page, the dashboard next-pickup card and the order confirmation e-mail. Cleaner and admin surfaces keep the full estimate
- See `lib/database/promo-codes.ts`, `computeDiscountOre` in `lib/config/pricing.ts`, and [BUSINESS_LOGIC.md](./BUSINESS_LOGIC.md#promo-codes--discounts)

**Subscription Cancellation:**
- Entry point: the dashboard subscription strip → `/dashboard/subscription` (details) → `/dashboard/subscription/cancel` (confirmation) → success page. Action: `cancelSubscriptionAction` in `app/dashboard/subscription/actions.ts`.
- **In-flight orders survive:** only not-yet-picked-up orders (`pending_assignment`, `pickup_scheduled`) are cancelled — `lib/database/orders.ts`'s `cancelOrdersBySubscriptionId`. An order already `picked_up` or beyond is never cancelled by subscription cancellation; it completes and is charged normally, becoming the customer's last order. Unlike order-level cancellation, there is no 24h-notice exception — the split is purely by status. `getActiveOrdersBySubscriptionId` reports what's still non-terminal, used to detect whether an in-flight order remains.
- **Deferred Vipps stop:** if an in-flight order exists at cancel time, the subscription flips to `cancelled` immediately (blocking new order generation via the status guard in `checkAndGenerateNextOrders`), but the Vipps agreement is only stopped once that order settles — otherwise the charge for it (created when the cleaner marks it ready) would fail. `stopVippsAgreementForCancelledSubscription` (`lib/payments/vipps/service.ts`) does the stop; it's safe to call unconditionally (no-ops unless the subscription is cancelled, its agreement is still active, no active orders remain, and **no Vipps charge for the subscription's orders is still pending/authorized** — stopping the agreement would cancel a pending charge; orphan `pending` rows with no `provider_reference` older than 15 min are ignored, see `isOrphanPendingPayment` in `lib/utils/payment-status.ts`) and is called from two places: the charge-captured webhook handler and `completeDeliveredOrder` (`lib/services/complete-order.ts`), which runs it unconditionally on every delivery completion. Between them every ordering is covered: capture-before-delivery (webhook no-ops on the active order, completion stops), same-day delivery with the charge still pending (completion defers, the webhook stops after capture), and 0-total promo orders with no charge event (completion stops).

**One-Time Agreement Stop:**
- A one-time order's Vipps agreement is stopped as soon as nothing more will be charged on it, so it never lingers in the customer's Vipps app. One function does it: `stopVippsAgreementForOneTimeOrder(orderId)` in `lib/payments/vipps/service.ts` (never throws; a failed stop is logged and never fails or undoes the caller).
- Three callers: `cancelOrderAction` and `cancelOrderAdminAction` (right after the cancel write, before the cancellation e-mail, one-time orders only) and `completeDeliveredOrder` (the `else` of the subscription branch). The `charge-captured` webhook keeps its own stop for paid one-time orders.
- Safe to call unconditionally. It stops only when the order is one-time (`subscription_id` NULL, `payment_agreement_id` set), is `cancelled` or `completed`, and its agreement is still `active`. It refuses while a Vipps charge for the order is `pending`/`authorized` (the capture webhook stops the agreement afterwards; orphan pending rows don't count), when the order's payments cannot be read, and for a `completed` order with a price above 0 and no live payment (`hasLivePayment`) — a failed charge must stay retryable with «Belast på nytt», which needs an active agreement.
- So a completed order stops its agreement at delivery when the total is 0 kr (100 % promo, no charge, no capture webhook) or when the charge was captured but the webhook's stop failed.
- Our own stop returns as `recurring.agreement-stopped.v1` with `actor = MERCHANT`, which the webhook ignores. A stop by the customer (Vipps app) or by Vipps marks the agreement `stopped`, leaves the order as it is and e-mails the admins when the order still needs payment — «Belast på nytt» refuses a stopped agreement, so the money has to be collected outside the app.

**Charge idempotency (#115):** `createChargeForCompletedOrder` sends `chargeIdempotencyKey(order.id, <number of the order's payment rows with a provider_reference>)` as the Vipps `Idempotency-Key`. A creation attempt that timed out leaves no reference, so «Belast på nytt» re-sends the same key and Vipps returns the original charge instead of creating a second one (verified against the Vipps test API); after a confirmed charge the key moves on, so a retry of a genuinely failed charge is a new charge. If the count cannot be read, no payment row and no charge are created.

**Migration history:** The migration history was squashed into a single baseline
before production launch — `supabase/migrations/20260606233033_initial_schema.sql`
contains the complete current schema (all tables, enums, functions, triggers, RLS
policies, and grants). The individual incremental migrations (FLEXIBLE pricing
redesign, `order_defaults` refactor, `payment_agreements` decoupling, promo codes,
etc.) were folded into this baseline. New schema changes should be added as fresh
timestamped migrations after it. See [MIGRATION_SQUASH_RUNBOOK.md](./MIGRATION_SQUASH_RUNBOOK.md)
for the squash/remote-reconciliation procedure.

**Order Generation Architecture (Rolling Window):**
The platform uses a **rolling window** pattern that maintains 1 upcoming order at all times:

**Recurring subscriptions:**
1. PaymentAgreement + Subscription created → Vipps checkout
2. Agreement activated → PaymentAgreement + Subscription activated → First order generated with `total_cost_ore = NULL`
3. Cleaner counts the washes after pickup (price set, customer e-mailed) → marks ready → Creates charge via `payment_agreements.provider_agreement_id`
4. Order completes → Next order auto-generated (pickup date based on frequency)
5. Pattern repeats indefinitely until subscription paused/cancelled

**One-time orders:**
1. PaymentAgreement created (no Subscription) → order_defaults stored in provider_metadata → Vipps checkout
2. Agreement activated → PaymentAgreement activated → Single order generated from metadata
3. Cleaner counts the washes (price set) → marks ready (creates charge) → Order completes (no further orders generated); the agreement is stopped when the charge is captured, at completion for a 0 kr total, or right away when the order is cancelled (see One-Time Agreement Stop)

This eliminates batch order generation - orders are created just-in-time as needed.

**Order payload mapping (single source of truth):** There are two order-creation paths — the first order (in the Vipps webhook's `generateFirstOrder`) and the rolling-window next order (in `checkAndGenerateNextOrders`). Both build their `createOrder` payload via **`buildOrderData(orderDefaults, params)`** in `lib/services/order-generation.ts`. This is the only place `order_defaults` → order fields (address, coordinates, service prefs) is mapped, so the two paths can't drift. When adding a field that flows from `order_defaults` onto orders, add it to `buildOrderData` and its test — never assemble a `createOrder` payload inline.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
