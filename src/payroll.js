// Pure payroll logic: validation, IDR -> XLM conversion, payslip hashing, CSV.
// No network, no secrets. Unit-tested in test/payroll.test.js.
import { createHash } from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';

// Static, clearly-labeled DEMO rate. Not a live FX oracle (see SPEC.md).
export const DEMO_RATE_IDR_PER_XLM = 5000;
export const MAX_EMPLOYEES = 100; // Stellar allows max 100 operations per tx.
const STROOPS_PER_XLM = 10_000_000n;

export function netIdr(row) {
  return row.base + row.bonus - row.kasbon;
}

// Exact integer math: stroops = idr * 10^7 / rate. With rate 5000 this is
// idr * 2000, always an integer, so no rounding ever hides money.
export function idrToStroops(idr, rate = DEMO_RATE_IDR_PER_XLM) {
  const num = BigInt(idr) * STROOPS_PER_XLM;
  const den = BigInt(rate);
  if (num % den !== 0n) throw new Error(`IDR ${idr} does not convert exactly at rate ${rate}`);
  return num / den;
}

export function stroopsToXlmString(stroops) {
  const whole = stroops / STROOPS_PER_XLM;
  const frac = (stroops % STROOPS_PER_XLM).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function idrToXlmString(idr, rate = DEMO_RATE_IDR_PER_XLM) {
  return stroopsToXlmString(idrToStroops(idr, rate));
}

function isNonNegInt(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

// Returns { ok, errors: [{row, field, message}], rows: normalizedRows }.
// Normalized rows carry computed net + xlm. Nothing is signed if !ok.
export function validateBatch(input) {
  const errors = [];
  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, errors: [{ row: -1, field: 'batch', message: 'Payroll batch is empty.' }], rows: [] };
  }
  if (input.length > MAX_EMPLOYEES) {
    errors.push({ row: -1, field: 'batch', message: `Batch has ${input.length} employees; Stellar allows at most ${MAX_EMPLOYEES} operations per transaction.` });
  }
  const seen = new Map();
  const rows = input.map((raw, i) => {
    const row = {
      name: typeof raw?.name === 'string' ? raw.name.trim() : '',
      address: typeof raw?.address === 'string' ? raw.address.trim() : '',
      base: raw?.base,
      bonus: raw?.bonus ?? 0,
      kasbon: raw?.kasbon ?? 0,
    };
    if (!row.name) errors.push({ row: i, field: 'name', message: 'Name is required.' });
    if (row.name.length > 60) errors.push({ row: i, field: 'name', message: 'Name is longer than 60 characters.' });
    if (!StrKey.isValidEd25519PublicKey(row.address)) {
      errors.push({ row: i, field: 'address', message: 'Not a valid Stellar address (expected a 56-character G... key).' });
    } else if (seen.has(row.address)) {
      errors.push({ row: i, field: 'address', message: `Duplicate address, already used by row ${seen.get(row.address) + 1}. One payment per employee per batch.` });
    } else {
      seen.set(row.address, i);
    }
    if (!isNonNegInt(row.base) || row.base === 0) errors.push({ row: i, field: 'base', message: 'Base salary must be a positive whole IDR amount.' });
    if (!isNonNegInt(row.bonus)) errors.push({ row: i, field: 'bonus', message: 'Bonus must be a whole IDR amount >= 0.' });
    if (!isNonNegInt(row.kasbon)) errors.push({ row: i, field: 'kasbon', message: 'Kasbon (advance) must be a whole IDR amount >= 0.' });
    const amountsOk = isNonNegInt(row.base) && isNonNegInt(row.bonus) && isNonNegInt(row.kasbon);
    const net = amountsOk ? netIdr(row) : NaN;
    if (amountsOk && net <= 0) {
      errors.push({ row: i, field: 'kasbon', message: `Net pay is IDR ${net.toLocaleString('id-ID')}: kasbon must be smaller than base + bonus. Nothing would be paid.` });
    }
    return { ...row, net, xlm: amountsOk && net > 0 ? idrToXlmString(net) : null };
  });
  return { ok: errors.length === 0, errors, rows };
}

// Canonical payslip batch: the exact bytes whose SHA-256 goes into the tx memo.
// Deterministic field order; employees verify against this JSON.
export function canonicalPayslip(rows, period) {
  return JSON.stringify({
    v: 1,
    app: 'gajian',
    period,
    rateIdrPerXlm: DEMO_RATE_IDR_PER_XLM,
    rows: rows.map((r) => ({
      name: r.name, address: r.address, base: r.base, bonus: r.bonus,
      kasbon: r.kasbon, net: r.net, xlm: r.xlm,
    })),
  });
}

export function payslipHashHex(rows, period) {
  return createHash('sha256').update(canonicalPayslip(rows, period), 'utf8').digest('hex');
}

export function batchTotals(rows) {
  const sum = (k) => rows.reduce((a, r) => a + (Number.isSafeInteger(r[k]) ? r[k] : 0), 0);
  const net = sum('net');
  return {
    employees: rows.length,
    base: sum('base'), bonus: sum('bonus'), kasbon: sum('kasbon'), net,
    xlm: net > 0 ? idrToXlmString(net) : '0',
  };
}

export function toCsv(rows, period) {
  const esc = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
  const lines = [
    `Gajian payroll summary,${esc(period)}`,
    'name,stellar_address,base_idr,bonus_idr,kasbon_idr,net_idr,net_xlm_demo_rate',
    ...rows.map((r) => [r.name, r.address, r.base, r.bonus, r.kasbon, r.net, r.xlm].map(esc).join(',')),
  ];
  const t = batchTotals(rows);
  lines.push(['TOTAL', '', t.base, t.bonus, t.kasbon, t.net, t.xlm].map(esc).join(','));
  return lines.join('\n') + '\n';
}
