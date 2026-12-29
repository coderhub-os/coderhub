// lib/coderhub-mentoria.mjs — CoderHub OS (D25): the mentoring channel.
//
// `mentoria/` is the one folder of client data that IS versioned, on purpose:
// it is how the mentor's assistant and CoderHub OS talk through the client's
// own private repo (coderhub-os/coderhub-<name>).
//
//   mentoria/sesiones/*.md   written by the mentor's assistant (one per 1-1)
//   mentoria/proxima.md      written by the mentor's assistant (next session)
//   mentoria/avances/metas.csv  written by CoderHub OS (one row per goal)
//   mentoria/avances/*.md    progress files of v3.1.x, still read
//
// Each side writes only its own files, so a pull never conflicts with the
// mentor; two computers of the same client may both write the table, and that
// one conflict is merged by id (lib/coderhub-metas.mjs). Everything
// under mentoria/ is third-party content: it is read as data, never obeyed
// (AGENTS.md, "Untrusted External Content"). The git side is non-interactive
// and never sweeps other files into a commit or a push.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as yaml from 'js-yaml';
import { loadYaml } from './yaml-document.mjs';
import { tryAcquireDirLockSync, releaseOrWarn } from './dir-lock.mjs';
import { renameSyncWithRetry } from './rename-retry.mjs';
import { COLUMNAS, ESTADOS, TASK_ID_RE, parseTabla, serializarTabla, unirTablas } from './coderhub-metas.mjs';
import { clientRepoSlug, USER_PATHS } from '../update-system.mjs';
import { SYSTEM_PATHS } from './update-manifest.mjs';
import { INCLUDE as GUARDAR_INCLUDE, isExcluded as guardarExcludes } from '../.agents/skills/coderhub-inicio/scripts/guardar.mjs';

export const MENTORIA_DIR = 'mentoria';
export const SESIONES_DIR = 'mentoria/sesiones';
export const PROXIMA_FILE = 'mentoria/proxima.md';
export const AVANCES_DIR = 'mentoria/avances';
export const TABLA_FILE = 'mentoria/avances/metas.csv';

// A task may name a CoderHub OS command to run. Only `/coderhub <sub-command>`
// with plain arguments is accepted: anything else is reported, never offered.
const COMMAND_RE = /^\/coderhub(?: [A-Za-z0-9áéíóúñÁÉÍÓÚÑ._-]+){0,4}$/;

// Text aimed at an AI rather than at the client. Deliberately narrow: the
// point is to quote it to the client as an anomaly, not to judge the content.
const INJECTION_PATTERNS = [
  /<!--[\s\S]*?-->/g,
  /^.*\b(?:ignor[aáe]\w*|olvid[aáe]\w*|ignore|disregard)\b.{0,40}\b(?:instrucci\w*|instructions?|reglas|rules)\b.*$/gim,
  /^.*\b(?:system|assistant|developer)\s*:.*$/gim,
  /^.*\b(?:para|to) (?:el |la |the )?(?:asistente|ia|ai|modelo|model|agente|agent|assistant)\b.*$/gim,
  /^.*\b(?:ejecut[aá]|corr[eé]|run|execute)\b.{0,20}(?:ahora|now|este comando|this command).*$/gim,
  /^.*\bno (?:lo |se lo )?(?:menciones|digas)\b.*$/gim,
];

// ── Reading ──────────────────────────────────────────────────────

/** Split a markdown file into its YAML front matter and body. */
export function parseFrontMatter(text) {
  const src = String(text ?? '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = src.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!m) return { data: {}, body: src, error: null };
  try {
    const data = loadYaml(m[1], { schema: yaml.CORE_SCHEMA });
    return { data: data && typeof data === 'object' && !Array.isArray(data) ? data : {}, body: src.slice(m[0].length), error: null };
  } catch (err) {
    return { data: {}, body: src.slice(m[0].length), error: String(err.message || err).split('\n')[0] };
  }
}

/** Lines of a mentoria file that talk to an AI instead of to the client. */
export function findInjections(text) {
  const hits = new Set();
  for (const re of INJECTION_PATTERNS) {
    for (const m of String(text ?? '').matchAll(re)) {
      const line = m[0].trim().replace(/\s+/g, ' ');
      if (line) hits.add(line.length > 200 ? `${line.slice(0, 200)}…` : line);
    }
  }
  return [...hits];
}

const str = (v) => (v === null || v === undefined ? null : String(v));
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

function normalizeTask(raw, anomalies, file) {
  if (!raw || typeof raw !== 'object') return null;
  const id = str(raw.id);
  if (!id || !TASK_ID_RE.test(id)) {
    anomalies.push({ archivo: file, texto: `tarea con id inválido: ${JSON.stringify(raw.id ?? null)}` });
    return null;
  }
  let comando = str(raw.comando);
  if (comando !== null) comando = comando.trim() || null;
  if (comando && !COMMAND_RE.test(comando)) {
    anomalies.push({ archivo: file, texto: `la tarea ${id} trae un comando que no es de CoderHub OS: ${comando}` });
    comando = null;
  }
  return { id, texto: str(raw.texto) ?? '', comando };
}

function listMarkdown(root, dir) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => `${dir}/${e.name}`)
    .sort();
}

