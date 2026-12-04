(function (s) {
  const TS = s.TS = s.TS || {};
  const loads = new Map();

  // SPEC §2.5: load classic scripts once, allowing retries after failure.
  TS.load = function (src) {
    if (!loads.has(src)) {
      loads.set(src, new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.onload = () => resolve();
        script.onerror = () => {
          loads.delete(src);
          reject(new Error('Script load failed: ' + src));
        };
        document.head.appendChild(script);
      }));
    }
    return loads.get(src);
  };

  // SPEC §6: round positive estimates upward using decimal digits.
  TS.sigRoundUp = function (n, digits = 2) {
    if (!n || !Number.isFinite(n)) return n;
    const [mantissa, exponent] = n.toExponential().split('e');
    const raw = mantissa.replace('.', '');
    const kept = raw.slice(0, digits).padEnd(digits, '0');
    const remainder = raw.slice(digits);
    const rounded = BigInt(kept) + (/[1-9]/.test(remainder) ? 1n : 0n);
    return Number(rounded + 'e' + (Number(exponent) - digits + 1));
  };
})(self);
