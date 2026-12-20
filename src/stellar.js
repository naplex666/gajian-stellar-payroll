// Stellar testnet layer: friendbot funding, preflight, atomic batch submit,
// receipt verification via Horizon. TESTNET ONLY — no mainnet code path exists.
import {
  Keypair, Horizon, TransactionBuilder, Networks, Operation, Asset, Memo, BASE_FEE,
} from '@stellar/stellar-sdk';
import { payslipHashHex, canonicalPayslip } from './payroll.js';

export const HORIZON_URL = process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org';
export const FRIENDBOT_URL = process.env.FRIENDBOT_URL || 'https://friendbot.stellar.org';
export const EXPLORER_TX = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

const server = new Horizon.Server(HORIZON_URL);

export async function fundWithFriendbot(publicKey) {
  const res = await fetch(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Friendbot funding failed (HTTP ${res.status}) for ${publicKey}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

export async function accountExists(publicKey) {
  try {
    await server.loadAccount(publicKey);
    return true;
  } catch (e) {
    if (e?.response?.status === 404) return false;
    throw e;
  }
}

export async function xlmBalance(publicKey) {
  const acct = await server.loadAccount(publicKey);
  const native = acct.balances.find((b) => b.asset_type === 'native');
  return native ? Number(native.balance) : 0;
}

// Preflight: a payment operation to an account that does not exist on-chain
// fails the WHOLE atomic transaction. Check every destination first and
// report exactly which rows block the batch, before anything is signed.
export async function preflightDestinations(rows) {
  const missing = [];
  for (const [i, row] of rows.entries()) {
    if (!(await accountExists(row.address))) missing.push({ row: i, name: row.name, address: row.address });
  }
  return missing;
}

// Build + sign + submit ONE transaction: one payment op per employee,
// memo = SHA-256 hash of the canonical payslip batch. All paid or none.
export async function submitPayrollBatch(employerKeypair, rows, period) {
  const source = await server.loadAccount(employerKeypair.publicKey());
  const hashHex = payslipHashHex(rows, period);
  const builder = new TransactionBuilder(source, {
    fee: String(Number(BASE_FEE) * rows.length),
    networkPassphrase: Networks.TESTNET,
  }).addMemo(Memo.hash(Buffer.from(hashHex, 'hex')));
  for (const row of rows) {
    builder.addOperation(Operation.payment({
      destination: row.address,
      asset: Asset.native(),
      amount: row.xlm,
    }));
  }
  const tx = builder.setTimeout(180).build();
  tx.sign(employerKeypair);
  const result = await server.submitTransaction(tx);
  return {
    txHash: result.hash,
    ledger: result.ledger,
    payslipHash: hashHex,
    payslipJson: canonicalPayslip(rows, period),
    explorer: EXPLORER_TX(result.hash),
  };
}

// Employee receipt verification: fetch the tx + its operations from Horizon
// and compare (a) memo hash vs recomputed payslip hash, (b) the payment op
// at this employee's index vs the payslip amount/destination.
export async function verifyReceipt(txHash, employeeIndex, payslipJson) {
  const tx = await server.transactions().transaction(txHash).call();
  const ops = await server.operations().forTransaction(txHash).limit(100).call();
  const payments = ops.records.filter((o) => o.type === 'payment');
  const op = payments[employeeIndex] || null;

  let payslip = null;
  let recomputedHash = null;
  if (payslipJson) {
    payslip = JSON.parse(payslipJson);
    const { createHash } = await import('node:crypto');
    recomputedHash = createHash('sha256').update(payslipJson, 'utf8').digest('hex');
  }
  const memoHashHex = tx.memo_type === 'hash'
    ? Buffer.from(tx.memo, 'base64').toString('hex')
    : null;
  const row = payslip?.rows?.[employeeIndex] || null;

  return {
    txHash,
    successful: tx.successful,
    ledger: tx.ledger_attr, // SDK renames Horizon's `ledger` field (ledger() is a call function)
    createdAt: tx.created_at,
    sourceAccount: tx.source_account,
    operationCount: tx.operation_count,
    memoHash: memoHashHex,
    recomputedPayslipHash: recomputedHash,
    hashMatch: memoHashHex !== null && recomputedHash !== null && memoHashHex === recomputedHash,
    employee: row,
    payment: op ? { to: op.to, amountXlm: op.amount, asset: op.asset_type } : null,
    amountMatch: !!(op && row && op.to === row.address && Number(op.amount) === Number(row.xlm)),
    explorer: EXPLORER_TX(txHash),
  };
}

export { Keypair };
