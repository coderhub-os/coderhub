// tests/coderhub-guards.test.mjs — CoderHub OS divergence guards.
// Fails when an upstream sync silently reverts a CoderHub divergence
// (see .github/DIVERGENCIAS.md): the updater pointing back at upstream,
// "career-ops" reappearing on a client-visible surface (READMEs, updater and
// AGENTS.md blocks, the router's front matter and `modes` block, every file of
// the .agents/skills/coderhub-* skills), the voice layer dropping out of
// SYSTEM_PATHS, a coderhub-* skill dir not shipped by SYSTEM_PATHS (or claimed
// by USER_PATHS) (A5), or the router `modes` block losing one of the coderhub skills
// or pointing at a SKILL.md that is missing or misnamed (D5b), or a gh
// issue/pr call in the sync workflow left without a target repo (A4), or the
// web UI dropping out of SYSTEM_PATHS or losing its brand or palette (D20/D22),
// or mentoria/ losing its protection or its untrusted-content rules (D25).
import { existsSync, readFileSync, readdirSync } from 'fs';
import { join, relative } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT } from './helpers.mjs';
import { extractArrayFromSource } from '../update-system.mjs';
import { listTree } from '../lib/walk-tree.mjs';

console.log('\nCoderHub OS divergence guards');

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const block = (text, name) => {
  const m = text.match(new RegExp(`coderhub:start ${name}\\b[\\s\\S]*?coderhub:end ${name}\\b`));
  return m ? m[0] : null;
};
const covers = (entry, path) => entry === path || (entry.endsWith('/') && `${path}/`.startsWith(entry));

// 1. D1/D3/D7 — nothing that phones home may point at the upstream org.
for (const rel of ['update-system.mjs', 'user-agent.mjs', 'modes/update.md']) {
  if (read(rel).includes('career-ops-hq')) fail(`${rel} references career-ops-hq (D1/D3/D7 reverted?)`);
  else pass(`${rel} does not reference career-ops-hq`);
}

// 2. D1 — updater constants and tag prefix.
const updater = read('update-system.mjs');
const d1 = [
  "const TEMPLATE_REPO = 'https://github.com/coderhub-os/coderhub.git';",
  'const CANONICAL_REPO = CLIENT_REPO_SLUG ? ORIGIN_URL : TEMPLATE_REPO; // coderhub (D24)',
  "const RELEASE_TAG_PREFIX = 'coderhub-v';",
  // coderhub (D24): a client install fetches from its own repo, not the template.
  'if (CLIENT_REPO_SLUG) return clientRefCommit(refspec);',
  '// coderhub:start client-target (D24)',
  '// coderhub:start client-check (D24)',
];
const missingD1 = d1.filter((s) => !updater.includes(s));
if (missingD1.length === 0) pass('update-system.mjs keeps the D1 repo, tag prefix and D24 client-repo fetch');
else fail(`update-system.mjs lost D1: ${missingD1.join(' | ')}`);

// 3. SYSTEM_PATHS ships the CoderHub layer to clients. Since upstream v1.40.0
// (#5554) the list lives in lib/update-manifest.mjs; USER_PATHS stays in the updater.
const manifest = read('lib/update-manifest.mjs');
const systemPaths = extractArrayFromSource(manifest, 'SYSTEM_PATHS');
if (!existsSync(join(ROOT, 'modes', '_coderhub.md'))) fail('modes/_coderhub.md is missing');
else if (!systemPaths.includes('modes/_coderhub.md')) fail('modes/_coderhub.md is not in SYSTEM_PATHS (lib/update-manifest.mjs)');
else pass('modes/_coderhub.md exists and is in SYSTEM_PATHS');

