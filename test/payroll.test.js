import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import {
  validateBatch, netIdr, idrToXlmString, idrToStroops, payslipHashHex,
  canonicalPayslip, batchTotals, toCsv,
} from '../src/payroll.js';

const a = Keypair.random().publicKey();
const b = Keypair.random().publicKey();
const good = [
  { name: 'Sari', address: a, base: 2_800_000, bonus: 300_000, kasbon: 500_000 },
  { name: 'Budi', address: b, base: 3_200_000, bonus: 0, kasbon: 1_000_000 },
];

test('valid batch: net and XLM computed exactly', () => {
  const { ok, errors, rows } = validateBatch(good);
  assert.equal(ok, true, JSON.stringify(errors));
  assert.equal(rows[0].net, 2_600_000);
  assert.equal(rows[0].xlm, '520'); // 2,600,000 / 5,000
  assert.equal(rows[1].net, 2_200_000);
  assert.equal(rows[1].xlm, '440');
  assert.equal(netIdr(good[0]), 2_600_000);
});

test('IDR->XLM is exact integer math, no float drift', () => {
  assert.equal(idrToStroops(1), 2000n);
  assert.equal(idrToXlmString(1), '0.0002');
  assert.equal(idrToXlmString(12_345), '2.469');
  assert.equal(idrToXlmString(5_000), '1');
});

test('rejects kasbon >= base+bonus (net <= 0)', () => {
  const { ok, errors } = validateBatch([{ name: 'X', address: a, base: 1_000_000, bonus: 0, kasbon: 1_000_000 }]);
  assert.equal(ok, false);
  assert.match(errors[0].message, /Net pay is IDR 0/);
});

test('rejects invalid Stellar address', () => {
  const { ok, errors } = validateBatch([{ name: 'X', address: 'not-an-address', base: 1_000_000 }]);
  assert.equal(ok, false);
  assert.equal(errors[0].field, 'address');
});

test('rejects duplicate address in one batch', () => {
  const { ok, errors } = validateBatch([good[0], { ...good[1], address: a }]);
  assert.equal(ok, false);
  assert.match(errors.map((e) => e.message).join(' '), /Duplicate address/);
});

test('rejects empty batch, zero base, negative/fractional amounts', () => {
  assert.equal(validateBatch([]).ok, false);
  assert.equal(validateBatch([{ name: 'X', address: a, base: 0 }]).ok, false);
  assert.equal(validateBatch([{ name: 'X', address: a, base: 1000, bonus: -5 }]).ok, false);
  assert.equal(validateBatch([{ name: 'X', address: a, base: 1000.5 }]).ok, false);
  assert.equal(validateBatch([{ name: '  ', address: a, base: 1000 }]).ok, false);
});

test('rejects batch larger than 100 operations', () => {
  const many = Array.from({ length: 101 }, (_, i) => ({
    name: `E${i}`, address: Keypair.random().publicKey(), base: 100_000,
  }));
  const { ok, errors } = validateBatch(many);
  assert.equal(ok, false);
  assert.match(errors[0].message, /at most 100/);
});

test('payslip hash is deterministic and changes when a deduction changes', () => {
  const { rows } = validateBatch(good);
  const h1 = payslipHashHex(rows, '2026-12');
  assert.equal(h1, payslipHashHex(rows, '2026-12'));
  assert.match(h1, /^[0-9a-f]{64}$/);
  const tampered = validateBatch([{ ...good[0], kasbon: 0 }, good[1]]).rows;
  assert.notEqual(h1, payslipHashHex(tampered, '2026-12'));
  // Canonical JSON round-trips the exact amounts an employee verifies.
  const parsed = JSON.parse(canonicalPayslip(rows, '2026-12'));
  assert.equal(parsed.rows[0].kasbon, 500_000);
  assert.equal(parsed.rateIdrPerXlm, 5000);
});

test('totals and CSV summary', () => {
  const { rows } = validateBatch(good);
  const t = batchTotals(rows);
  assert.deepEqual(
    { employees: t.employees, base: t.base, bonus: t.bonus, kasbon: t.kasbon, net: t.net, xlm: t.xlm },
    { employees: 2, base: 6_000_000, bonus: 300_000, kasbon: 1_500_000, net: 4_800_000, xlm: '960' },
  );
  const csv = toCsv(rows, '2026-12');
  assert.match(csv, /Sari/);
  assert.match(csv, /TOTAL,,6000000,300000,1500000,4800000,960/);
});
