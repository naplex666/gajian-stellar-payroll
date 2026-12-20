# Gajian — Atomic Batch Payroll on Stellar

Pay a whole Indonesian small-business (UMKM) payroll — base salary + bonus − kasbon (salary advance), in IDR — as **one atomic Stellar transaction**: one payment operation per employee, everyone paid or no one, with a payslip-hash memo every employee can verify. No wallet, no setup friction for judges: demo staff are real friendbot-funded testnet accounts.

![Gajian payroll table](docs/home.png)

Built for **Stellar Hacks: Full Orbit** (DoraHacks). Runs on **Stellar testnet** — no real money anywhere in this repo.

## How to run

Requires Node.js >= 22.12.

```bash
npm ci && npm start
```

Then open http://localhost:8787 and click **Pay batch**. First load creates and friendbot-funds a throwaway employer account and three demo employees (a few seconds). The payment is a real Stellar testnet transaction; you get the tx hash, an explorer link, and per-employee receipt links.

CLI alternative (same flow, no browser):

```bash
npm run demo   # creates accounts, pays a 3-person batch, verifies a receipt, writes evidence/replay.json
npm test       # 9 unit tests incl. negative cases
```

## What it does

1. **Payroll table (IDR).** Name, Stellar address, base, bonus, kasbon. Net = base + bonus − kasbon, converted to XLM at a static, clearly labeled **demo rate (1 XLM = IDR 5,000)** with exact integer stroop math — no float drift, no hidden rounding.
2. **One atomic transaction.** One payment operation per employee (up to Stellar's 100-op limit) plus a memo containing the SHA-256 hash of the canonical payslip batch. If any operation would fail, the whole batch fails — nobody is half-paid.
3. **Employee receipts.** Each receipt link carries the payslip JSON; the receipt page fetches the transaction and its operations from Horizon and shows **amount MATCH / payslip-hash MATCH** (or MISMATCH). Salary details stay off-chain; only their hash is in the memo.
4. **Refusals before signing.** Invalid address, duplicate address, net pay ≤ 0 (kasbon eats the salary), empty/oversized batch — all rejected per-row before anything is signed. A preflight Horizon check also blocks destinations that don't exist on-chain yet, because a payment to a non-existent account would fail the entire atomic batch.
5. **CSV deduction summary** export for the bookkeeper.
6. **Labeled REPLAY fallback.** The page shows a previously submitted, real testnet batch (`evidence/replay.json`) so the proof survives even if Horizon/friendbot is down during judging. It is labeled replay, never presented as a live payment.

![Paid atomically, with receipt links](docs/paid.png)
![Employee receipt verified against Horizon](docs/receipt.png)

## Evidence (measured, not claimed)

| Feature | Proof | Result |
|---|---|---|
| F1 atomic batch | `npm run demo` → tx [`6f487fa6…f4fdb`](https://stellar.expert/explorer/testnet/tx/6f487fa62cf772a6695bb5486f23fcb63a3afa7dbbd23f0f5797850742fc4fdb), ledger 6346893 | 3 payment ops (520 / 440 / 850 XLM), memo hash = payslip SHA-256 `18c2c41c…f756`, independently re-checked via Horizon REST |
| F1 via UI/API | `POST /api/pay` with demo rows → tx `7ab93f9f…cf3c0`, ledger 6346922 | 3 employees, net IDR 9,050,000 = 1,810 XLM, one tx |
| F2 receipt | `GET /api/receipt?tx=…&i=1&p=…` | `successful=true, amountMatch=true, hashMatch=true` (440 XLM to Budi) |
| F3 negative: kasbon > salary | `POST /api/pay` kasbon IDR 99,000,000 | HTTP 422 validation, nothing signed |
| F3 negative: unfunded destination | `POST /api/pay` to a fresh unfunded address | HTTP 422 preflight, missing row named, nothing signed |
| Unit tests | `npm test` | 9/9 pass (validation, exact conversion, hash tamper-evidence, CSV) |

## Architecture

```
public/index.html   one-page UI (vanilla JS, no build step)
src/payroll.js      pure logic: validation, IDR->XLM exact math, payslip hash, CSV
src/stellar.js      testnet layer: friendbot, preflight, atomic submit, Horizon receipt check
src/server.js       node:http stdlib server + JSON API (no framework)
scripts/demo.mjs    CLI end-to-end demo that records evidence/replay.json
test/               node:test suite
```

One dependency: the official `@stellar/stellar-sdk` (pinned). No database; runtime state (throwaway testnet employer key + demo staff) lives in gitignored `data/state.json`. See `SPEC.md` for the locked scope and `AGENTS.md` for run instructions for AI agents/judges.

## Honest limitations

- **Testnet only.** Testnet XLM has no value; there is no mainnet code path, no IDR on/off-ramp, and the FX rate is a static labeled demo rate, not an oracle.
- **Employer key is a throwaway testnet key** generated at runtime (or `EMPLOYER_SECRET` env). Never put a real wallet key in it. If its balance runs low, the app generates and funds a fresh one.
- **Payslip data is off-chain.** Receipt verification needs the payslip JSON carried in the receipt link; the chain only proves its hash and the payment amounts/destinations.
- **Employees need existing Stellar accounts.** The app preflights and refuses unfunded destinations instead of creating accounts for staff (account creation for employees is out of scope).
- No auth, no tax (PPh21/BPJS) calculation, no scheduling — see SPEC.md out-of-scope list.

Next step if this were production: mainnet with a licensed IDR ramp, employee account creation via sponsored reserves, and payslip delivery over WhatsApp.

## AI disclosure

This project was built with AI assistance (Muse) during the hackathon period, under human direction; all on-chain evidence above is from real Stellar testnet transactions submitted by the app itself.

## License

MIT — see `LICENSE`.