// 3b. A5 — every .agents/skills/coderhub-* dir ships via SYSTEM_PATHS and is not user data.
const SKILLS = '.agents/skills';
const coderhubSkills = readdirSync(join(ROOT, SKILLS), { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name.startsWith('coderhub-'))
  .map((e) => `${SKILLS}/${e.name}`);
const userPaths = extractArrayFromSource(updater, 'USER_PATHS');
if (systemPaths.length === 0) fail('SYSTEM_PATHS not found in lib/update-manifest.mjs');
if (userPaths.length === 0) fail('USER_PATHS not found in update-system.mjs');
if (coderhubSkills.length === 0) fail(`no ${SKILLS}/coderhub-* skill dirs found (A5)`);
for (const dir of coderhubSkills) {
  const user = userPaths.filter((e) => covers(e, dir) || e.startsWith(`${dir}/`));
  if (!systemPaths.some((e) => covers(e, dir))) fail(`${dir} is not covered by SYSTEM_PATHS (A5): clients would never get it`);
  else if (user.length > 0) fail(`${dir} is claimed by USER_PATHS (${user.join(', ')}) (A5): the updater would skip it`);
  else pass(`${dir} is shipped by SYSTEM_PATHS`);
}

// 3g. D25 — mentoria/ is the versioned channel with the mentor. The updater
// never touches it (USER_PATHS), its script ships (SYSTEM_PATHS), the template
// never ships a file inside it, and its content is untrusted.
{
  if (userPaths.includes('mentoria/')) pass('mentoria/ is in USER_PATHS (D25)');
  else fail('mentoria/ left USER_PATHS (D25): apply could overwrite the mentor files');
  for (const f of ['coderhub-mentoria.mjs', 'lib/coderhub-mentoria.mjs', 'lib/coderhub-metas.mjs']) {
    if (systemPaths.includes(f)) pass(`${f} is shipped by SYSTEM_PATHS (D25)`);
    else fail(`${f} is not in SYSTEM_PATHS (D25): clients would never get it`);
  }
  const shipped = (existsSync(join(ROOT, 'mentoria')) ? listTree(join(ROOT, 'mentoria'), {}) : []).map((f) => relative(ROOT, f));
  if (shipped.length === 0) pass('the template ships nothing under mentoria/ (D25)');
  else fail(`the template ships files under mentoria/ (D25), which only live in each client repo: ${shipped.join(', ')}`);
  const untrusted = block(read('AGENTS.md'), 'mentoria-untrusted');
  if (untrusted && untrusted.includes('Untrusted External Content') && untrusted.includes('mentoria/')) pass('AGENTS.md marks mentoria/ as untrusted content (D25)');
  else fail('AGENTS.md lost the mentoria-untrusted block (D25)');
  if (read(`${SKILLS}/coderhub-mentoria/SKILL.md`).includes('Untrusted External Content')) pass('coderhub-mentoria carries the untrusted-content marker (D25)');
  else fail('coderhub-mentoria/SKILL.md lost the "Untrusted External Content" reference (D25)');
  if (read('.github/workflows/no-user-data.yml').includes('/^mentoria\\//')) pass('the no-user-data guard blocks mentoria/ in PRs (D25)');
  else fail('no-user-data.yml no longer blocks mentoria/ (D25)');
}

// 3d. D20 — the web UI ships to clients and shows the CoderHub OS brand.
if (!systemPaths.includes('web/')) fail("web/ is not in SYSTEM_PATHS (D20): apply would stop updating the web UI");
else pass('web/ is shipped by SYSTEM_PATHS');
if (/<BetaBanner\b/.test(read('web/src/components/app-shell.tsx'))) fail('app-shell.tsx renders BetaBanner again (D20): its Report a bug opens issues on another repo');
else pass('the web UI renders no Report a bug pill');
// D22 — the web UI wears the CoderHub palette (override block at the end of globals.css).
const webCss = block(read('web/src/app/globals.css'), 'web-colors');
if (!webCss || !/--color-brand:\s*#0099ff/i.test(webCss)) fail('web/src/app/globals.css lost the CoderHub web-colors block (D22)');
else pass('the web UI keeps the CoderHub palette');
if (!/id="isotipo"/.test(read('web/src/app/icon.svg'))) fail('web/src/app/icon.svg is not the CoderHub isotipo (D22)');
else pass('the web UI icon is the CoderHub isotipo');
// D22 — identity C type: Bricolage Grotesque and JetBrains Mono, vendored and
// wired from the same block (a sync that drops the files or the tokens is caught).
{
  const fontDrift = [];
  for (const [family, rel] of [
    ['Bricolage Grotesque', 'web/src/assets/fonts/bricolage-grotesque/BricolageGrotesque-Latin-Variable.woff2'],
    ['JetBrains Mono', 'web/src/assets/fonts/jetbrains-mono/JetBrainsMono-Latin-Variable.woff2'],
  ]) {
    if (!existsSync(join(ROOT, rel))) fontDrift.push(`${rel} is missing`);
    if (!webCss || !webCss.includes(`font-family: "${family}"`)) fontDrift.push(`no @font-face for ${family} in the web-colors block`);
  }
  if (!webCss || !/--font-sans:\s*"Bricolage Grotesque"/.test(webCss)) fontDrift.push('--font-sans is not Bricolage Grotesque');
  if (!webCss || !/--font-mono:\s*"JetBrains Mono"/.test(webCss)) fontDrift.push('--font-mono is not JetBrains Mono');
  if (fontDrift.length) fail(`the web UI lost the identity C type (D22): ${fontDrift.join('; ')}`);
  else pass('the web UI uses the identity C type (Bricolage Grotesque, JetBrains Mono)');
}
// Visible text in web/src never says "career-ops". Skipped: comment lines, test
// files, identifiers (`@/lib/career-ops` imports, `career-ops:*` storage keys,
// `.career-ops-web`, `CAREER_OPS_*`), the upstream repo constant of the
// unrendered Report a bug pill, and the OS scheduler ids, which the
// install/uninstall scripts in web/scripts must match byte for byte.
const WEB_ID = /\.career-ops-web|CAREER_OPS_|career-ops[:.][a-z]|career-ops-[a-z]|career-ops-\(\?:|@\/lib\/career-ops"|"\.\/career-ops"|career-ops recurring scan|io\.career-ops\.scheduled-scan|"career-ops web"|"career-ops-hq\/career-ops"/g;
const webLeaks = [];
for (const file of listTree(join(ROOT, 'web', 'src'), { match: /\.(tsx?|mjs)$/ })) {
  if (/\.test\./.test(file)) continue;
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    // Also "CareerOps" as a word (getCareerOpsRoot and other camelCase identifiers stay out).
    if (/career[- ]ops|\bCareerOps\b/i.test(line.replace(WEB_ID, ''))) webLeaks.push(`${relative(ROOT, file)}:${i + 1}`);
  });
}
if (webLeaks.length) fail(`web UI text says "career-ops" (D20): ${webLeaks.join(', ')}`);
else pass('web UI text never says "career-ops"');

// 3e. D21 — /coderhub panel tells the client to run upstream's launcher; if the
// launcher, its flags, its install step or the Node floor move, the skill is stale.
const panel = read(`${SKILLS}/coderhub-panel/SKILL.md`);
const pkgJson = JSON.parse(read('package.json'));
const webPkg = JSON.parse(read('web/package.json'));
const uiServer = read('scripts/ui-server.mjs');
// Every X.Y the range names (e.g. "^22.13.0 || >=23.4.0" → 22.13 and 23.4).
const nodeFloors = [...(webPkg.engines?.node || '').matchAll(/(?:>=|\^|~)\s*(\d+\.\d+)/g)].map((m) => m[1]);
const nodeFloor = nodeFloors.find((v) => !panel.includes(`Node ${v}`)) ?? nodeFloors[0];
const panelDrift = [];
if (!/scripts\/ui-server\.mjs/.test(pkgJson.scripts?.ui || '')) panelDrift.push('package.json no longer has an `ui` script that runs scripts/ui-server.mjs');
for (const flag of ['--port', '--no-open']) if (!uiServer.includes(flag)) panelDrift.push(`scripts/ui-server.mjs lost ${flag}`);
if (!/let port = 3000;/.test(uiServer)) panelDrift.push('scripts/ui-server.mjs default port is no longer 3000');
if (!nodeFloor) panelDrift.push('web/package.json has no `engines.node` floor (>=X.Y or ^X.Y)');
else if (!panel.includes(`Node ${nodeFloor}`)) panelDrift.push(`the skill does not say Node ${nodeFloor}, the web/package.json floor`);
if (!read('docs/WEB_UI.md').includes('npm --prefix web ci')) panelDrift.push('docs/WEB_UI.md no longer installs with `npm --prefix web ci`');
for (const cmd of ['npm --prefix web ci', 'npm run ui', '--port=3030', '--no-open', 'http://127.0.0.1:3000']) if (!panel.includes(cmd)) panelDrift.push(`the skill lost \`${cmd}\``);
if (panelDrift.length) fail(`coderhub-panel is out of sync with the web UI launcher (D21): ${panelDrift.join('; ')}`);
else pass('coderhub-panel matches the web UI launcher (script, flags, port, Node floor, install)');
const WEB_BRAND = ['web/src/app/layout.tsx', 'web/src/components/app-shell.tsx', 'web/src/components/mobile-nav.tsx', 'scripts/ui-server.mjs'];
for (const rel of WEB_BRAND) {
  const text = read(rel);
  if (!text.includes('CoderHub OS') || /[Cc]areer-ops (Local Web UI|Web Server|UI\.\.\.)|>career-ops<|title: "career-ops/.test(text)) fail(`${rel} lost the CoderHub OS brand (D20)`);
  else pass(`${rel} shows the CoderHub OS brand`);
}

// 3c. D5b — the router `modes` block maps the coderhub skills to SKILL.md files that exist.
const router = read('.agents/skills/career-ops/SKILL.md');
const modes = block(router, 'modes');
const MODE_SKILLS = ['coderhub-linkedin', 'coderhub-readme-github', 'coderhub-banner', 'coderhub-traducir', 'coderhub-portafolio', 'coderhub-panel', 'coderhub-workbook', 'coderhub-inicio', 'coderhub-mentoria'];
if (!modes) fail('router lost the coderhub modes block (D5b)');
else {
  for (const name of MODE_SKILLS) {
    const rel = `${SKILLS}/${name}/SKILL.md`;
    const fm = existsSync(join(ROOT, rel)) ? (read(rel).match(/^---\n([\s\S]*?)\n---/) || [null, ''])[1] : null;
    const fmName = fm === null ? null : (fm.match(/^name:\s*['"]?([^'"\n]+?)['"]?\s*$/m) || [null, null])[1];
    if (!modes.includes(`\`${rel}\``)) fail(`router modes block does not reference ${rel} (D5b)`);
    else if (fm === null) fail(`router modes block points at ${rel}, which does not exist (D5b)`);
    else if (fmName !== name) fail(`${rel} front matter name is "${fmName}", expected "${name}" (D5b)`);
    else pass(`router modes block resolves ${name}`);
  }
}

// 3g. D26 — the first run is CoderHub's, and guardar never pushes outside a client repo.
for (const rel of ['AGENTS.md', 'modes/_onboarding.md']) {
  const b = block(read(rel), 'first-run');
  if (!b) fail(`${rel} lost the coderhub first-run block (D26)`);
  else if (!b.includes('.agents/skills/coderhub-inicio/SKILL.md')) fail(`${rel} first-run block no longer points at coderhub-inicio (D26)`);
  else pass(`${rel} first-run block points at coderhub-inicio (D26)`);
}
{
  const g = await import(pathToFileURL(join(ROOT, `${SKILLS}/coderhub-inicio/scripts/guardar.mjs`)).href);
  const yes = ['https://github.com/coderhub-os/coderhub-ana-perez.git', 'git@github.com:coderhub-os/coderhub-ana-perez.git'];
  const no = ['https://github.com/coderhub-os/coderhub.git', 'https://github.com/coderhub-os/coderhub', 'https://github.com/someone/coderhub-ana.git', ''];
  if (yes.every(g.isClientRemote) && !no.some(g.isClientRemote)) pass('guardar only pushes to client repos (D26)');
  else fail('guardar.isClientRemote accepts the template or a foreign remote, or rejects a client repo (D26)');
  if (g.isExcluded('.env') && g.isExcluded('documents/diplomas/titulo.pdf') && g.isExcluded('data/offers/acme.pdf') && !g.isExcluded('cv.md')) pass('guardar keeps secrets and third-party documents out (D26)');
  else fail('guardar.isExcluded lets a secret or a third-party document through (D26)');
}

// 3f. D23 — the workbook writes comp amounts and _profile.md sections in the
// shapes upstream reads. If a sync changes the salary parser or the section
// headings doctor checks, update coderhub-workbook/references/destinos.md.
{
  const { parseAmount } = await import(pathToFileURL(join(ROOT, 'providers/_salary-text.mjs')).href);
  const range = parseAmount('3,200-4,000');
  const min = parseAmount('2,500');
  if (range?.min === 3200 && range?.max === 4000 && min?.mid === 2500) pass('parseAmount reads the workbook comp format (D23)');
  else fail(`parseAmount no longer reads the workbook comp format "3,200-4,000" / "2,500" (D23): got ${JSON.stringify(range)} / ${JSON.stringify(min)}`);
  const { SECTIONS } = await import(pathToFileURL(join(ROOT, 'lib/personalization.mjs')).href);
  const headings = SECTIONS.map((s) => s.heading);
  for (const h of ['## Your Target Roles', '## Your Comp Targets']) {
    if (headings.includes(h)) pass(`personalization still checks "${h}" (D23)`);
    else fail(`lib/personalization.mjs no longer checks "${h}"; the workbook writes there (D23)`);
  }
  const destinos = read(`${SKILLS}/coderhub-workbook/references/destinos.md`);
  for (const h of ['## Your Target Roles', '## Your Comp Targets']) {
    if (!destinos.includes(h)) fail(`coderhub-workbook destinos.md does not mention "${h}" (D23)`);
  }
}

// 4. Client-visible surfaces carry no "career-ops".
const visible = {};
for (const name of readdirSync(ROOT).filter((f) => /^README[\w.-]*\.md$/.test(f))) {
  visible[name] = read(name);
}
visible['update-system.mjs (banner)'] = block(updater, 'banner');
for (const b of ['msg-toplevel', 'msg-release-api', 'msg-release-tag', 'msg-rate-limit']) {
  visible[`update-system.mjs (${b})`] = block(updater, b);
}
visible['modes/update.md (rate-limited)'] = block(read('modes/update.md'), 'rate-limited');
visible['update-system.mjs (.gitignore header)'] = (updater.match(/^  '# Added by .*$/m) || [null])[0];
visible['doctor.mjs (header)'] = (read('doctor.mjs').match(/console\.log\('\\n[^']*doctor'\)/) || [null])[0];
const agents = read('AGENTS.md');
for (const b of ['title', 'update-prompt', 'rate-limited', 'what-is', 'manifesto', 'hired-wall']) {
  visible[`AGENTS.md (${b})`] = block(agents, b);
}
// Since v1.41.0 the onboarding steps and the community asks live in modes/_*.md (#6693).
visible['modes/_onboarding.md (ready)'] = block(read('modes/_onboarding.md'), 'ready');
visible['modes/_community-asks.md (community-asks)'] = block(read('modes/_community-asks.md'), 'community-asks');
// The `capa` and router `presentation` blocks name "career-ops" on purpose:
// they are the render rule that hides it. Only the router's front matter is checked.
visible['router (front matter)'] = (router.match(/^---\n[\s\S]*?\n---/) || [null])[0];
if (!block(router, 'presentation')) fail('router lost the coderhub presentation block (D5)');
visible['router (modes)'] = modes;
for (const dir of coderhubSkills) {
  for (const file of listTree(join(ROOT, dir))) visible[relative(ROOT, file)] = readFileSync(file, 'utf8');
}
const capa = block(agents, 'capa');
if (!capa) fail('AGENTS.md lost the coderhub capa block (D4)');
else if (!/^@modes\/_coderhub\.md$/m.test(capa)) fail('AGENTS.md capa block lost the @modes/_coderhub.md import (D4)');
else pass('AGENTS.md capa block imports @modes/_coderhub.md');

for (const [where, text] of Object.entries(visible)) {
  if (text === null) fail(`${where}: coderhub block or line not found`);
  else if (/career-ops/i.test(text)) fail(`${where}: shows "career-ops" to the client`);
  else pass(`${where}: no "career-ops"`);
}

// 5. D3 — scraping identifies as coderhub.
const { DEFAULT_USER_AGENT } = await import(pathToFileURL(join(ROOT, 'user-agent.mjs')).href);
if (/coderhub/.test(DEFAULT_USER_AGENT) && !/career-ops/.test(DEFAULT_USER_AGENT)) pass('DEFAULT_USER_AGENT is coderhub');
else fail(`DEFAULT_USER_AGENT is not coderhub: ${DEFAULT_USER_AGENT}`);

// 6. A4 — every repo-scoped gh call in the sync workflow targets this fork.
// gh resolves an untargeted call from the git remotes, and the sync checkout
// has an `upstream` remote: that once filed issues on career-ops-hq/career-ops.
const SYNC_WF = '.github/workflows/coderhub-sync.yml';
const syncWf = read(SYNC_WF);
const GH_REPO_LINE = /^ {2}GH_REPO: \$\{\{ github\.repository \}\}\s*$/m;
const topEnv = (syncWf.match(/^env:\n((?: {2}.*\n|\s*\n)*)/m) || [null, ''])[1];
const wfHasGhRepo = GH_REPO_LINE.test(topEnv);
const ghRepoOverrides = syncWf.split('\n').filter((l) => /\bGH_REPO\s*[:=]/.test(l) && !/GH_REPO: \$\{\{ github\.repository \}\}/.test(l));
const untargeted = syncWf.split('\n').map((l, i) => [i + 1, l])
  .filter(([, l]) => /\bgh\s+(issue|pr)\b/.test(l) && !/^\s*#/.test(l))
  .filter(([, l]) => !wfHasGhRepo && !/\s(--repo|-R)[\s=]/.test(l));
if (ghRepoOverrides.length > 0) fail(`${SYNC_WF} sets GH_REPO to something other than github.repository (A4): ${ghRepoOverrides[0].trim()}`);
else if (untargeted.length > 0) fail(`${SYNC_WF} has gh issue/pr calls with no target repo (A4), e.g. line ${untargeted[0][0]}`);
else if (!/\bgh\s+(issue|pr)\b/.test(syncWf)) fail(`${SYNC_WF}: no gh issue/pr calls found; update this guard (A4)`);
else pass(`${SYNC_WF}: every gh issue/pr call targets the fork`);

// 7. D28 — no upstream community link in what the client's commands print.
for (const file of ['doctor.mjs', 'scan.mjs']) {
  if (/discord\.gg/i.test(read(file))) fail(`${file}: prints the upstream Discord link (D28)`);
  else pass(`${file}: no upstream community link`);
}
