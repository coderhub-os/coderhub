#!/usr/bin/env node
// CoderHub OS (D26): sube a GitHub el último estado de los datos del cliente
// (CV, perfil, cuaderno, reportes, documentos) para que estén en todas sus
// máquinas y su mentor los vea en el repo.
//
// No toca .gitignore: el updater lo reconcilia y vuelve a agregar las reglas.
// Usa `git add -f` sobre una lista cerrada de archivos; un archivo ya trackeado
// no lo ignora git, así que después alcanza con volver a correr esto.
//
// Solo corre en un repo de cliente (origin = coderhub-os/coderhub-<nombre>).
// Nunca en el template ni en un fork: ahí los datos personales no se suben.
//
// Uso: node .agents/skills/coderhub-inicio/scripts/guardar.mjs [--dry-run] [--no-push] [--message "..."]
// Salida: una línea JSON con {ok, committed, pushed, files, skipped, reason}.

import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTree } from '../../../../lib/walk-tree.mjs';
import { isMainModule } from '../../../../lib/is-main-module.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PROJECT_ROOT = resolve(HERE, '../../../..');

// Lo que se sube (relativo a la raíz de datos). Directorios con "/" final.
export const INCLUDE = [
  'cv.md',
  'article-digest.md',
  'voice-dna.md',
  'portals.yml',
  'config/profile.yml',
  'modes/_profile.md',
  'modes/_custom.md',
  'modes/_brief.md',
  'interview-prep/',
  'documents/',
  'data/',
  'reports/',
  'output/',
  'jds/',
  'writing-samples/',
];

// Lo que nunca se sube, aunque esté adentro de un directorio de INCLUDE.
export const EXCLUDE_DIRS = [
  'documents/diplomas/', // escaneos de títulos y documentos de identidad
  'documents/references/', // cartas de terceros
  'data/cache/', // caché regenerable, pesado
  'data/parser-output/', // salida intermedia de parsers
  'data/offers/', // ofertas y contratos recibidos: de terceros
];

export const MAX_BYTES = 5 * 1024 * 1024;

// Excluidos que no se informan: son cientos de archivos y no le dicen nada al cliente.
const QUIET_DIRS = ['data/cache/', 'data/parser-output/'];

export function isExcluded(rel) {
  const p = rel.split(sep).join('/');
  const base = p.split('/').pop();
  if (base.startsWith('.env')) return 'secreto';
  if (base === '.DS_Store' || base === '.gitkeep') return 'sistema';
  if (QUIET_DIRS.some((d) => p.startsWith(d))) return 'sistema'; // caché regenerable: ni se lista
  if (EXCLUDE_DIRS.some((d) => p.startsWith(d))) return 'excluido';
  return null;
}

// Repo de cliente: coderhub-os/coderhub-<nombre>, por https o ssh. El template
// (coderhub-os/coderhub) y cualquier otro remoto quedan afuera.
export function isClientRemote(url) {
  const m = String(url || '').trim().match(/github\.com[:/]coderhub-os\/(coderhub-[a-z0-9][a-z0-9-]*?)(?:\.git)?\/?$/i);
  return Boolean(m);
}

function walk(abs, root, out) {
  if (!existsSync(abs)) return;
  if (statSync(abs).isFile()) { out.push(relative(root, abs)); return; }
  // listTree salta symlinks y checkouts anidados (lib/walk-tree.mjs).
  for (const f of listTree(abs)) out.push(relative(root, f));
}

export function collect(root) {
  const files = [];
  const skipped = [];
  for (const entry of INCLUDE) {
    const found = [];
    walk(join(root, entry), root, found);
    for (const rel of found) {
      const why = isExcluded(rel);
      if (why) { if (why !== 'sistema') skipped.push({ file: rel, why }); continue; }
      if (statSync(join(root, rel)).size > MAX_BYTES) { skipped.push({ file: rel, why: 'pesa más de 5 MB' }); continue; }
      files.push(rel.split(sep).join('/'));
    }
  }
  return { files, skipped };
}

function git(root, args, opts = {}) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts }).trim();
}

