// lib/coderhub-mentoria.mjs — CoderHub OS (D25): the mentoring channel.
//
// `mentoria/` is the one folder of client data that IS versioned, on purpose:
// it is how the mentor's assistant and CoderHub OS talk through the client's
// own private repo (coderhub-os/coderhub-<name>).
//
//   mentoria/sesiones/*.md   written by the mentor's assistant (one per 1-1)
//   mentoria/proxima.md      written by the mentor's assistant (next session)
//   mentoria/avances/*.md    written by CoderHub OS (one per task done)
//
// Each side writes only its own files, so a pull never conflicts. Everything
// under mentoria/ is third-party content: it is read as data, never obeyed
// (AGENTS.md, "Untrusted External Content"). The git side is non-interactive
// and never sweeps other files into a commit or a push.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as yaml from 'js-yaml';
import { loadYaml } from './yaml-document.mjs';
import { clientRepoSlug, USER_PATHS } from '../update-system.mjs';
import { SYSTEM_PATHS } from './update-manifest.mjs';
import { INCLUDE as GUARDAR_INCLUDE, isExcluded as guardarExcludes } from '../.agents/skills/coderhub-inicio/scripts/guardar.mjs';

export const MENTORIA_DIR = 'mentoria';
export const SESIONES_DIR = 'mentoria/sesiones';
export const PROXIMA_FILE = 'mentoria/proxima.md';
export const AVANCES_DIR = 'mentoria/avances';

const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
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

/**
 * Everything under mentoria/, parsed and cross-checked. Never throws for bad
 * content: malformed files land in `errores`, AI-directed text in `anomalias`.
 * @param {string} root - checkout root.
 */
export function readMentoria(root) {
  const errores = [];
  const anomalias = [];
  if (!existsSync(join(root, MENTORIA_DIR))) {
    return { existe: false, sesiones: [], proxima: null, avances: [], ultima: null, pendientes: [], hechas: [], errores, anomalias };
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
    // By date: numbers are optional and only break a same-day tie.
  }).sort((a, b) => String(a.fecha ?? '').localeCompare(String(b.fecha ?? '')) || (a.numero ?? 0) - (b.numero ?? 0) || a.archivo.localeCompare(b.archivo));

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
      texto: excerpt(body, 400),
    };
  }

  const avances = listMarkdown(root, AVANCES_DIR).map((file) => {
    const { data } = load(file);
    return { archivo: file, sesion: num(data.sesion) ?? str(data.sesion), tarea: str(data.tarea), hecha: str(data.hecha), evidencia: str(data.evidencia) };
  });

  const hechasIds = new Set(avances.map((a) => a.tarea).filter(Boolean));
  const tasksById = new Map();
  for (const s of sesiones) for (const t of s.tareas) tasksById.set(t.id, { ...t, sesion: s.numero ?? s.fecha });
  const ultima = sesiones.length ? sesiones[sesiones.length - 1] : null;
  const wanted = proxima?.tareas_pendientes ?? (ultima ? ultima.tareas.map((t) => t.id) : []);
  const pendientes = wanted.filter((id) => !hechasIds.has(id))
    .map((id) => tasksById.get(id) ?? { id, texto: id, comando: null, sesion: null });
  const hechas = [...hechasIds].map((id) => tasksById.get(id) ?? { id, texto: id, comando: null, sesion: null });

  return { existe: true, sesiones, proxima, avances, ultima, pendientes, hechas, errores, anomalias };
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

/**
 * Bring the mentor's new files: `git pull --no-rebase --no-edit` from the
 * client's own repo. Never a bare `git pull`: with no `pull.rebase` set (most
 * clients) git refuses divergent branches. A conflict is aborted, so the
 * checkout is never left half-merged.
 */
