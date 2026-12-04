(function (s) {
  const TS = s.TS;

  // SPEC §6: choose the largest applicable category ratio for mixed content.
  function pickRatio(entry, classification) {
    const categories = classification.mixed ? classification.candidates : [classification.category];
    let category = categories[0];
    let ratio = -Infinity;
    for (const candidate of categories) {
      const value = entry?.ratio?.[candidate] ?? entry?.overall ?? 1;
      if (value > ratio) {
        ratio = value;
        category = candidate;
      }
    }
    return { category, ratio };
  }

  // SPEC §6: multiply decimal inputs exactly before significant-figure rounding.
  function marginProduct(raw, ratio) {
    function decimal(value) {
      const [coefficient, exponent = '0'] = String(value).toLowerCase().split('e');
      const parts = coefficient.split('.');
      return [BigInt(parts.join('')), Number(exponent) - (parts[1]?.length || 0)];
    }
    const [a, ae] = decimal(raw);
    const [b, be] = decimal(ratio);
    return Number((a * b * 11n) + 'e' + (ae + be - 1));
  }

  // SPEC §6: use calibration only with the route’s reference tokenizer.
  TS.estimate = function ({ rawRefCount, route, classification }) {
    const calibration = TS.calibration || {};
    const entries = route.source === 'model' ? calibration.models : calibration.generations;
    const selected = entries?.[route.calibrationKey];
    const generation = calibration.generations?.[route.generation];
    const entry = selected?.reference === route.reference ? selected :
      generation?.reference === route.reference ? generation : null;
    const { category, ratio } = pickRatio(entry, classification);
    return { count: TS.sigRoundUp(marginProduct(rawRefCount, ratio)), raw: rawRefCount,
      ratio, category, margin: 1.10 };
  };
})(self);
