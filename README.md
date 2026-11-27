# Guanabana

Local-first cashflow and savings app for people who live in MXN and get paid on a few income events a month. It answers one question: **¿Cuánto tengo de verdad?** That's what you really have, minus what is already promised before your next income.

There is no backend. All data stays in the browser (IndexedDB). AI features are manual and opt-in: the app writes a prompt, you paste the model's JSON back, and the app validates it before anything is saved.

- Product scope and visual system: [`docs/PLAN.md`](docs/PLAN.md) (source of truth)
- Product, UI, and phone rules: [`.cursor/rules/`](.cursor/rules)

## Develop

Requires [Bun](https://bun.sh).

```bash
bun install
bun run dev        # Vite dev server
bun run check      # typecheck + lint + tests
bun run build      # production build in dist/, including the service worker
```

User-facing copy is Spanish (Mexico). Code, schemas and identifiers are English.

## Layout

| Path | What lives there |
|---|---|
| `src/lib/` | Pure money logic: real available, income cycle, loans, budgets, projections. Covered by unit tests. |
| `src/db/` | IndexedDB access. `ledger.ts` is the only writer of movements and balances, and each write is one atomic transaction. |
| `src/db/db.ts` | Schema. Change it by appending a step to `SCHEMA_STEPS`; never edit a shipped step. |
| `src/db/migrations.ts` | Data fix-ups that run on start and after a restore (safe to rerun). |
| `src/db/backup.ts` | Backup export (optionally encrypted), validation, restore with undo. Format 1 files (pesos) are converted to centavos on import. |
| `src/screens/` | One file per screen. Larger screens keep their forms and dossiers in a folder of their own (`add/`, `loans/`, `plan/`, `ahorro/`, `cuentas/`), with shared constants in `shared.ts`. Screens other than Inicio load on demand. |
| `src/components/` | Shared HUD pieces (`hud.tsx`, `fields.tsx`) and the shell. |
| `sw/service-worker.js` | Service worker template. The build fills in the asset list and a build id. |

## Data rules worth knowing

- Balances are stored on each account and card, and only `ledger.ts` changes them. Each row also keeps an `opening_balance`, and **Ajustes → Revisión de saldos** flags any balance that no longer equals its opening balance plus its movements.
- **Amounts are integer centavos** everywhere: stored, computed, and compared (`123450` is 1,234.50 MXN). Convert only at the edges: `parseMoney` for typed text, `moneyInput` to prefill a field, `formatMoney` / `formatAmount` to show, `asCents` for model JSON. Round computed amounts with `roundMoney`.
- A new money field must be added to `MONEY_FIELDS` in `src/db/moneyFields.ts`, which drives the pesos → centavos upgrade and old-backup import.
- A restore replaces everything, and the previous data is kept for **Deshacer restauración**.
- Every write is announced to other open tabs (BroadcastChannel), so they reload what changed.
- Tests that touch IndexedDB use `fake-indexeddb` (see `src/db/*.test.ts`).