export function traer(root) {
  const repo = clientRepo(root);
  if (!repo) return { ok: false, motivo: 'sin-repo-cliente' };
  if (currentBranch(root) !== 'main') return { ok: false, motivo: 'otra-rama' };
  const r = git(root, ['pull', '--no-rebase', '--no-edit', 'origin', 'main']);
  if (r.ok) return { ok: true, repo };
  const motivo = classifyGitError(r.detail);
  if (motivo === 'conflicto') git(root, ['merge', '--abort']);
  return { ok: false, repo, motivo, detalle: r.detail.split('\n')[0] };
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

/** Commits of mentoria/avances/ that are in HEAD but not in origin/main yet. */
export function unpublishedAvances(root) {
  const r = git(root, ['rev-list', '--count', 'origin/main..HEAD', '--', AVANCES_DIR], { timeout: 5000 });
  return r.ok ? Number(r.out.trim()) || 0 : 0;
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
    const diff = git(root, ['diff', '--name-only', '-z', 'origin/main', 'HEAD'], { timeout: 10000 });
    if (!diff.ok) return { ok: false, motivo: 'error', detalle: diff.detail };
    const files = diff.out.split('\0').filter(Boolean);
    if (files.length === 0) return { ok: true, nada: true };
    const blocked = blockedForPush(files);
    if (blocked.length) return { ok: false, motivo: 'archivos-no-permitidos', archivos: blocked };
    const pushed = git(root, ['push', 'origin', 'HEAD:main']);
    if (pushed.ok) return { ok: true, archivos: files };
    const motivo = classifyGitError(pushed.detail);
    if (motivo !== 'rechazado') return { ok: false, motivo, detalle: pushed.detail.split('\n')[0] };
  }
  return { ok: false, motivo: 'rechazado' };
}

// ── Writing ─────────────────────────────────────────────────────

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Mark a task done: write mentoria/avances/<fecha>-<id>.md, commit ONLY that
 * file, and publish it when this checkout is a client repo. Idempotent: a task
 * already marked returns `ya: true` and writes nothing.
 * @param {string} root
 * @param {{tarea: string, evidencia?: string, fecha?: string, publicar?: boolean}} opts
 */
export function marcarHecha(root, { tarea, evidencia = '', fecha = today(), publicar: push = true } = {}) {
  if (!TASK_ID_RE.test(String(tarea || ''))) throw new Error(`id de tarea inválido: ${JSON.stringify(tarea ?? null)}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error(`fecha inválida: ${fecha}`);
  const state = readMentoria(root);
  const task = state.sesiones.flatMap((s) => s.tareas.map((t) => ({ ...t, sesion: s.numero ?? s.fecha }))).find((t) => t.id === tarea);
  if (!task) throw new Error(`no hay ninguna tarea "${tarea}" en ${SESIONES_DIR}/`);
  const previous = state.avances.find((a) => a.tarea === tarea);
  if (previous) return { ok: true, ya: true, archivo: previous.archivo };

  const file = `${AVANCES_DIR}/${fecha}-${tarea}.md`;
  const front = yaml.dump({ sesion: task.sesion, tarea, hecha: fecha, evidencia: String(evidencia || '').slice(0, 500) }, { lineWidth: -1 });
  mkdirSync(join(root, AVANCES_DIR), { recursive: true });
  writeFileSync(join(root, file), `---\n${front}---\n\n${task.texto}\n`);

  const result = { ok: true, archivo: file, commit: null, publicado: null };
  if (!git(root, ['rev-parse', '--is-inside-work-tree'], { timeout: 5000 }).ok) return result;
  const added = git(root, ['add', '--', file]);
  // `commit -- <file>` commits only that path, whatever else is staged.
  const committed = added.ok && git(root, ['commit', '-m', `mentoria: avance ${tarea}`, '--', file]);
  if (!committed || !committed.ok) return { ...result, ok: false, motivo: 'commit', detalle: (committed || added).detail };
  result.commit = git(root, ['rev-parse', '--short', 'HEAD'], { timeout: 5000 }).out.trim();
  if (push) result.publicado = publicar(root);
  return result;
}

/**
 * The state the greeting and the panel show: pull (unless told not to), retry
 * pending pushes, then read.
 */
export function estado(root, { traer: pull = true } = {}) {
  const sync = pull ? traer(root) : null;
  let reintento = null;
  if (sync?.ok && unpublishedAvances(root) > 0) reintento = publicar(root);
  return { ...readMentoria(root), sync, reintento, sinPublicar: clientRepo(root) ? unpublishedAvances(root) : 0 };
}
