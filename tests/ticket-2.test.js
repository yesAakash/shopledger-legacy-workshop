const assert = require('node:assert/strict');
const { once } = require('node:events');
const { copyFileSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const app = require('../server');
const seed = require('../data/db.json');
const dates = require('../lib/dates');
const ledger = require('../lib/ledger');
const orders = require('../lib/orders');
const store = require('../lib/store');

function ids(list) {
  return list.map(order => order.id);
}

test('original orders appear newest first across months and years', function () {
  const db = structuredClone(seed);

  assert.deepEqual(ids(orders.list(db)), [1008, 1007, 1006, 1005, 1004, 1003, 1002, 1001]);
  assert.deepEqual(db.orders, seed.orders);
});

test('date filters include both endpoints and support either bound on its own', function () {
  assert.deepEqual(ids(orders.list(seed, { from: '2022-01-01', to: '2022-01-31' })), [1004, 1003, 1002]);
  assert.deepEqual(ids(orders.list(seed, { from: '05/01/2022', to: '14/01/2022' })), [1003, 1002]);
  assert.deepEqual(ids(orders.list(seed, { from: '2022-03-01' })), [1008, 1007]);
  assert.deepEqual(ids(orders.list(seed, { to: '2022-01-05' })), [1002, 1001]);
});

test('mixed date formats sort by day and then newest order ID', function () {
  const db = { orders: [
    { id: 31, date: '4/3/2022' },
    { id: 32, date: '28/02/2022' },
    { id: 33, date: '2022-03-04' },
    { id: 34, date: 'unavailable' }
  ] };

  assert.deepEqual(ids(orders.list(db)), [33, 31, 32, 34]);
  assert.deepEqual(ids(orders.list(db, { to: '2022-03-04' })), [33, 31, 32]);
  assert.deepEqual(ids(orders.list(db, { from: '2022-02-31' })), []);
});

test('the date helper normalizes valid leap dates and rejects invalid dates', function () {
  assert.equal(dates.normalizeDateKey(' 29/02/2024 '), '2024-02-29');
  assert.equal(dates.normalizeDateKey('2024-02-29'), '2024-02-29');
  assert.equal(dates.normalizeDateKey('29/02/2023'), '');
  assert.equal(dates.normalizeDateKey('2022-13-01'), '');
  assert.equal(dates.getFiscalYear('2022-02-31'), 'FY21-22');
});

test('the browser string "500" produces the same ledger result as the number 500', function () {
  const db = structuredClone(seed);
  const result = ledger.recordSettlement(db, 1, '500', 'cash', 'Workshop demo');

  assert.equal(result.ok, true);
  assert.equal(result.customer.totalSettled, 1700);
  assert.equal(result.customer.balance, 732.01);
  assert.equal(result.settlement.amount, 500);
  assert.equal(ledger.listCustomers(db).find(customer => customer.id === 1).balance, 732.01);
});

test('decimal payments work with old totals stored as numeric strings', function () {
  const db = structuredClone(seed);
  const customer = ledger.findCustomer(db, 1);
  customer.openingBalance = '450.00';
  customer.totalBilled = '1982.01';
  customer.totalSettled = '1200.00';

  assert.equal(ledger.recordSettlement(db, 1, '0.10').ok, true);
  assert.equal(ledger.recordSettlement(db, 1, 0.2).ok, true);

  assert.equal(customer.totalSettled, 1200.3);
  assert.equal(customer.balance, 1231.71);
  assert.equal(ledger.listCustomers(db).find(entry => entry.id === 1).balance, 1231.71);
  assert.equal(db.settlements[0].amount, 0.2);
});

test('invalid amounts fail before changing the account or advancing the settlement ID', function () {
  const invalid = ['', 'invalid', 'Infinity', Infinity, NaN, true, ['500'], '0xFF', '0.001', -1, Number.MAX_SAFE_INTEGER];
  for (const amount of invalid) {
    const db = structuredClone(seed);

    assert.equal(ledger.recordSettlement(db, 1, amount).ok, false, String(amount));
    assert.deepEqual(db, seed);
  }
});

test('the real routes return January results and persist one valid settlement in an isolated fixture', async function (t) {
  const directory = mkdtempSync(join(tmpdir(), 'shopledger-ticket-2-'));
  const filepath = join(directory, 'db.json');
  copyFileSync(join(__dirname, '..', 'data', 'db.json'), filepath);
  const readFixture = () => JSON.parse(readFileSync(filepath, 'utf8'));
  t.mock.method(store, 'read', readFixture);
  const writeFixture = t.mock.method(store, 'write', db => writeFileSync(filepath, JSON.stringify(db)));

  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    unlinkSync(filepath);
    rmdirSync(directory);
  });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const ordersResponse = await fetch(`${base}/orders?from=2022-01-01&to=2022-01-31`);
  assert.equal(ordersResponse.status, 200);
  assert.deepEqual(ids(await ordersResponse.json()), [1004, 1003, 1002]);

  const settle = amount => fetch(`${base}/customers/1/settle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount, mode: 'cash', note: 'Workshop demo' })
  });
  const invalidResponse = await settle('invalid');
  assert.equal(invalidResponse.status, 400);
  assert.equal(writeFixture.mock.callCount(), 0);
  assert.deepEqual(readFixture(), seed);

  const validResponse = await settle('500');
  assert.equal(validResponse.status, 201);
  const result = await validResponse.json();
  assert.equal(result.settlement.amount, 500);
  assert.equal(result.customer.balance, 732.01);
  assert.equal(writeFixture.mock.callCount(), 1);

  const saved = readFixture();
  assert.equal(saved.settlements.length, seed.settlements.length + 1);
  assert.equal(saved.customers.find(customer => customer.id === 1).totalSettled, 1700);
  assert.equal(saved.auditLog[0].action, 'KHATA_SETTLEMENT');
  assert.equal(saved.auditLog[0].details, 'Meera Joshi settled ₹500 via CASH');

  const listResponse = await fetch(`${base}/customers`);
  const list = await listResponse.json();
  assert.equal(list.customers.find(customer => customer.id === 1).balance, 732.01);
});