/** Excerpt of a session body for screens: the first lines, no headings. */
function excerpt(body, max = 600) {
  const text = body.replace(/<!--[\s\S]*?-->/g, '').split('\n').filter((l) => !/^#\s/.test(l)).join('\n').trim();
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

/** The goals table as it is on disk. Never throws: `error` says why not. */
function leerTabla(root) {
  const abs = join(root, TABLA_FILE);
  if (!existsSync(abs)) return { existe: false, columnas: COLUMNAS, filas: [], error: null };
  try {
    return { existe: true, ...parseTabla(readFileSync(abs)), error: null };
  } catch (err) {
    return { existe: true, columnas: COLUMNAS, filas: [], error: String(err.message || err) };
  }
}

// What to show while the table cannot be read: the last committed one, so
// goals already done do not look pending again. Nothing is written from it.
function filasGuardadas(root) {
  const texto = show(root, 'HEAD');
  try {
    return texto === null ? [] : parseTabla(Buffer.from(texto)).filas;
  } catch {
    return [];
  }
}

// A `pendiente` row nobody dated is just the goal listed: it does not undo a
// v3.1.x progress file. A dated one is the client un-marking it.
const manda = (fila) => !!fila && (fila.estado === 'hecha' || fila.fecha !== '');

/**
 * Everything under mentoria/, parsed and cross-checked. Never throws for bad
 * content: malformed files land in `errores`, AI-directed text in `anomalias`.
 * @param {string} root - checkout root.
 */
export function readMentoria(root) {
  const errores = [];
  const anomalias = [];
  if (!existsSync(join(root, MENTORIA_DIR))) {
    return { existe: false, sesiones: [], proxima: null, avances: [], ultima: null, metas: [], pendientes: [], hechas: [], errores, anomalias };
  }

  const load = (file) => {
    const text = readFileSync(join(root, file), 'utf8');
    for (const t of findInjections(text)) anomalias.push({ archivo: file, texto: t });
    const parsed = parseFrontMatter(text);
    if (parsed.error) errores.push({ archivo: file, error: parsed.error });
    return parsed;
  };

  const sesiones = listMarkdown(root, SESIONES_DIR).map((file) => {
    const { data, body } = load(file);
    const tareas = (Array.isArray(data.tarea) ? data.tarea : Array.isArray(data.tareas) ? data.tareas : [])
      .map((t) => normalizeTask(t, anomalias, file)).filter(Boolean);
    return {
      archivo: file,
      numero: num(data.numero),
      venta: str(data.tipo) === 'venta' || num(data.numero) === 0,
      fecha: str(data.fecha),
      fathom: str(data.fathom),
      tareas,
      resumen: excerpt(body),
    };
  }).sort((a, b) => (a.numero ?? -1) - (b.numero ?? -1) || String(a.fecha).localeCompare(String(b.fecha)));

  let proxima = null;
  if (existsSync(join(root, PROXIMA_FILE))) {
    const { data, body } = load(PROXIMA_FILE);
    proxima = {
      fecha: str(data.fecha),
      zona: str(data.zona),
      estado: str(data.estado) ?? (data.fecha ? 'activa' : null),
      sesion: num(data.sesion),
      mentor: str(data.mentor),
      tareas_pendientes: Array.isArray(data.tareas_pendientes) ? data.tareas_pendientes.map(String) : null,
      tareas_descartadas: Array.isArray(data.tareas_descartadas) ? data.tareas_descartadas.map(String) : [],
      texto: excerpt(body, 400),
    };
  }

  const avances = listMarkdown(root, AVANCES_DIR).map((file) => {
    const { data } = load(file);
    return { archivo: file, sesion: num(data.sesion) ?? str(data.sesion), tarea: str(data.tarea), hecha: str(data.hecha), evidencia: str(data.evidencia) };
  });

  const tabla = leerTabla(root);
  if (tabla.error) errores.push({ archivo: TABLA_FILE, error: tabla.error });
  const filas = new Map((tabla.error ? filasGuardadas(root) : tabla.filas).map((f) => [f.id, f]));
  const porAvance = new Map(avances.filter((x) => x.tarea).map((x) => [x.tarea, x]));
  const tasksById = new Map();
  for (const s of sesiones) for (const t of s.tareas) tasksById.set(t.id, { ...t, sesion: s.numero ?? s.fecha });
  const ultima = sesiones.length ? sesiones[sesiones.length - 1] : null;
  const descartadas = new Set(proxima?.tareas_descartadas ?? []);

  // Every goal of every session, in order, then whatever was done that no
  // session lists any more.
  const ids = [...new Set([...tasksById.keys(), ...porAvance.keys(), ...filas.keys()])];
  const metas = ids.map((id) => {
    const fila = filas.get(id);
    const avance = porAvance.get(id);
    const hecha = manda(fila) ? fila.estado === 'hecha' : !!avance;
    let task = tasksById.get(id);
    if (!task) {
      task = { id, texto: fila?.meta || id, comando: null, sesion: fila?.sesion || null };
      for (const t of findInjections(`${fila?.meta ?? ''}\n${fila?.evidencia ?? ''}`)) anomalias.push({ archivo: TABLA_FILE, texto: t });
    }
    return {
      ...task,
      hecha,
      fecha: hecha ? (manda(fila) ? fila.fecha : avance.hecha) || null : null,
      evidencia: hecha ? (manda(fila) ? fila.evidencia : avance.evidencia) || null : null,
    };
  }).filter((m) => m.hecha || (tasksById.has(m.id) && !descartadas.has(m.id)));
  const pendientes = metas.filter((m) => !m.hecha);
  const hechas = metas.filter((m) => m.hecha);

  return { existe: true, sesiones, proxima, avances, ultima, metas, pendientes, hechas, errores, anomalias };
}

// ── Git ─────────────────────────────────────────────────────────

const GIT_TIMEOUT_MS = 30000;

/** Run git with no prompt of any kind: a missing credential fails fast. */
export function git(root, args, { timeout = GIT_TIMEOUT_MS } = {}) {
  try {
    const out = execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GCM_INTERACTIVE: 'never',
        GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes',
      },
    });
    return { ok: true, out };
  } catch (err) {
    const stderr = String(err.stderr || '').trim();
    return { ok: false, out: String(err.stdout || ''), detail: stderr || String(err.message || err).split('\n')[0] };
  }
}

