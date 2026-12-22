// Measures the frozen paraphrase score with and without the five hard-coded word aliases in memory/retrieve.ts.
// Works on a throwaway copy under the ignored tmp/ folder, so production files are only read.
// Usage (from the repository root): node reviews/independent-phase-5/probes/alias-ablation.mjs [output.json]
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const copy = join('tmp', 'independent-audit-ablation');
rmSync(copy, { recursive: true, force: true }); mkdirSync(copy, { recursive: true });
for (const name of ['server', 'shared', 'eval', 'scripts', 'package.json', 'tsconfig.json']) cpSync(name, join(copy, name), { recursive: true });
const script = join(copy, 'scripts', 'evaluate-memory.ts');
writeFileSync(script, readFileSync(script, 'utf8').replace(/const noDateFilter = measure\(true\);/, "console.log('RESULT ' + JSON.stringify({ paraphrases: retrieval.paraphrasesFound + '/' + retrieval.paraphrases, falseMemories: retrieval.falseMemories, failures: retrieval.failures })); process.exit(0);\nconst noDateFilter = measure(true);"));
const run = () => JSON.parse(/RESULT (.*)/.exec(spawnSync(process.execPath, ['--no-warnings', '--import', 'tsx', 'scripts/evaluate-memory.ts'], { cwd: copy, encoding: 'utf8' }).stdout)[1]);
const file = join(copy, 'server', 'src', 'memory', 'retrieve.ts');
const original = readFileSync(file, 'utf8');
const list = /const aliases: Record<string, string> = \{[\s\S]*?\};/;
const rent = ".replace(/\\brent(?:al)? pric(?:e|es|ing)\\b/g, 'rent')";
if (!list.test(original) || !original.includes(rent)) throw new Error('The production code has changed.');
const out = { asShipped: run() };
writeFileSync(file, original.replace(list, 'const aliases: Record<string, string> = {};')); out.withoutAliases = run();
writeFileSync(file, original.replace(list, 'const aliases: Record<string, string> = {};').replace(rent, '')); out.withoutAliasesAndRentRule = run();
rmSync(copy, { recursive: true, force: true });
console.log(JSON.stringify(out, null, 1));
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out, null, 1) + '\n', { flag: 'wx' });
