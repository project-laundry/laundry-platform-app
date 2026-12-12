# Demo smoke test plan

Run this the evening before and again ~1 hour before the demo. Use **staging** (`test.nooracare.no`, Vipps test) unless you intend to show production. Tick each box; anything unticked is a go/no-go item.

## 0. Pre-flight (10 min, no browser needed)

- [ ] `develop` is the branch you want to show. Latest GitHub Actions run for `staging.yaml` is green.
- [ ] Vercel preview for `develop` is green and `test.nooracare.no` serves it (check the footer/latest change is visible).
- [ ] Vipps webhook is registered for staging: `npm run webhooks -- list` shows `https://test.nooracare.no/api/webhooks/vipps/recurring` with all `recurring.*` events.
- [ ] Vipps MT test app is installed on your phone and logged in with a test user (get one from the Vipps test portal if needed).
- [ ] `npm test` and `npm run lint` pass locally on `develop`.

## 1. Accounts you need (prepare tonight)

| Role | Account | Notes |
|------|---------|-------|
| Customer | a **fresh** email you control | Signing up live is part of the demo. Have a second fresh email as backup. |
| Cleaner | approved, `is_accepting_orders = true`, base city = demo city, weekly schedule includes the pickup weekday | Check in `/admin/cleaners`. If none, run `npm run seed:test-users -- --count=2 --city=Bergen` against staging and activate one. |
| Admin | your admin login | |

Keep three browser profiles/windows open (customer, cleaner, admin) so you never log out mid-demo. There is no driver in this version — the cleaner picks up and delivers.

## 2. Public pages (5 min)

- [ ] `/` loads, no console errors, CTA leads to `/orders/wash`.
- [ ] `/pris-kalkulator` calculates and the estimate matches what step 1 of checkout shows.
- [ ] `/bli-renser`, `/kontakt`, `/salgsvilkar`, `/personvern`, `/personvern-renser` all render.
- [ ] A random URL (`/foo`) shows the Norwegian 404 page.
- [ ] Check on a phone-width viewport: no horizontal scroll on the landing page and checkout.

## 3. Customer signup and checkout (the main demo path)

- [ ] `/auth/signup` with the fresh email. Confirmation email arrives, link lands on the dashboard (not `/auth/error`).
- [ ] Signing up again with the same phone/email shows the clear Norwegian duplicate error.
- [ ] `/orders/wash`: pick bags + bedding + ironing. Estimate updates live.
- [ ] `/orders/pickup`: address in the demo city, **pickup date at least 2 days out** (same-day pickup is offered until 15:00, but the customer can only cancel until 24 hours before pickup — so pick a later date to test cancelling). There is no frequency choice: every order is a one-time order.
- [ ] `/orders/confirm`: summary matches. Enter a promo code (create a fresh one in `/admin/promo-codes` for the demo; it can only be redeemed once per customer). Invalid code shows an inline error.
- [ ] Click pay: redirected to Vipps test, approve in the MT app.
- [ ] `/orders/success` polls and flips to "active" within ~10 s. If it hangs, the webhook did not arrive: check Vercel logs for `/api/webhooks/vipps/recurring`.
- [ ] `/dashboard`: no subscription strip, the order listed with status "pickup scheduled", cleaner assigned, delivery shown as "Estimert levering".
- [ ] `/orders/details/[orderId]` shows address, date, estimate and the promo line.

Also test the abandoned checkout once: start checkout, cancel in Vipps. `/orders/success` shows «Betalingen ble avbrutt», the dashboard shows no new order, and a new checkout must succeed afterwards.

## 4. Admin view of the new order

- [ ] `/admin` overview counts went up by one order.
- [ ] `/admin/orders` lists it; detail page shows the assigned cleaner and the promo snapshot.
- [ ] Reassign to another cleaner and back (proves the reassignment action works).
- [ ] `/admin/customers/[id]` shows the new customer and their order, with no «Abonnement» card.
- [ ] `/admin/payments` has **no** payment yet (price is set by the cleaner).

## 5. Cleaner: pickup

Log in as the cleaner on `/dashboard/cleaner`.

