# SPEC — Gajian: Atomic Batch Payroll on Stellar

Locked 20 Dec 2026, before feature code. Scope contract: a feature not in this file is not built; a new feature replaces one, never adds.

## Problem
Indonesian micro/small businesses (UMKM) pay staff by cash or one-by-one manual transfers, with paper payslips nobody can verify later — disputes over bonuses and kasbon (salary advances) have no shared source of truth.

## Solution
Gajian turns a payroll table (base salary + bonus − kasbon, in IDR) into ONE atomic Stellar transaction with one payment operation per employee and a memo hash of the payslip batch, so either everyone is paid or no one is, and every employee can verify their own payslip against the chain.

## Rubric → feature map (Stellar Hacks: Full Orbit)
- Working product 30 → F1 (real multi-op testnet tx, 1-command judge run) + F3 (validation, preflight, labeled replay fallback)
- Innovation 25 → F1+F2 (atomic multi-op payroll + payslip-hash memo + employee self-verification; a twist on classic Stellar primitives, not a generic wallet)
- Market fit 25 → F1+F2 (IDR payroll table with kasbon, CSV deduction summary for the bookkeeper)
- Code quality 20 → small Node codebase, official SDK only, node:test suite incl. negative cases, honest README

## Locked stack
Node.js >= 20, ONE dependency (@stellar/stellar-sdk, official), node:http stdlib server, vanilla HTML/JS page, node:test. Stellar TESTNET only (Horizon + friendbot). No database; state in memory + JSON files under data/ (gitignored).

## Must-have features (max 3)
- F1 Happy path: enter/edit employee rows (name, Stellar address, base IDR, bonus IDR, kasbon IDR) → review table with net pay → "Pay batch" builds, signs (throwaway testnet employer account, auto-funded via friendbot) and submits ONE multi-operation payment tx with memo hash of canonical payslip JSON → result screen with tx hash + explorer link. Demo seed: 3 generated, friendbot-funded employee accounts so judges pay real testnet accounts in <30s with no wallet of their own. IDR→XLM at a static, clearly labeled DEMO rate (1 XLM = 1,000 IDR), integer stroop math.
- F2 Verifiable receipts: per-employee receipt view (link with tx hash + employee index) that fetches the tx + operations from Horizon, recomputes the payslip hash, and shows MATCH/MISMATCH for amount and hash; plus CSV deduction-summary export from the review table.
- F3 Error/fallback: row validation before signing (invalid address, negative/zero net, duplicate address, empty batch) with per-row errors; preflight Horizon check that every destination account exists (an unfunded destination would fail the whole atomic tx) with a clear blocking message; labeled REPLAY mode showing a real recorded testnet batch tx (hash + explorer) when Horizon/friendbot is unreachable — never presented as live.

## Out of scope (explicit)
Auth/login, admin panel, dark mode, mainnet, real IDR on/off-ramp, live FX oracle, Soroban contracts, multi-currency assets, employee accounts/wallets management, notifications (WA/email), tax calculation (PPh21/BPJS), recurring schedules, database, mobile app.

## Judge demo script
1. `npm ci && npm start` → open http://localhost:8787
2. Demo payroll (3 employees) is preloaded; click "Pay batch" → real testnet tx hash + explorer link within seconds.
3. Open an employee receipt link → Horizon-verified amount + payslip hash MATCH.
4. Break a row (bad address / kasbon > salary) → blocked with per-row error, nothing signed.
Expected: steps 2–3 show on-chain evidence; step 4 shows a refusal, not a crash.

## Honest limits (to state in README)
Testnet XLM has no value; demo FX rate is static and labeled; employer key is a throwaway testnet key generated at runtime (env override), never a real wallet; payslip data itself stays off-chain (only its hash is in the memo), so receipt verification needs the payslip JSON the app exports.
