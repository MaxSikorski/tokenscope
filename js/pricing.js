(function (s) {
  const TS = s.TS;
  const fields = ['in', 'out', 'cacheRead', 'cacheWrite'];

  // SPEC §4.2: null override fields inherit their base values, including zero.
  function resolvePrices(base, ...overrides) {
    const prices = Object.fromEntries(fields.map(field => [field, base[field] ?? null]));
    for (const override of overrides) {
      for (const field of fields) {
        if (override?.[field] != null) prices[field] = override[field];
      }
    }
    return prices;
  }

  // SPEC §4.2: compare time windows in UTC minutes, including midnight wraps.
  function minutes(hhmm) {
    return Math.floor(hhmm / 100) * 60 + hhmm % 100;
  }
  function minutesUntilStart(window, now) {
    return (minutes(window.utcStart) - now + 1440) % 1440;
  }
  function pickWindow(windows, now) {
    return windows.find(item => {
      const start = minutes(item.utcStart);
      const end = minutes(item.utcEnd);
      return start < end ? now >= start && now < end : now >= start || now < end;
    }) || null;
  }

  // SPEC §4.2: use the median measured overhead for the resolved generation.
  function resolveOverhead(model, explicit) {
    if (explicit != null) return explicit;
    const calibration = TS.calibration || {};
    const measured = calibration.models?.[model.id];
    if (measured?.overhead != null) return measured.overhead;
    const target = model.id && TS.data?.model(model.id)?.routingModel;
    const targetMeasured = calibration.models?.[target?.id];
    if (targetMeasured?.overhead != null) return targetMeasured.overhead;
    const generation = measured?.generation || targetMeasured?.generation ||
      (model.id && TS.route?.(model.id).generation);
    const ids = calibration.generations?.[generation]?.models || [];
    const values = ids.map(id => calibration.models?.[id]?.overhead)
      .filter(value => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b);
    if (!values.length) return 50;
    const middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  }

  // SPEC §4.2: select the highest eligible tier independent of catalog order.
  function pickTier(overrides, prompt) {
    const tiers = overrides.filter(item => typeof item.minPrompt === 'number')
      .sort((a, b) => a.minPrompt - b.minPrompt);
    return { tier: tiers.filter(item => item.minPrompt <= prompt).at(-1) || null,
      next: tiers.find(item => item.minPrompt > prompt) || null };
  }

  // SPEC §4.2: apply variant, window, tier, caching and run count in order.
  TS.price = function ({ model, variant, inputTokens, outputTokens = 0, cachedShare = 0,
    runs = 1, overhead, now = new Date() }) {
    const base = variant || model.price || {};
    const overrides = base.overrides || [];
    const currentMinute = now.getUTCHours() * 60 + now.getUTCMinutes();
    const windows = overrides.filter(item => item.utcStart != null && item.utcEnd != null);
    const window = pickWindow(windows, currentMinute);
    const upcoming = windows.filter(item => item !== window)
      .sort((a, b) => minutesUntilStart(a, currentMinute) - minutesUntilStart(b, currentMinute))[0];
    const prompt = inputTokens + resolveOverhead(model, overhead);
    const { tier, next } = pickTier(overrides, prompt);
    const prices = resolvePrices(base, window, tier);
    const nextWindow = upcoming ? { ...upcoming, ...resolvePrices(base, upcoming, tier) } : null;
    const input = prices.in == null ? null : inputTokens *
      ((1 - cachedShare) * prices.in + cachedShare * (prices.cacheRead ?? prices.in));
    const output = prices.out == null ? null : outputTokens * prices.out;
    const perRun = input == null || output == null ? null : input + output;
    return { input: input == null ? null : input * runs, output: output == null ? null : output * runs,
      total: perRun == null ? null : perRun * runs, tier, perRun,
      nearThreshold: !!next && prompt >= next.minPrompt * 0.9,
      threshold: next?.minPrompt ?? null, window, nextWindow };
  };
})(self);