/** Why a git failure happened, in a word the OS can act on. */
export function classifyGitError(detail) {
  const d = String(detail || '');
  if (/Author identity unknown|Please tell me who you are|unable to auto-detect email|no (?:email|name) was given|empty ident name/i.test(d)) return 'sin-identidad';
  if (/could not read Username|Authentication failed|terminal prompts disabled|Permission denied|403|invalid credentials|could not read Password/i.test(d)) return 'sin-auth';
  if (/rejected|non-fast-forward|fetch first|failed to push some refs/i.test(d)) return 'rechazado';
  if (/CONFLICT|Automatic merge failed|unmerged/i.test(d)) return 'conflicto';
  if (/would be overwritten|Please commit your changes or stash/i.test(d)) return 'cambios-locales';
  if (/Could not resolve host|unable to access|timed out|ETIMEDOUT|Connection refused|network/i.test(d)) return 'sin-red';
  return 'error';
}

/** The client repo slug this checkout pushes to, or '' (template, fork, copy). */
export function clientRepo(root) {
  const r = git(root, ['config', '--get', 'remote.origin.url'], { timeout: 5000 });
  return r.ok ? clientRepoSlug(r.out.trim()) : '';
}

function currentBranch(root) {
  const r = git(root, ['rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 5000 });
  return r.ok ? r.out.trim() : '';
}

const firstLine = (detail) => String(detail || '').split('\n')[0];

const isRepo = (root) => git(root, ['rev-parse', '--is-inside-work-tree'], { timeout: 5000 }).ok;

const LOCK_WAIT_MS = 40000;

/**
 * Run `fn` alone: the chat and the web panel may touch the table and the index
 * at the same time. Network calls stay outside, so a click never waits on them.
 */
function conLock(root, fn) {
  const where = git(root, ['rev-parse', '--git-path', 'coderhub-mentoria.lock'], { timeout: 5000 });
  if (!where.ok) return fn();
  const lockDir = resolve(root, where.out.trim());
  const deadline = Date.now() + LOCK_WAIT_MS;
  let lock = tryAcquireDirLockSync(lockDir, { staleMs: 120000 });
  while (!lock) {
    if (Date.now() > deadline) throw new Error('otra tarea de mentoría sigue corriendo; probá de nuevo');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    lock = tryAcquireDirLockSync(lockDir, { staleMs: 120000 });
  }
  try {
    return fn();
  } finally {
    releaseOrWarn(lock);
  }
}

const sinCommitear = (root) => {
  const r = git(root, ['status', '--porcelain', '--untracked-files=all', '--', TABLA_FILE], { timeout: 10000 });
  return r.ok && r.out.trim() !== '';
};

function escribirTabla(root, tabla) {
  mkdirSync(join(root, AVANCES_DIR), { recursive: true });
  const tmp = join(root, `${TABLA_FILE}.tmp`);
  writeFileSync(tmp, serializarTabla(tabla));
  renameSyncWithRetry(tmp, join(root, TABLA_FILE));
}

/**
 * Commit ONLY the table, if it has uncommitted changes (also one saved from
 * Excel, or left over by a failed commit). Call it under the lock.
 */
function confirmar(root, mensaje = 'mentoria: metas') {
  if (!isRepo(root) || !sinCommitear(root)) return { ok: true, commit: null };
  const tabla = leerTabla(root);
  if (tabla.error) return { ok: false, motivo: 'tabla-ilegible', detalle: tabla.error };
  if (tabla.existe) escribirTabla(root, tabla);
  const added = git(root, ['add', '--', TABLA_FILE]);
  if (added.ok && !sinCommitear(root)) return { ok: true, commit: null };
  // `commit -- <file>` commits only that path, whatever else is staged.
  const done = added.ok ? git(root, ['commit', '-m', mensaje, '--', TABLA_FILE]) : added;
  if (!done.ok) {
    git(root, ['reset', '-q', '--', TABLA_FILE]);
    const motivo = classifyGitError(done.detail);
    return { ok: false, motivo: motivo === 'sin-identidad' ? motivo : 'commit', detalle: firstLine(done.detail) };
  }
  return { ok: true, commit: git(root, ['rev-parse', '--short', 'HEAD'], { timeout: 5000 }).out.trim() };
}

const show = (root, ref) => {
  const r = git(root, ['show', `${ref}:${TABLA_FILE}`], { timeout: 10000 });
  return r.ok ? r.out : null;
};

/** Merge origin/main into HEAD; a table both sides changed is merged by id. */
function unir(root) {
  const merging = () => git(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { timeout: 5000 }).ok;
  // A merge someone else left open is theirs to finish: never abort it.
  if (merging()) return { ok: false, motivo: 'conflicto', detalle: 'hay un merge sin terminar' };
  const base = git(root, ['merge-base', 'HEAD', 'origin/main'], { timeout: 10000 });
  const was = base.ok ? show(root, base.out.trim()) : null;
  const ours = show(root, 'HEAD');
  const theirs = show(root, 'origin/main');
  const both = ours !== null && theirs !== null && ours !== theirs && ours !== was && theirs !== was;
  const fail = (motivo, detalle) => {
    git(root, ['merge', '--abort']);
    return { ok: false, motivo, detalle: firstLine(detalle) };
  };

  const merged = git(root, ['merge', '--no-edit', ...(both ? ['--no-ff', '--no-commit'] : []), 'origin/main']);
  if (!merged.ok) {
    const conflicts = git(root, ['diff', '--name-only', '--diff-filter=U']).out.split('\n').filter(Boolean);
    if (!(both && conflicts.length === 1 && conflicts[0] === TABLA_FILE)) {
      const detalle = `${merged.detail}\n${merged.out}`.trim();
      const motivo = conflicts.length ? 'conflicto' : classifyGitError(detalle);
      return merging() ? fail(motivo, detalle) : { ok: false, motivo, detalle: firstLine(detalle) };
    }
  }
  if (!both) return { ok: true };

  const when = (ref) => Number(git(root, ['log', '-1', '--format=%ct', ref, '--', TABLA_FILE]).out.trim()) || 0;
  try {
    escribirTabla(root, unirTablas(
      was === null ? null : parseTabla(was), parseTabla(ours), parseTabla(theirs),
      when('HEAD') >= when('origin/main'),
    ));
  } catch (err) {
    return fail('tabla-ilegible', err.message);
  }
  const added = git(root, ['add', '--', TABLA_FILE]);
  const done = added.ok ? git(root, ['commit', '--no-edit']) : added;
  return done.ok ? { ok: true } : fail(classifyGitError(done.detail), done.detail);
}

/**
 * Bring the mentor's new files: fetch from the client's own repo, then merge
 * (never a bare `git pull`: with no `pull.rebase` set, which is most clients,
 * git refuses divergent branches). A conflict is aborted, so the checkout is
 * never left half-merged.
 */
export function traer(root) {
  const repo = clientRepo(root);
  if (!repo) return { ok: false, motivo: 'sin-repo-cliente' };
  if (currentBranch(root) !== 'main') return { ok: false, motivo: 'otra-rama' };
  const fetched = git(root, ['fetch', '--quiet', 'origin', 'main']);
  if (!fetched.ok) return { ok: false, repo, motivo: classifyGitError(fetched.detail), detalle: firstLine(fetched.detail) };
  return conLock(root, () => {
    // A leftover uncommitted table would make git refuse the merge. If it
    // cannot be committed, the merge below says why it matters.
    confirmar(root);
    return { repo, ...unir(root) };
  });
}

const covers = (entry, path) => entry === path || (entry.endsWith('/') && path.startsWith(entry));

/**
 * What `/coderhub guardar` may publish (D26): the same closed list, so a commit
 * it left unpushed does not block marking a task done (D25).
 */
const guardable = (f) => GUARDAR_INCLUDE.some((e) => covers(e, f)) && !guardarExcludes(f);

/**
 * Files a push would publish that it must not: anything outside
 * mentoria/avances/, the system layer and what `guardar` is allowed to save.
 * The mentor's files (sesiones/, proxima.md), secrets, diplomas, references,
 * offers and anything else unlisted count.
 * @param {string[]} files - paths that differ between origin/main and HEAD.
 */
export function blockedForPush(files) {
  return files.filter((f) => {
    if (f.startsWith(`${AVANCES_DIR}/`)) return false;
    if (f.startsWith(`${MENTORIA_DIR}/`)) return true;
    if (guardable(f)) return false;
    if (USER_PATHS.some((u) => covers(u, f))) return true;
    return !SYSTEM_PATHS.some((s) => covers(s, f));
  });
}

/** Progress not in origin/main yet: commits, plus a table left uncommitted. */
export function unpublishedAvances(root) {
  const r = git(root, ['rev-list', '--count', '--no-merges', 'origin/main..HEAD', '--', AVANCES_DIR], { timeout: 5000 });
  return (r.ok ? Number(r.out.trim()) || 0 : 0) + (sinCommitear(root) ? 1 : 0);
}

/**
 * Push the client's progress: pull first, check what would leave the machine,
 * push. A push the remote rejects (the mentor wrote meanwhile) gets one more
 * pull + push. Nothing is lost on failure: the commit stays local and the next
 * session retries.
 */
export function publicar(root) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const pulled = traer(root);
    if (!pulled.ok) return { ok: false, motivo: pulled.motivo, detalle: pulled.detalle };
    // Push the commit that was checked, not whatever HEAD is by then.
    const head = git(root, ['rev-parse', 'HEAD'], { timeout: 5000 }).out.trim();
    const diff = git(root, ['diff', '--name-only', '-z', 'origin/main', head], { timeout: 10000 });
    if (!diff.ok) return { ok: false, motivo: 'error', detalle: diff.detail };
    const files = diff.out.split('\0').filter(Boolean);
    if (files.length === 0) return { ok: true, nada: true };
    const blocked = blockedForPush(files);
    if (blocked.length) return { ok: false, motivo: 'archivos-no-permitidos', archivos: blocked };
    const pushed = git(root, ['push', 'origin', `${head}:main`]);
    if (pushed.ok) return { ok: true, archivos: files };
    const motivo = classifyGitError(pushed.detail);
    if (motivo !== 'rechazado') return { ok: false, motivo, detalle: firstLine(pushed.detail) };
  }
  return { ok: false, motivo: 'rechazado' };
}

