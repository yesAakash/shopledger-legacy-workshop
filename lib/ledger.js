var dates = require('./dates');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

function customerBalance(customer) {
  var opening = Number(customer.openingBalance || 0);
  var billed = Number(customer.totalBilled || 0);
  var settled = Number(customer.totalSettled || 0);
  return round2(opening + billed - settled);
}

function findCustomer(db, id) {
  if (!id || !db.customers) return null;
  for (var i = 0; i < db.customers.length; i++) {
    if (db.customers[i].id == id) return db.customers[i];
  }
  return null;
}

exports.findCustomer = findCustomer;

exports.listCustomers = function (db) {
  return (db.customers || []).map(function (c) {
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      type: c.type || 'Retail',
      gstin: c.gstin || '',
      creditLimit: c.creditLimit || 5000,
      openingBalance: c.openingBalance || 0,
      totalBilled: c.totalBilled || 0,
      totalSettled: c.totalSettled || 0,
      balance: customerBalance(c)
    };
  });
};

// Called when an order is placed with paymentMode === 'khata'
exports.chargeOrderToKhata = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer account not found for Khata billing' };

  var currentBalance = customerBalance(c);
  var projected = round2(currentBalance + Number(orderTotal));

  if (c.creditLimit && projected > c.creditLimit) {
    return {
      ok: false,
      error: 'Khata credit limit exceeded for ' + c.name + ' (Limit: ₹' + c.creditLimit + ', Projected: ₹' + projected.toFixed(2) + ')'
    };
  }

  c.totalBilled = round2(Number(c.totalBilled || 0) + Number(orderTotal));
  c.balance = customerBalance(c);
  return { ok: true, customer: c };
};

exports.reverseOrderDebit = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c) return;
  c.totalBilled = Math.max(0, round2((c.totalBilled || 0) - Number(orderTotal)));
  c.balance = customerBalance(c);
};

// Records a customer payment settling their outstanding Khata balance
exports.recordSettlement = function (db, customerId, amount, mode, note) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer not found' };

  // HTML number inputs send strings. Accept decimal numbers and add them as integer paise.
  if (typeof amount === 'string' && /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(amount.trim())) {
    amount = Number(amount);
  }
  var amountInPaise = typeof amount === 'number' ? Math.round(amount * 100) : NaN;
  if (!Number.isSafeInteger(amountInPaise) || amountInPaise <= 0 || amountInPaise / 100 !== amount) {
    return { ok: false, error: 'Enter a positive settlement amount with at most two decimal places' };
  }
  var settledInPaise = Math.round(Number(c.totalSettled || 0) * 100) + amountInPaise;
  if (!Number.isSafeInteger(settledInPaise)) {
    return { ok: false, error: 'The resulting settlement total is invalid' };
  }

  c.totalSettled = settledInPaise / 100;
  c.balance = customerBalance(c);

  var entry = {
    id: db.nextSettlementId++,
    customerId: c.id,
    customerName: c.name,
    date: dates.today(),
    amount: amount,
    mode: mode || 'upi',
    note: note || 'Khata settlement'
  };

  if (!db.settlements) db.settlements = [];
  db.settlements.unshift(entry);

  return {
    ok: true,
    settlement: entry,
    customer: c
  };
};