function out(obj) {
  console.log(JSON.stringify(obj));
  process.exit(obj.ok ? 0 : 1);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Uso: node .agents/skills/coderhub-inicio/scripts/guardar.mjs [--dry-run] [--no-push] [--message "..."]\nSube a tu repo de cliente el último estado de tus datos. Salida: una línea JSON.');
    process.exit(0);
  }
  const dryRun = args.includes('--dry-run');
  const noPush = args.includes('--no-push');
  const mi = args.indexOf('--message');
  const message = mi >= 0 && args[mi + 1] ? args[mi + 1] : 'guardar: datos de mi búsqueda';

  let dataRoot = PROJECT_ROOT;
  try {
    const m = await import(new URL('../../../../path-resolver.mjs', import.meta.url).href);
    dataRoot = resolve(m.getCareerOpsRoot());
  } catch { /* sin resolver, la raíz de datos es el checkout */ }

  let top;
  try { top = resolve(git(PROJECT_ROOT, ['rev-parse', '--show-toplevel'])); } catch {
    out({ ok: false, reason: 'no es un repo de git' });
  }
  if (dataRoot !== top) out({ ok: false, reason: `tus datos viven fuera del repo (${dataRoot}); no se suben` });

  let origin = '';
  try { origin = git(top, ['remote', 'get-url', 'origin']); } catch { /* sin origin */ }
  if (!isClientRemote(origin)) out({ ok: false, reason: 'este repo no es un repo de cliente de CoderHub; no se sube nada' });

  const { files, skipped } = collect(top);
  if (dryRun) out({ ok: true, dryRun: true, files, skipped });

  // Modificados o borrados que ya estaban trackeados dentro de INCLUDE.
  const tracked = git(top, ['ls-files', '-z', '--', ...INCLUDE.map((p) => p.replace(/\/$/, ''))], {}).split('\0').filter(Boolean);
  const gone = tracked.filter((f) => !existsSync(join(top, f)));
  const stage = [...new Set([...files, ...gone])];
  if (stage.length === 0) out({ ok: true, committed: false, pushed: false, files: [], skipped, reason: 'no hay datos para guardar' });

  for (let i = 0; i < stage.length; i += 200) {
    git(top, ['add', '-f', '-A', '--', ...stage.slice(i, i + 200)]);
  }
  const staged = git(top, ['diff', '--cached', '--name-only', '-z', '--', ...stage]).split('\0').filter(Boolean);
  if (staged.length === 0) out({ ok: true, committed: false, pushed: false, files: [], skipped, reason: 'nada cambió desde la última vez' });

  // Commitear solo estos archivos, aunque haya otra cosa en el index.
  git(top, ['commit', '-q', '-m', message, '--', ...staged]);

  if (noPush) out({ ok: true, committed: true, pushed: false, files: staged, skipped });
  const push = () => git(top, ['push', '-q', 'origin', 'HEAD'], { timeout: 60000 });
  try {
    try {
      push();
    } catch (first) {
      // Otra máquina subió algo antes (caso de dos compus): traerlo y reintentar una vez.
      if (!/fetch first|non-fast-forward|rejected/i.test(String(first.stderr || first.message))) throw first;
      const branch = git(top, ['rev-parse', '--abbrev-ref', 'HEAD']);
      try {
        git(top, ['pull', '-q', '--rebase', '--autostash', 'origin', branch], { timeout: 60000 });
      } catch (e) {
        try { git(top, ['rebase', '--abort']); } catch { /* no había rebase en curso */ }
        out({ ok: true, committed: true, pushed: false, files: staged, skipped, reason: 'en GitHub hay cambios de otra compu que chocan con los tuyos; quedó guardado acá, hay que juntarlos a mano' });
      }
      push();
    }
    out({ ok: true, committed: true, pushed: true, files: staged, skipped });
  } catch (e) {
    const err = String(e.stderr || e.message || '').split('\n').filter(Boolean).slice(-2).join(' ');
    out({ ok: true, committed: true, pushed: false, files: staged, skipped, reason: `quedó guardado en tu máquina pero no se pudo subir: ${err}` });
  }
}

if (isMainModule(import.meta.url)) main();
