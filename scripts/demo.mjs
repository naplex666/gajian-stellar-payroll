// CLI end-to-end demo: creates throwaway testnet accounts, funds them via
// friendbot, pays a 3-person payroll batch in ONE atomic transaction, then
// verifies employee #1's receipt against Horizon. Prints the evidence and
// writes evidence/replay.json (public data only) for the UI replay fallback.
// Usage: npm run demo
import { writeFile, mkdir } from 'node:fs/promises';
import { Keypair } from '@stellar/stellar-sdk';
import { validateBatch, batchTotals } from '../src/payroll.js';
import { fundWithFriendbot, submitPayrollBatch, verifyReceipt } from '../src/stellar.js';

const period = new Date().toISOString().slice(0, 7);
const staff = [
  { name: 'Sari (kasir)', base: 2_800_000, bonus: 300_000, kasbon: 500_000 },
  { name: 'Budi (kurir)', base: 3_200_000, bonus: 0, kasbon: 1_000_000 },
  { name: 'Rina (produksi)', base: 3_500_000, bonus: 750_000, kasbon: 0 },
];

console.log('Creating throwaway employer + staff accounts, funding via friendbot (testnet)...');
const employer = Keypair.random();
await fundWithFriendbot(employer.publicKey());
const input = [];
for (const s of staff) {
  const kp = Keypair.random(); // secret discarded: staff only receive
  await fundWithFriendbot(kp.publicKey());
  input.push({ ...s, address: kp.publicKey() });
}

const { ok, errors, rows } = validateBatch(input);
if (!ok) throw new Error('Demo batch failed validation: ' + JSON.stringify(errors));
const totals = batchTotals(rows);
console.log(`Paying ${totals.employees} employees, net IDR ${totals.net.toLocaleString('id-ID')} = ${totals.xlm} XLM (demo rate), period ${period}...`);

const result = await submitPayrollBatch(employer, rows, period);
console.log(`TX HASH: ${result.txHash}`);
console.log(`Ledger: ${result.ledger}`);
console.log(`Explorer: ${result.explorer}`);
console.log(`Payslip SHA-256 (memo): ${result.payslipHash}`);

const receipt = await verifyReceipt(result.txHash, 0, result.payslipJson);
console.log(`Receipt check employee #1 (${rows[0].name}): successful=${receipt.successful} amountMatch=${receipt.amountMatch} hashMatch=${receipt.hashMatch}`);
if (!receipt.successful || !receipt.amountMatch || !receipt.hashMatch) {
  throw new Error('Receipt verification FAILED');
}

await mkdir(new URL('../evidence', import.meta.url), { recursive: true });
const replay = {
  recordedAt: new Date().toISOString(),
  network: 'Stellar testnet',
  period,
  txHash: result.txHash,
  ledger: result.ledger,
  explorer: result.explorer,
  payslipHash: result.payslipHash,
  payslipB64: Buffer.from(result.payslipJson, 'utf8').toString('base64url'),
  employer: employer.publicKey(),
  totals,
  rows: rows.map(({ name, address, base, bonus, kasbon, net, xlm }) =>
    ({ name, address, base, bonus, kasbon, net, xlm })),
};
await writeFile(new URL('../evidence/replay.json', import.meta.url), JSON.stringify(replay, null, 2));
console.log('Wrote evidence/replay.json (public data only, no secrets).');
