(function (s) {
  // SPEC §6: keep every structural signal outside fenced code blocks.
  function withoutFences(text) {
    return text.replace(/```[^\n]*\n[\s\S]*?(?:```|$)/g, '');
  }

  // SPEC §6: score content using deterministic character and line signals.
  function scoreText(text) {
    const chars = [...text];
    const length = Math.max(chars.length, 1);
    const letters = chars.filter(char => /\p{L}/u.test(char));
    const nonLatin = letters.filter(char => !/\p{Script=Latin}/u.test(char)).length /
      Math.max(letters.length, 1);
    const symbols = chars.filter(char => /[\p{Extended_Pictographic}\u2190-\u22ff\u2500-\u259f]/u.test(char));
    const punctuation = text.replace(/^\s*\[[A-Z]+\](?=\s)/gm, '');
    const punct = [...punctuation].filter(char => /[{}\[\]":,]/.test(char)).length / length;
    const visible = withoutFences(text);
    const lines = visible.split('\n').filter(line => line.trim());
    const csv = lines.length >= 2 && lines.every(line => /^[^,\n]+(?:,[^,\n]+)+$/.test(line)) &&
      new Set(lines.map(line => line.split(',').length)).size === 1;
    const structured = lines.filter(line =>
      /^\s*(?:\{ |\{|\[(?![A-Z]+\]\s)|"[^"\n]+"\s*:|<\/?[a-z][^>]*>)/i.test(line)).length /
      Math.max(lines.length, 1);
    const markers = (visible.match(/\b(?:function|def|import|SELECT)\s|=>|[;{]\s*$/gim) || []).length;
    const returns = (visible.match(/^\s+return\s+\S+/gm) || []).length;
    const indent = lines.filter(line => /^(?: {4}|\t)/.test(line)).length / Math.max(lines.length, 1);
    const clamp = value => Math.max(0, Math.min(1, value));
    return { prose: 0.30, code: clamp((markers + returns) / Math.max(2, lines.length * 0.22) * 0.65 +
      indent * 0.45), json: clamp(punct * 2.5 + Math.max(structured, csv ? 1 : 0) * 0.5),
    multilingual: clamp(nonLatin * 1.1), emoji: clamp(symbols.length / length * 4) };
  }

  // SPEC §6: include all categories within 0.15 of the winning score.
  s.TS.classify = function (text) {
    const scores = scoreText(text);
    const order = Object.keys(scores).sort((a, b) => scores[b] - scores[a]);
    const candidates = order.filter(key => scores[order[0]] - scores[key] <= 0.15 + 1e-12);
    return { category: order[0], scores, mixed: candidates.length > 1, candidates };
  };
})(self);