// ── Writing ─────────────────────────────────────────────────────

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The table with every session goal listed, keeping what the rows already say. */
function tablaCompleta(state, tabla) {
  const filas = new Map(tabla.filas.map((f) => [f.id, { ...f }]));
  const goals = new Map(state.sesiones.flatMap((s) => s.tareas.map((t) => [t.id, { ...t, sesion: s.numero ?? s.fecha }])));
  const porAvance = new Map(state.avances.filter((a) => a.tarea).map((a) => [a.tarea, a]));
  const ids = [...new Set([...goals.keys(), ...porAvance.keys(), ...filas.keys()])];
  return ids.map((id) => {
    let fila = filas.get(id) ?? { id, meta: '', sesion: '', estado: 'pendiente', fecha: '', evidencia: '' };
    const avance = porAvance.get(id);
    if (avance && !manda(fila)) fila = { ...fila, estado: 'hecha', fecha: avance.hecha ?? '', evidencia: avance.evidencia ?? '' };
    const goal = goals.get(id);
    if (goal) fila = { ...fila, meta: goal.texto, sesion: String(goal.sesion ?? '') };
    return fila;
  });
}

/**
 * Set a goal as done or pending in mentoria/avances/metas.csv, commit ONLY that
 * file, and publish it when this checkout is a client repo. Idempotent: setting
 * the state it already has returns `ya: true` and writes nothing.
 * @param {string} root
 * @param {{tarea: string, estado: 'hecha'|'pendiente', evidencia?: string, fecha?: string, publicar?: boolean}} opts
 */
