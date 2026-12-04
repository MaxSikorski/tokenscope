(function (s) {
  const TS = s.TS;

  // SPEC §7: calibration.js records the run time as runAt (each model also has measuredAt).
  function latestDate(calibration) {
    const measured = Object.values(calibration.models || {})
      .map(entry => entry.measuredAt)
      .filter(Boolean)
      .sort();
    return calibration.runAt || measured.at(-1) || null;
  }

  // SPEC §4.5: say when calibration last ran, or that it hasn't.
  function calibrationLine() {
    const calibration = TS.calibration;
    if (!calibration) return 'Calibration: not calibrated yet, so estimates use a ratio of 1.00.';
    const date = latestDate(calibration);
    return date ? 'Calibration last ran on ' + String(date).slice(0, 10) + '.' : 'Calibration has run.';
  }

  // SPEC §4.5: "How the counts work" is collapsed by default and opens with a soft reveal.
  function init() {
    const details = document.getElementById('explainer');
    document.getElementById('explainer-calibration').textContent = calibrationLine();
    details.addEventListener('toggle', () => {
      if (details.open) TS.motion.fadeIn(details.querySelector('.explainer-body'));
    });
  }

  TS.ui = TS.ui || {};
  TS.ui.explainer = { init, calibrationLine };
})(self);
