# Purchase plan: future expenses, uncertain wishes, and paying from apartados

Status: Phases 1–3 done · 2026-11-28 · scope: Planear (¿Puedo comprarlo?, lista de deseos), Pagos fijos one-time bills, and Ya lo compré.

**Why.** Three places hold "money I'll spend on a future date": ¿Puedo comprarlo?, a deseo, and a **Una vez** bill in Pagos fijos. Each one is sound on its own, but the UI never says which to use. The quick check also gives the wrong answer for anything an apartado already covers. And a real purchase like the one below doesn't fit any of them cleanly.

**Guiding case: the flight.** The Viajes apartado holds the money. The flight costs 20–25k, gets bought sometime between December and January, and is paid in one charge or with MSI. Payment is in Efectivo (after moving money there) or by card, with the Viajes money kept safe either way. Every phase below is checked against this case.

**Decisions already made**

- The quick check stays a separate step before you commit. Wishes and one-time bills stay separate types; we don't merge them into one item with commitment levels.
- A deseo funded from an apartado is the right model for a planned purchase. A **Una vez** bill is for an invoice you owe, like a utility bill.

---

## Phase 1: Copy and guidance (S) ✅ Done

Small changes that make the existing pieces findable and prevent double-counting.

| # | Problem | Change | Size |
|---|---|---|---|
| 1.1 | "Pagos fijos" and its hint ("pagos que se repiten") hide the **Una vez** option. | Rename the section to **Pagos programados** (`src/app/navigation.ts:66`). Hint: "Días de ingreso, pagos que se repiten y pagos únicos". | S |
| 1.2 | "Generado el" is invoice language and means nothing for a planned expense. | Label it **Apartar desde**. Note: "Desde este día se aparta de tu Disponible real." Keep `issued_on` in the data. | S |
| 1.3 | A one-time bill for something an apartado already covers is set aside twice. | In the **Una vez** form, when any apartado has a balance, add a note: "¿Ya tienes un apartado para esto? Mejor agrégalo como deseo y úsalo; así no se aparta dos veces." Link it to Agregar deseo. | S |
| 1.4 | Gasto blocks future dates (REVIEW-PLAN A10), but doesn't say where to go instead. | Under Fecha on a new Gasto, a note: "¿Es un gasto futuro?…" with **Deseo en Planear** and **Pago único**. Both open their forms with the amount, notes as the name, category, and account or card filled in. A date picker can't tell when it hit its limit, so the note is always there on new expenses, not on refunds, edits, or linked payments. | S |

Built as written, plus: the Agregar → Crear item, the Tiempo verb, the setup checklist step, and the error for future dates now say Pagos programados. The URL slug stays `pagos-fijos` so saved links keep working.

**Done when:** someone looking for a "future expense" finds both options from Gasto, and the **Una vez** form warns before setting aside apartado money a second time.

---

## Phase 2: Apartados in ¿Puedo comprarlo? (M) ✅ Done

Today `projectPurchase` (`src/lib/projection.ts:146`) checks only against Disponible real. The single row "Apartados en banco y efectivo" (`src/screens/plan/QuickCheck.tsx:204`) lumps every apartado together. A 25k flight fully covered by Viajes reads as **Faltarían…**.

- [x] Add **Usar apartados** to the quick check, reusing `DrawLines` from the wish form, below Pagar con. Collapsed by default as "+ Usar un apartado".
- [x] `PurchaseInput` gets `draws: BucketDraw[]`. Use the same rule as the plan: a draw is capped by the apartado's projected balance from the purchase date on, and with a card it covers charges as they post (all at once, or monthly with MSI). Reuse the `grant`/`costOn` logic from `src/lib/plan.ts`; don't write a second formula.
- [x] Add one table row per draw: "De {apartado}", requested vs projected. Amber with "Solo tendría $X ese día" when capped. Drop the lumped row once a draw is chosen.
- [x] Verdict copy when apartados cover it all: "Alcanza con {apartado} · tu Disponible real no cambia".
- [x] **Agregar al plan** carries the draws into `bucket_draws`.
- [x] The "Con tus deseos activos" row includes the draft's draws, which `projectPlan` already handles.

