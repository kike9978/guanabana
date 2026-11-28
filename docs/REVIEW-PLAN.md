# Review plan: money-logic fixes and UX / information architecture

Status: all four phases done · 2026-11-27 · scope: everything on `review-hardening` as of 07237f3 plus the working tree.

Two parts. **Part A** fixes logic that can make Disponible real wrong or invites data-entry mistakes. **Part B** is the UX review: where options, actions, and starting points live, and whether a redesign is worth it.

**Short answer on the redesign:** keep the visual system. The structure needs to change in a few targeted places. Most screens are good on their own, but the paths between them are weak. Setup screens hang off Inicio with no way back, Settings and Backup are nearly hidden, and the same job (plan a purchase, see upcoming payments) is split across two or three places. That is an information-architecture fix of roughly one to two weeks, not a rewrite.

---

## Part A — Money-logic fixes (do first)

Ordered by risk to the user. Each item lists the fix and the test that proves it.

| # | Problem | Fix | Test | Size |
|---|---|---|---|---|
| A1 | An overdue bill stops being reserved once the pay period rolls over (`billCommitments` only looks in `[cycle.start, cycle.end)`, `src/lib/cycle.ts:166`). | Also include unpaid occurrences from `start_date` (capped at about 90 days back) that are before `cycle.start`, marked `overdue`. Same rule as loan installments. | Bill due day 14, payday 15, today 16, unregistered → still reserved and listed as "Venció hace 2 días". | S |
| A2 | Deleting or editing an income leaves its savings-rule moves in the apartados (`reverseLinkedMoves` only looks up `tx_id`, `src/db/ledger.ts:72`). | Deleting reverses moves by `tx_id` **or** `income_tx_id`. Changing an income's amount, date, or account asks: "Esta regla se calculó con X. ¿Revertir lo apartado y volver a aplicar?" Editing the notes or category alone doesn't ask. Update the delete-confirmation copy. | Delete an income that has rule moves → apartado balance returns to what it was before. | M |
| A3 | A savings rule into an apartado held in an Ahorro account only writes apartado moves; the money stays in Banco and still counts as spendable. | For non-liquid apartados, the rule writes a **transfer** from the income account to the apartado's account plus the linked move (reuse `depositToBucket`). The preview shows that line as "Transferir a {cuenta}". The `after` and `short` previews then treat every line the same way. | Retirement apartado in a savings account → after the rule, Banco drops, Ahorro rises, and "Sin apartar" doesn't go negative. | M |
| A4 | Every active income item splits the pay period and shifts which income counts as 1st or 2nd. | Add `is_main` (default true for existing items; asked on the form as "¿Es tu ingreso principal?"). Only main incomes set the cycle boundaries and the 1st/2nd ranks. Other incomes still project. A main income adjusted to 0 for one date keeps its slot but **does not** end the cycle (reserve through the next real income). | A 500 MXN side income on day 5 no longer cuts the 1st–15th cycle. | M |
| A5 | A bill paid through "+ Gasto" is counted twice (the expense isn't linked to the bill). The AI import has the same gap. | In ExpenseForm, add a "Pago programado" picker that mirrors the income one: unpaid bill occurrences within ±10 days that match amount or category. Unlike income, **nothing is preselected**; the user picks. The AI import commits rows flagged "Parece {bill}" with `recurring_id` + `occurrence`. | Manual CFE expense linked → the reserve drops by exactly that amount once. | M |
| A6 | Income defaults to Ingreso principal and to the nearest payday. The account also defaults to the first account in the list (it can be a savings account) even after a payday is linked; found while checking Phase 1 in the app. | Only preselect the payday link when the amount is within ±20% of the expected amount. Otherwise default the category to "Otro ingreso" and the link to "No es un pago programado". Picking a payday fills in its account. | A 300 MXN refund near payday doesn't mark the paycheck as received. | S |
| A7 | A partial loan payment counts as a full installment. | When the payment differs from the installment amount, ask: less → "Pago parcial" (log it as an abono, `loan_extra_id`, and keep the installment open); more → "Cuota + abono extra" (split into two movements). | Paying 500 on a 2,000 installment leaves the installment open and the remaining balance lowered by 500. | M |
| A8 | Opening balance plus a new account with a balance doubles the money. | When Saldo sin origen is above 0, the new-account form defaults to "Mover desde Saldo sin origen" (a transfer) and shows "¿Es dinero nuevo?" as the alternative. | Create Banco 12,000 with an opening balance of 12,000 → total liquid stays 12,000. | S |
| A9 | The card-payment helpers write transfers and releases before the payment exists. | Stage those moves and commit them in the same write as the payment (`applyLedger` with `putMany` + `bucketMoves`). Cancel then leaves nothing behind. | Choose "Traer de Viaje", then cancel → no transfer is saved. | M |
| A10 | Future dates take effect today. | Set `max=today` on the date fields in Gasto, Ingreso, Transferencia, and Pago TDC. Scheduling future items belongs in Pagos fijos. | — | S |
| A11 | For a "full" card, the payment row includes future meses-sin-intereses charges (`src/lib/upcoming.ts:20`). | Use `payableBalance` for every strategy. | — | S |
| A12 | A missed card due date just disappears. | Keep the due row while the statement is unpaid after its due date, in amber, as "Venció". | — | S |
| A13 | No guard against overpaying a card or spending over its limit. | Warn (don't block) when a payment is more than the debt, or when a card expense takes the balance over the limit. | — | S |
| A14 | The import's duplicate check only matches the same day. | Match within ±3 days on the same account or card with the same amount. | — | S |

A2 and A5 share one idea: **a movement owns everything it caused, and everything it settles.** Write that as one ledger rule, documented in the README, so future features follow it.

---

## Part B — UX and information architecture

### B1. How the app is laid out today

```
Status strip (breadcrumb, payday meter, clock) — breadcrumb not tappable
│
├─ Inicio ── chips (Banco, Efectivo, TDC, Ahorro → Cuentas; Préstamos/Te deben → Préstamos)
│            verbs: Gasto · Ingreso · Cuentas · Pagos fijos · Préstamos
│            panels: Saldo inicial · Regla pendiente · Revisión de efectivo · Próximos 14 días · Apartados
│            dossier: Disponible real (+ small "Ajustes" link)
├─ Tiempo ── verbs: Pagos fijos · Préstamos · Con/Sin plan; calendar + day panel
├─ Movimientos ── Lista · Estadísticas · Precios; sparkle (IA)
├─ Ahorro ── Nuevo apartado · Ajustes; apartados; rules panel
├─ Proyección ── ¿Puedo comprarlo? · Plan · Presupuesto
└─ Agregar ── Gasto · Ingreso · Transferencia · Pago TDC · Regla de ahorro · Préstamo

Sub-screens (no tab highlighted, no back button):
  Cuentas y tarjetas · Pagos fijos · Préstamos · Ajustes (settings, categories, backup, balance check)
```

### B2. What's in the right place

- **Inicio answers the core question first.** The hero figure, its breakdown, and "Próximos 14 días" are exactly what someone opens the app for. Being able to act on an upcoming row ("Registrar pago", "Ajustar este pago") is the strongest pattern in the app.
- **Context-prefilled forms.** Registering a bill, installment, or cash review opens the form already filled in. Keep this everywhere.
- **Dossier pattern.** Selecting an account, apartado, loan, or wish opens its detail with that object's verbs. Very clear.
- **Previews before money moves.** "Disponible real después" before confirming is excellent and should be standard on every money-changing action.

### B3. Problems, ranked

**P1 — Sub-screens are dead ends.** Cuentas, Pagos fijos, Préstamos, and Ajustes have no back control, no highlighted tab, and a breadcrumb that isn't tappable. In an installed iOS app there is no back gesture, so the only way out is a tab, which loses where you were.
→ Add a back control on every sub-screen and make the breadcrumb tappable. Highlight the parent tab.

**P2 — Settings and Backup are almost hidden.** Ajustes is reachable only from a small link on the Disponible real panel and a button in Ahorro. Backup, the most important safeguard in a local-first app, lives there, and its 30-day reminder only shows *inside* Ajustes.
→ Give settings a permanent entry (a menu icon in the status strip). Show the backup reminder on Inicio as a panel, like Revisión de efectivo.

**P3 — The most important payment can't be registered from where it's shown.** Card due rows in Próximos 14 días and Tiempo have no action (`cardEvents` builds them without `action`). The user has to leave, open Agregar → Pago TDC, and pick the card again.
→ Make card due rows open Pago TDC prefilled with the card and the suggested amount.

**P4 — "Ahorro" means two different things.** The Ahorro chip on Inicio shows the total in savings *accounts* and opens Cuentas. The Ahorro *tab* is about apartados. Users will tap the chip expecting apartados.
→ Rename the chip "Inversión" (or "Cuentas de ahorro"), or point it at the Ahorro tab with accounts shown there. Use one word per concept everywhere: *cuenta de ahorro* for the place, *apartado* for the purpose.

**P5 — Planning is split across three views that repeat each other.** "¿Puedo comprarlo?" and "Plan" share the same income, daily-spend, and extra-expense sliders and the same "Disponible real por ingreso" panel; Comprar exists mostly to feed Plan. Presupuesto (category spending limits) is about *past* spending, yet sits under Proyección.
→ Merge Comprar into Plan: "¿Puedo comprarlo?" becomes the top of Plan (type a price, see the verdict, "Agregar al plan"). Move Presupuesto to Movimientos as a fourth view next to Estadísticas, since both read the same spending.

**P6 — The Agregar sheet mixes movements with setup.** Gasto, Ingreso, Transferencia, and Pago TDC are movements. "Regla de ahorro" is an action on an existing income, and "Préstamo" is an object you set up. Meanwhile common needs are missing or hidden: refunds are a *negative amount*, "Apartar" lives only in Ahorro, and a new fixed bill or payday is only in Pagos fijos.
→ Split the sheet into **Registrar** (Gasto, Ingreso, Transferencia, Pago TDC, Reembolso) and **Crear** (Pago fijo, Préstamo, Apartado). Make Reembolso an explicit choice and drop the negative-amount convention from the UI. Remove Regla de ahorro from the sheet; it already appears where it's needed (after saving an income, on Inicio, and in Ahorro).

**P7 — No guided setup.** The app's accuracy depends on paydays, bills, and cards being set up, but a first run only asks for an opening balance. Pagos fijos is the backbone of the pay cycle, and it's a small verb on Inicio.
→ Show a setup checklist on Inicio until it's done: ① Saldo o cuentas ② Días de ingreso ③ Pagos fijos ④ Tarjetas ⑤ Préstamos (optional) ⑥ Respaldo. Each step opens its form and the checklist hides when complete. Without paydays, the hero should say the figure is an estimate ("estimado · 15 días").

**P8 — A registered item vanishes, with no confirmation or undo.** Registering from Próximos 14 días removes the row and returns to Inicio. To check or undo, the user has to go to Movimientos and find it in an unfiltered list with no search.
→ Show a short confirmation with **Deshacer** after every save. In Movimientos, add search by text, account or card, and category, plus month grouping.

**P9 — Inicio's verb row duplicates navigation.** Gasto and Ingreso duplicate Agregar; Cuentas, Pagos fijos, and Préstamos duplicate the chips and Tiempo's verbs. Five buttons push the important content down on a phone.
→ Keep Gasto and Ingreso (the most frequent actions). Move the rest into the menu from P2 and the setup checklist from P7. The chips already open Cuentas and Préstamos.

**P10 — Keyboard glyphs on a phone.** The `A / B / X / G` badges are part of the HUD look but mean nothing on touch, and they compete with the labels.
→ Show them only when a hardware keyboard is detected (`pointer: fine`), or reduce them to a decorative dot.

### B4. Proposed structure

```
Status strip: ‹ back (on sub-screens) · tappable breadcrumb · payday meter · ≡ menu
│                                                             └ Cuentas y tarjetas · Pagos fijos · Préstamos
│                                                               Categorías · Respaldo · Ajustes
├─ Inicio       hero + breakdown · setup checklist / backup / pending-rule panels · Próximos 14 días (all actionable) · Apartados
├─ Tiempo       calendar · Pagos fijos list for the month · Con/Sin plan
├─ Movimientos  Lista (search, filters) · Estadísticas · Presupuesto · Precios
├─ Ahorro       apartados · reglas · Apartar / Retirar / Mover
├─ Planear      ¿Puedo comprarlo? (top) · lista de deseos · supuestos · Disponible real por ingreso
└─ Agregar      Registrar: Gasto · Ingreso · Transferencia · Pago TDC · Reembolso
                Crear:     Pago fijo · Préstamo · Apartado
```

Still five tabs plus Agregar, so the command bar doesn't change. Rename "Proyección" to "Planear": a verb says what the user does there.

### B5. Is the redesign worth it?

**Yes for the structure (B4), no for the visuals.** The HUD visual system is consistent and documented, and changing it would only cost effort. The structural problems (P1–P7) cause real errors: missed card payments, never backing up, duplicate entries, and misreading "Ahorro". Most fixes are moves and additions, not rewrites:

| Change | Kind | Size |
|---|---|---|
| Back control, tappable breadcrumb, highlighted parent tab (P1) | shell | S |
| ≡ menu and backup reminder on Inicio (P2) | shell + panel | S |
| Actionable card due rows (P3) | timeline | S |
| Renames: Ahorro chip, Proyección → Planear (P4) | copy | S |
| Merge Comprar into Plan; move Presupuesto (P5) | screens | M |
| Agregar sheet split, Reembolso, Apartado (P6) | sheet + forms | M |
| Setup checklist (P7) | Inicio panel | M |
| Save confirmation with undo; Movimientos search (P8) | shared + list | M |
| Trim Inicio verbs; hide glyphs on touch (P9, P10) | cleanup | S |

---

## Suggested order

1. **Phase 1 — Correctness (A1–A5).** ✅ Done. Also fixed seven places where the centavos change fed `String(cents)` into peso fields (100× amounts).
2. **Phase 2 — Cheap wins (A6–A14, P1–P4, P10).** ✅ Done. P4 renamed the Ahorro chip to “Cuentas de ahorro” and the Proyección tab to “Planear”. Card payments also default to bank instead of the first account listed.
3. **Phase 3 — Structure (P5, P6, P9).** ✅ Done. Planear is one screen with ¿Puedo comprarlo? on top, which now also checks the purchase on top of your active wishes. Presupuesto is a Movimientos view. The Agregar sheet is split into Registrar and Crear, Reembolso replaced negative amounts, and Inicio keeps only Gasto and Ingreso.
4. **Phase 4 — Guidance (P7, P8).** ✅ Done. Para empezar checklist on Inicio, “guardado · Deshacer” after each form save, and search, account and category filters with month groups in Movimientos.

Each phase ends with `bun run check` and a run-through on a phone-sized viewport of these flows: first run, payday with rules, paying a card, paying a bill, logging a refund, and planning a purchase.

---

## Follow-ups after the plan (done)

- Undo for installment payments and card payments saved with apartado money; Día de ingreso in Crear; the first rule subtracts bills still unpaid from before the income and issued invoices; month-header spacing in Movimientos.
- A savings rule and its balance correction are one write, so a failure never leaves the correction alone.
- Editing the amount of a wish bought with Ahorro apartados says the transfers stay as they were. Purchases that drew from apartados in bank or cash were already delete-only.
- Deleting a loan with payments asks: keep them as plain movements (loan links cleared, balances unchanged) or delete them (their money returns).
- "Apartado este periodo" no longer counts deposits that were later reversed.
- Removed the unused `cardEventsInMonth`.
