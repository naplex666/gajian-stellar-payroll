// Gajian server: node:http stdlib only. Serves the one-page UI and JSON API.
// Employer key: throwaway TESTNET keypair, generated on first run and kept in
// data/state.json (gitignored), or supplied via EMPLOYER_SECRET env. It is
// never a real wallet and never leaves this process except to sign testnet txs.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { validateBatch, batchTotals, DEMO_RATE_IDR_PER_XLM } from './payroll.js';
import {
  fundWithFriendbot, accountExists, xlmBalance, preflightDestinations,
  submitPayrollBatch, verifyReceipt, EXPLORER_TX,
} from './stellar.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT, 'data');
const STATE_PATH = join(DATA_DIR, 'state.json');
const PORT = Number(process.env.PORT || 8787);

const DEMO_EMPLOYEES = [
  { name: 'Sari (kasir)', base: 2_800_000, bonus: 300_000, kasbon: 500_000 },
  { name: 'Budi (kurir)', base: 3_200_000, bonus: 0, kasbon: 1_000_000 },
  { name: 'Rina (produksi)', base: 3_500_000, bonus: 750_000, kasbon: 0 },
];

let state = null; // { employerSecret, demoRows: [{name,address,base,bonus,kasbon}] }

async function loadState() {
  if (state) return state;
  await mkdir(DATA_DIR, { recursive: true });
  if (existsSync(STATE_PATH)) {
    state = JSON.parse(await readFile(STATE_PATH, 'utf8'));
    return state;
  }
  // First run: create + friendbot-fund a throwaway employer and demo staff.
  const employer = process.env.EMPLOYER_SECRET
    ? Keypair.fromSecret(process.env.EMPLOYER_SECRET)
    : Keypair.random();
  if (!(await accountExists(employer.publicKey()))) await fundWithFriendbot(employer.publicKey());
  const demoRows = [];
  for (const emp of DEMO_EMPLOYEES) {
    const kp = Keypair.random(); // secret discarded: demo staff only receive
    await fundWithFriendbot(kp.publicKey());
    demoRows.push({ ...emp, address: kp.publicKey() });
  }
  state = { employerSecret: employer.secret(), demoRows };
  await writeFile(STATE_PATH, JSON.stringify(state, null, 2), { mode: 0o600 });
  return state;
}

async function rotateEmployerIfBroke(neededXlm) {
  const kp = Keypair.fromSecret(state.employerSecret);
  const bal = await xlmBalance(kp.publicKey());
  if (bal >= neededXlm + 1) return { keypair: kp, balance: bal, rotated: false };
  const fresh = Keypair.random();
  await fundWithFriendbot(fresh.publicKey());
  state.employerSecret = fresh.secret();
  await writeFile(STATE_PATH, JSON.stringify(state, null, 2), { mode: 0o600 });
  return { keypair: fresh, balance: await xlmBalance(fresh.publicKey()), rotated: true };
}

function currentPeriod() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function replayData() {
  const p = join(ROOT, 'evidence', 'replay.json');
  if (!existsSync(p)) return null;
  try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 256_000) throw new Error('Request body too large.');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      const html = await readFile(join(ROOT, 'public', 'index.html'), 'utf8');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      await loadState();
      const employer = Keypair.fromSecret(state.employerSecret);
      let balance = null;
      try { balance = await xlmBalance(employer.publicKey()); } catch { /* Horizon down: UI shows replay */ }
      return sendJson(res, 200, {
        network: 'Stellar testnet',
        rateIdrPerXlm: DEMO_RATE_IDR_PER_XLM,
        period: currentPeriod(),
        employer: employer.publicKey(),
        employerBalanceXlm: balance,
        demoRows: state.demoRows,
        replay: await replayData(),
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/account') {
      const address = url.searchParams.get('address') || '';
      const { StrKey } = await import('@stellar/stellar-sdk');
      if (!StrKey.isValidEd25519PublicKey(address)) {
        return sendJson(res, 200, { ok: true, valid: false, exists: false });
      }
      return sendJson(res, 200, { ok: true, valid: true, exists: await accountExists(address) });
    }
    if (req.method === 'POST' && url.pathname === '/api/pay') {
      await loadState();
      const { rows: input, period } = await readJsonBody(req);
      const { ok, errors, rows } = validateBatch(input);
      if (!ok) return sendJson(res, 422, { ok: false, stage: 'validation', errors });
      const missing = await preflightDestinations(rows);
      if (missing.length) {
        return sendJson(res, 422, {
          ok: false, stage: 'preflight',
          message: 'These destination accounts do not exist on Stellar testnet yet. A payment to a non-existent account fails the whole atomic batch, so nothing was signed. Fund/create the account first (friendbot on testnet) or use the demo rows.',
          missing,
        });
      }
      const totals = batchTotals(rows);
      const { keypair, rotated } = await rotateEmployerIfBroke(Number(totals.xlm));
      const result = await submitPayrollBatch(keypair, rows, period || currentPeriod());
      return sendJson(res, 200, {
        ok: true, ...result, totals, period: period || currentPeriod(),
        employer: keypair.publicKey(), rotatedEmployer: rotated,
        receipts: rows.map((r, i) => ({
          index: i, name: r.name,
          url: `/?receipt=${result.txHash}&i=${i}&p=${Buffer.from(result.payslipJson, 'utf8').toString('base64url')}`,
        })),
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/receipt') {
      const tx = url.searchParams.get('tx') || '';
      const i = Number(url.searchParams.get('i') || 0);
      const p = url.searchParams.get('p');
      const payslipJson = p ? Buffer.from(p, 'base64url').toString('utf8') : null;
      if (!/^[0-9a-f]{64}$/i.test(tx)) return sendJson(res, 400, { ok: false, message: 'tx must be a 64-character hex hash.' });
      const receipt = await verifyReceipt(tx, i, payslipJson);
      return sendJson(res, 200, { ok: true, receipt });
    }
    return sendJson(res, 404, { ok: false, message: 'Not found.' });
  } catch (e) {
    const detail = e?.response?.data?.extras?.result_codes
      ? JSON.stringify(e.response.data.extras.result_codes)
      : (e?.message || String(e));
    return sendJson(res, 502, {
      ok: false, stage: 'stellar',
      message: `Stellar testnet call failed: ${detail}. Nothing was paid. You can inspect the labeled REPLAY batch below, or retry.`,
      replay: await replayData(),
    });
  }
});

server.listen(PORT, () => {
  console.log(`Gajian running at http://localhost:${PORT} (Stellar TESTNET, demo rate 1 XLM = IDR ${DEMO_RATE_IDR_PER_XLM.toLocaleString('id-ID')})`);
  console.log('First load creates + friendbot-funds a throwaway employer and demo staff (a few seconds).');
});