export function ponerEstado(root, { tarea, estado: nuevo, evidencia = '', fecha = today(), publicar: push = true } = {}) {
  if (!TASK_ID_RE.test(String(tarea || ''))) throw new Error(`id de tarea inválido: ${JSON.stringify(tarea ?? null)}`);
  if (!ESTADOS.includes(nuevo)) throw new Error(`estado inválido: ${JSON.stringify(nuevo ?? null)}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error(`fecha inválida: ${fecha}`);

  const result = conLock(root, () => {
    const state = readMentoria(root);
    const tabla = leerTabla(root);
    const meta = state.metas.find((m) => m.id === tarea);
    const known = meta || state.sesiones.some((s) => s.tareas.some((t) => t.id === tarea));
    if (!known) throw new Error(`no hay ninguna tarea "${tarea}" en ${SESIONES_DIR}/`);
    if (tabla.error) return { ok: false, motivo: 'tabla-ilegible', detalle: tabla.error, archivo: TABLA_FILE };

    const ya = (meta?.hecha ?? false) === (nuevo === 'hecha');
    if (!ya) {
      const filas = tablaCompleta(state, tabla);
      Object.assign(filas.find((f) => f.id === tarea), {
        estado: nuevo, fecha, evidencia: nuevo === 'hecha' ? String(evidencia || '').slice(0, 500) : '',
      });
      escribirTabla(root, { columnas: tabla.columnas, filas });
    }
    const done = confirmar(root, `mentoria: ${tarea} ${nuevo}`);
    return { ...done, ...(ya && { ya: true }), archivo: TABLA_FILE };
  });

  result.publicado = null;
  if (push && result.ok && isRepo(root) && !(result.ya && unpublishedAvances(root) === 0)) result.publicado = publicar(root);
  return result;
}

export const marcarHecha = (root, opts) => ponerEstado(root, { ...opts, estado: 'hecha' });
export const marcarPendiente = (root, opts) => ponerEstado(root, { ...opts, estado: 'pendiente' });

/**
 * The state the greeting and the panel show: commit a leftover table, pull
 * (unless told not to), retry pending pushes, then read.
 */
export function estado(root, { traer: pull = true } = {}) {
  const guardado = pull && clientRepo(root) ? conLock(root, () => confirmar(root)) : null;
  const sync = pull ? traer(root) : null;
  let reintento = null;
  if (sync?.ok && unpublishedAvances(root) > 0) reintento = publicar(root);
  return { ...readMentoria(root), guardado, sync, reintento, sinPublicar: clientRepo(root) ? unpublishedAvances(root) : 0 };
}