- [ ] The mission is in the list; `/dashboard/cleaner/[orderId]` opens and shows the customer's address, phone and instructions.
- [ ] «Jeg har hentet tøyet» → status `picked_up`.
- [ ] Customer dashboard reflects the step after refresh.
- [ ] Admin fallback: «Marker som hentet» on `/admin/orders/[orderId]` does the same for an order still in `pickup_scheduled` (try it on a second order if you have one).

## 6. Cleaner: count, wash and mark ready (creates the Vipps charge)

Still on `/dashboard/cleaner/[orderId]`.

- [ ] Count: set «Antall vask» (and the bedding sets to iron when ironing was ordered), add a note, «Bekreft opptelling» → status `ready_to_wash`. The price shows the 500 kr minimum when the count is small, and the promo discount comes off after that. The customer gets the e-mail «Vasken er talt opp».
- [ ] A count that prices the order above the customer's estimate requires a note and sends the order to the customer for approval instead (`awaiting_price_approval`) — keep the count at or below the estimate for the main demo path.
- [ ] «Start vask» is disabled until every item of the checklist is ticked → status `in_cleaning`.
- [ ] Order with ironing: «Vasken er ferdig – start stryking» → status `in_ironing`.
- [ ] «Tøyet er klart til levering» (tick the checklist, confirm) → status `ready_for_delivery`.
- [ ] `/admin/payments` shows a payment for the discounted amount with status `pending`, and the Vipps MT app shows the charge. The charge is due the day after, so `pending` is normal, not a failure; the row becomes captured when Vipps draws the money.
- [ ] Bonus: a 100 % promo code order completes with no payment row at all.

## 7. Cleaner: delivery

- [ ] `/dashboard/cleaner/[orderId]` shows the delivery step the moment the order is ready (it does not wait for the estimated delivery date).
- [ ] «Tøyet er levert» → `completed`. Admin fallback: «Marker som levert» on `/admin/orders/[orderId]`.
- [ ] Customer dashboard: completed order in history, **no** new upcoming order (one-time orders do not regenerate). The Vipps agreement shows as stopped in the MT app once the charge is captured (at delivery for a 0 kr order).
- [ ] Admin overview counts updated.

## 8. Cancellation and reschedule

- [ ] On a second, fresh order: `/orders/[orderId]/reschedule` to a later date. Cleaner stays the same, order still shows in the cleaner list.
- [ ] `/orders/[orderId]/cancel` → confirm. The order is cancelled, no replacement order is generated, and the success page does not mention «abonnement».
- [ ] Set the pickup date to tomorrow (admin edit) and confirm the cancel link is replaced by the notice with our e-mail address. Set it to today and confirm «Endre dato» disappears and `/orders/[orderId]/reschedule` shows the "contact us" note.
- [ ] Subscriptions are hidden (`SUBSCRIPTIONS_OFFERED = false`): `/dashboard/subscription` redirects to `/dashboard`.

## 9. Cleaner onboarding (if you will show it)

- [ ] `/bli-renser/signup` with a fresh email → confirmation → steps 1–5 in order. Jumping ahead by URL sends you back to the right step.
- [ ] Step 1 rejects a tax id already in use.
- [ ] Confirm → `/bli-renser/success`. Cleaner appears in `/admin/cleaners` as pending; open it, check the onboarding data, press «Godkjenn»; the cleaner can now log in to `/dashboard/cleaner`.

## 10. Role guards (2 min)

- [ ] Customer visiting `/admin`, `/dashboard/cleaner`, `/dashboard/driver` is redirected or gets 404, not a crash.
- [ ] Logged-out visit to `/dashboard` goes to `/auth/login`.
- [ ] Logout works from every role.

## Demo-day hygiene

- Do the full path (sections 3–7) once tonight so the demo data already exists, then keep a **second fresh customer** for the live run.
- Pickup dates: the DB rejects dates in the past, and cancel needs > 24 h notice, so always pick 2+ days out.
- If Vipps is slow, the fallback is to show the admin order detail and the cleaner dashboard on pre-created data.
- After testing, delete the throwaway customers in the Supabase staging dashboard if you want clean admin counts.

## Go / no-go

Go if sections 0, 3, 5, 6, 7 are fully green. Sections 8–10 can fail on minor points and still be demoed around.
