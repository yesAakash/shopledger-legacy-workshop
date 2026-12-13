const assert = require('node:assert/strict');
const test = require('node:test');
const seed = require('../data/db.json');
const dates = require('../lib/dates');
const ledger = require('../lib/ledger');
const orders = require('../lib/orders');

test('order search and status filtering preserve the stored records', function () {
  const db = structuredClone(seed);

  const filtered = orders.list(db, { status: 'pending', search: '  suresh  ' });

  assert.deepEqual(filtered.map(order => order.id), [1007]);
  assert.equal(filtered[0].date, '04/03/2022');
  assert.deepEqual(db.orders, seed.orders);

  const couponOrders = orders.list(db, { search: 'save10' });
  assert.deepEqual(couponOrders.map(order => order.id).sort(), [1002, 1004]);
});

test('fiscal years start in April for both workshop date formats', function () {
  assert.equal(dates.getFiscalYear('31/03/2022'), 'FY21-22');
  assert.equal(dates.getFiscalYear('2022-04-01'), 'FY22-23');
});

test('a numeric ₹500 settlement updates Meera and records one payment', function () {
  const db = structuredClone(seed);
  const before = ledger.listCustomers(db).find(customer => customer.id === 1);
  const result = ledger.recordSettlement(db, 1, 500, 'cash', 'Part payment');

  assert.equal(before.balance, 1232.01);
  assert.equal(result.ok, true);
  assert.equal(result.customer.totalSettled, 1700);
  assert.equal(result.customer.balance, 732.01);
  assert.equal(result.settlement.amount, 500);
  assert.equal(result.settlement.mode, 'cash');
  assert.equal(result.settlement.note, 'Part payment');
  assert.equal(db.settlements.length, seed.settlements.length + 1);
  assert.equal(db.settlements[0].id, seed.nextSettlementId);
  assert.deepEqual(db.settlements.slice(1), seed.settlements);
});

test('zero and negative settlements leave the customer and ledger unchanged', function () {
  const db = structuredClone(seed);

  assert.equal(ledger.recordSettlement(db, 1, 0).ok, false);
  assert.equal(ledger.recordSettlement(db, 1, -500).ok, false);
  assert.deepEqual(db, seed);
});