**Test:** Viajes has 25,000. A quick check for 25,000 drawing 25,000 from Viajes → `after` equals `before`, and the verdict is "Alcanza". After Agregar al plan, the wish has that draw.

**Decided:** the standalone verdict caps each draw by what the apartado holds **today** (and, for one in an Ahorro account, what that account holds), with no projected rules or contributions. That matches the quick check's base line, which also leaves rules out: counting a rule's deposit into the apartado without taking it out of Disponible real would count the same money twice. The "Con tus deseos activos" row still runs the full plan, rules included. A capped draw reads "Hoy tiene $X". Draw logic lives in `projectPurchase` (`grantDraws`, `drawableToday`); tests are in `src/lib/purchaseDraws.test.ts`.

---

## Phase 3: Ranges for amount and date on wishes (M–L) ✅ Done

The core of the flight case. Both fields are optional; a wish without them behaves exactly as today.

### Data

`plan_items` gets two nullable fields. They need no IndexedDB index and so no schema step, but the migration and backup checklist still applies:

| Field | Meaning |
|---|---|
| `amount_min` | Lower end of the price. `amount` stays the number the plan uses (the high end, to be cautious). Null = exact price. |
| `target_date_end` | End of the window. `target_date` is its start. Null = one date. Only valid when `target_date` is set. |

- [x] Add `amount_min` to `plan_items` in `src/db/moneyFields.ts:24` so it's converted to centavos like `amount`.
- [x] Merge rule unchanged: match `uuid`, keep the newer `updated_at`. Older backups read both fields as null.
- [x] Update the `plan_items` row in `docs/PLAN.md` → Data.

### Form (`ItemForm`)

- [x] Monto: a "Precio exacto / Entre" choice. **Entre** shows two amount fields (mínimo, máximo); validate mínimo < máximo.
- [x] Cuándo: add **Entre fechas** to "En una fecha / Lo antes posible", with two date fields; validate start ≤ end. The window is capped at `PLAN_MAX_MONTHS`.
- [x] Draws are validated against the maximum.

### Engine (`src/lib/plan.ts`)

- [x] **Placement:** a windowed wish is placed at its start date. Wishes below it see it there, which is the cautious choice (money leaves earliest, and apartados have contributed least).
- [x] **Window check:** for a windowed wish, also run `tryAt` on the start date, each projected payday inside the window, and the end date. `ItemResult` gets `window: { allFit: boolean; firstFit: Date | null }`. This is reporting only; it doesn't move the wish.
- [x] **Low price:** `ItemResult` gets `afterAtMin`, the lowest point if the wish costs `amount_min` (one extra `tryAt` with the amount swapped). Reporting only.
- [x] `whenLine` and the roster read "1 dic – 31 ene", and the amount reads "$20,000–25,000".
- [x] Status rules: `fits` if `allFit`, `tight` if it fits only part of the window, `short` if no date in the window fits.

### Dossier

- [x] Window line: "Alcanza cualquier día entre el 1 dic y el 31 ene" / "Alcanza desde el 15 dic" / "No alcanza en esas fechas".
- [x] Price line: "Si cuesta $20,000, te quedarían $X en tu punto más bajo."
- [x] **Ya lo compré** prefills `amount` (the max), and the user types what they actually paid. Paying less than the max needs no special handling.

### Other places that read `target_date`

- [x] Presupuesto (`src/lib/budgets.ts:115`): a windowed wish shows as "Planeado" in its start month only.
- [x] Tiempo with **Mostrar plan en Tiempo**: it follows placement (start date). Tiempo shows the plan's effect per day, not wish names, so there is no per-day label to change.
- [x] ApartarForm: the target date is the window's start.

Built in `src/lib/plan.ts` (`windowEnd`, `priceMin`, `ItemResult.window`, `ItemResult.lowestAtMin`). The roster status reads "Desde el {fecha}" for a window that fits only from a later payday. The dossier's Costo row shows the maximum, which is what the plan uses.

