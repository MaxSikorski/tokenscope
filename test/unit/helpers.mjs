import fs from 'node:fs';
import vm from 'node:vm';

export const read = path => fs.readFileSync(path, 'utf8');
export function context(files, extras = {}) {
  const result = vm.createContext({ TextEncoder, TextDecoder, performance, console, ...extras });
  result.self = result;
  result.window = result;
  for (const file of files) vm.runInContext(read(file), result, { filename: file });
  return result;
}
