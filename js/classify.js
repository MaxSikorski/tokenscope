(function (s) {
  // Split fenced content from the surrounding text before scoring either part.
  function withoutFences(text) {
    const blocks = [];
    const outside = text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n([\s\S]*?)(?:^ {0,3}\1[ \t]*(?:\n|$)|(?![\s\S]))/gm,
      (match, fence, content) => {
        blocks.push(content);
        return '';
      });
    return { outside, content: blocks.join('\n'), hasFences: blocks.length > 0 };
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
    const visible = text;
    const lines = visible.split('\n').filter(line => line.trim());
    const fields = lines.map(line => line.split(',').map(field => field.trim()));
    const header = fields[0]?.every(field => /^[\p{L}_][\p{L}\p{N}_ -]*$/u.test(field));
    const numeric = fields.some(row => row.some(field => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(field)));
    const csv = lines.length >= 3 && fields[0].length >= 2 &&
      fields.every(row => row.length === fields[0].length) && (numeric || header);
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
  function classifyPart(text) {
    const scores = scoreText(text);
    const order = Object.keys(scores).sort((a, b) => scores[b] - scores[a]);
    const candidates = order.filter(key => scores[order[0]] - scores[key] <= 0.15 + 1e-12);
    return { category: order[0], scores, mixed: candidates.length > 1, candidates };
  }

  s.TS.classify = function (text) {
    const parts = withoutFences(text);
    if (!parts.hasFences) return classifyPart(text);
    const outside = classifyPart(parts.outside);
    const fenced = classifyPart(parts.content);
    const dominant = [...parts.outside].length >= [...parts.content].length ? outside : fenced;
    return { category: dominant.category, scores: dominant.scores, mixed: true,
      candidates: [...new Set([outside.category, fenced.category])] };
  };
})(self);