**Tests:**
- Wish $20–25k, 1 Dec–31 Jan, drawing from Viajes, with a payday on 15 Dec that brings Viajes up to the max → `firstFit` = 15 Dec, `allFit` = false, status `tight`.
- The same wish with Viajes already at 25k → `allFit`, status `fits`.

---

## Phase 4: Contado vs MSI comparison (S–M)

MSI already works per wish (`msi_months`, with apartado draws covering monthly charges, and `cardDrawsLeft` suggesting the apartado at card payment). What's missing is seeing the options side by side.

- [ ] In the wish dossier, when the wish is on a card, add a **Comparar pagos** table with Contado / 3 / 6 / 12 MSI (only terms in `MSI_TERMS`). Each row shows the monthly charge, how much of the apartado is still unused at the end of the plan, and the lowest point. Each row runs `projectPlan` with that wish's `msi_months` swapped. The current choice is highlighted; tapping a row saves it.
- [ ] Same table, collapsed, in ¿Puedo comprarlo? when a card is chosen.
- [ ] Note under the table: "Solo meses sin intereses. Si tu aerolínea cobra intereses, el costo real es mayor."

**Test:** wish 24,000 on a card, Viajes draw 24,000. Contado → Viajes is drawn fully the day of purchase. 12 MSI → Viajes is drawn 2,000 per statement, and the lowest point is the same or higher.

Out of scope: installments with interest.

---

## Phase 5: Real accounts in "Pagar con" (M)

Today the only non-card choice in ItemForm and QuickCheck is "Banco o efectivo", and wishes always save `payment_method: 'bank'`. The data model's `cash` value is never set. Only BuyForm lists real accounts.

- [ ] `plan_items` gets `account_id` (nullable). `payment_method` is derived from the account type (`cash` for an Efectivo account, otherwise `bank`). Older wishes keep `account_id: null`, read as "Banco o efectivo".
- [ ] "Pagar con" in ItemForm and QuickCheck lists liquid accounts by name (`selectable(...).filter(isLiquid)`), then cards, the same list as BuyForm.
- [ ] **Savings accounts are not a payment source.** Money in an Ahorro account is spent through **Usar apartados**, and Ya lo compré already brings it over with **Traer a**. Help text: "¿El dinero está en Ahorro? Úsalo desde Usar apartados."
- [ ] Per-account warning, using today's balance only: if the chosen account's balance today is below what the purchase takes from it (cost minus what liquid-held apartados cover), show "Hoy {cuenta} tiene $X. Pasa dinero antes de comprar." The verdict stays based on pooled Disponible real.
- [ ] Ya lo compré preselects the wish's `account_id`.

**Test:** wish 25,000 from Efectivo (balance 2,000) with Viajes held in bank covering 25,000 → the verdict is "Alcanza", plus a note to move money to Efectivo first.

**Out of scope for now:** projecting per-account balances, and planned transfers ("move 25k to Efectivo on Dec 1"). Projection stays a single pooled Disponible real. Add these only if the warning above proves insufficient.

---

## How the flight case works after these phases

1. In ¿Puedo comprarlo?, type 25,000 on 1 Dec, use Viajes → "Alcanza con Viajes". Tap Agregar al plan.
2. Edit the wish: Entre $20,000 y $25,000, Entre 1 dic y 31 ene, Pagar con: Efectivo.
3. The dossier says "Alcanza cualquier día entre el 1 dic y el 31 ene", and "Si cuesta $20,000…".
4. Switch Pagar con to the card and look at Comparar pagos to decide between contado and MSI.
5. On the day: Ya lo compré, entering the real price. With Efectivo, the Viajes reservation is used up. With a card, it covers the card reserve, and later card payments offer the rest of Viajes.

## Order and size

| Phase | Size | Depends on |
|---|---|---|
| 1. Copy and guidance | S | — |
| 2. Apartados in ¿Puedo comprarlo? | M | — |
| 3. Ranges for amount and date | M–L | — |
| 4. Contado vs MSI comparison | S–M | 2 (for the quick-check version) |
| 5. Real accounts in Pagar con | M | — |

Every phase closes the [new-feature checklist](PLAN.md#new-feature-checklist). When a phase ships, move its items into `docs/PLAN.md` → Plan — lista de deseos and tick them there.
