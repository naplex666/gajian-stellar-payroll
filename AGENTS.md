# AGENTS.md — run instructions for judges and AI agents

Project: Gajian, atomic batch payroll on Stellar **testnet** (no real money).

## Run it (one command after install)

```bash
npm ci && npm start
```

- Requires Node.js >= 22.12. Server listens on http://localhost:8787 (`PORT` env overrides).
- First `GET /api/state` creates + friendbot-funds a throwaway employer and 3 demo employees; allow a few seconds and internet access to `friendbot.stellar.org` + `horizon-testnet.stellar.org`.
- Then click **Pay batch** in the UI, or `POST /api/pay` with `{"period":"2026-12","rows":[...]}` using the `demoRows` from `GET /api/state`.
- Verify a receipt: `GET /api/receipt?tx=<hash>&i=<employeeIndex>&p=<base64url payslipJson>` — expect `amountMatch:true, hashMatch:true`.

## No-browser path

```bash
npm run demo   # real testnet batch + receipt verification, writes evidence/replay.json
npm test       # 9 unit tests, no network needed
```

## If Stellar testnet is unreachable

Do not treat the app as broken: the UI's labeled **REPLAY** section and `evidence/replay.json` contain a previously submitted real batch (tx hash + explorer link + payslip) that can be verified on Stellar Expert/Horizon later. Replay is evidence, not a live payment — the app never disguises it as one.

## Safety

- Testnet only; there is no mainnet code path.
- `EMPLOYER_SECRET` env, if set, must be a throwaway testnet key — never a real wallet.
- Runtime secrets live in gitignored `data/state.json`; never commit that file.
