const fs = require("fs"), path = require("path");
const { Tokenizer } = require(process.argv[2]);
const tokdir = process.argv[3], sdir = process.argv[4];
const samples = fs.readdirSync(sdir).filter(f => f.endsWith(".txt")).sort();
const out = {};
for (const d of fs.readdirSync(tokdir).sort()) {
  let f = path.join(tokdir, d, "tokenizer.json");
  if (!fs.existsSync(f)) f = path.join(tokdir, d, "tokenizer-compat__tokenizer.json");
  if (!fs.existsSync(f)) continue;
  const cfgPath = [path.join(tokdir, d, "tokenizer_config.json"), path.join(tokdir, d, "tokenizer-compat__tokenizer_config.json")].find(fs.existsSync);
  const t0 = Date.now();
  try {
    const tok = new Tokenizer(JSON.parse(fs.readFileSync(f, "utf8")), cfgPath ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {});
    const load = Date.now() - t0;
    out[d] = { _loadMs: load };
    for (const s of samples) out[d][s] = tok.encode(fs.readFileSync(path.join(sdir, s), "utf8"), { add_special_tokens: false }).ids.length;
  } catch (e) { out[d] = { error: String(e).slice(0, 200) }; }
}
console.log(JSON.stringify(out, null, 1));
