// Date utilities for ShopLedger (Indian DD/MM/YYYY format)

function pad2(n) {
  return ('0' + n).slice(-2);
}

exports.today = function () {
  var d = new Date();
  return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
};

// A year-first key keeps stored dates and date-picker values in calendar order.
exports.normalizeDateKey = function (str) {
  if (!str) return '';
  var s = String(str).trim();
  var iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  var local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (!iso && !local) return '';

  var year = iso ? iso[1] : local[3];
  var month = iso ? iso[2] : local[2];
  var day = iso ? iso[3] : local[1];
  var key = year + '-' + pad2(month) + '-' + pad2(day);
  var date = new Date(key + 'T00:00:00Z');
  if (isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== key) return '';
  return key;
};

exports.getFiscalYear = function (dateStr) {
  var key = exports.normalizeDateKey(dateStr);
  if (!key) return 'FY21-22';
  var year = Number(key.slice(0, 4));
  var month = Number(key.slice(5, 7));
  if (month >= 4) {
    return 'FY' + String(year).slice(-2) + '-' + String(year + 1).slice(-2);
  }
  return 'FY' + String(year - 1).slice(-2) + '-' + String(year).slice(-2);
};
