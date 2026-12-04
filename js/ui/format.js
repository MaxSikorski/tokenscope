(function (s) {
  const TS = s.TS;
  const integer = new Intl.NumberFormat('en-US');

  function int(value) {
    return integer.format(Math.round(value));
  }

  // SPEC §4.2: prices to sensible precision ($0.0042, not $0.004213999).
  function usd(value) {
    if (value == null) return '—';
    if (value === 0) return '$0';
    if (value >= 100) return '$' + int(value);
    if (value >= 1) return '$' + value.toFixed(2);
    if (value < 1e-8) return '<$0.00000001';
    return '$' + plain(Number(value.toPrecision(2)));
  }

  // $0.5 reads as $0.50; $0.075 keeps its third digit.
  function atLeastCents(text) {
    const decimals = text.includes('.') ? text.split('.')[1].length : 0;
    if (decimals >= 2) return text;
    return Number(text).toFixed(2);
  }

  // Avoid exponent notation such as 4.2e-7.
  function plain(value) {
    return value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
  }

  // SPEC §4.2: per-token prices read as dollars per million tokens.
  function perMillion(value) {
    if (value == null) return '—';
    const perM = value * 1e6;
    if (perM === 0) return '$0';
    if (perM >= 1) return '$' + perM.toFixed(2);
    return '$' + atLeastCents(plain(Number(perM.toPrecision(2))));
  }

  function bytes(value) {
    if (value < 1024) return value + ' B';
    if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB';
    return (value / 1024 / 1024).toFixed(1) + ' MB';
  }

  // SPEC §4.2: thresholds read as "100k", "1M".
  function compact(value) {
    if (value >= 1e6 && value % 1e6 === 0) return value / 1e6 + 'M';
    if (value >= 1000 && value % 1000 === 0) return value / 1000 + 'k';
    return int(value);
  }

  function percent(fraction) {
    const value = fraction * 100;
    if (value === 0) return '0%';
    if (value < 0.1) return '<0.1%';
    if (value < 10) return value.toFixed(1) + '%';
    return int(value) + '%';
  }

  function hhmm(value) {
    const text = String(Math.round(value)).padStart(4, '0');
    return text.slice(0, 2) + ':' + text.slice(2);
  }

  function escape(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  TS.fmt = { int, usd, perMillion, bytes, compact, percent, hhmm, escape };
})(self);
