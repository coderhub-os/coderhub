// lib/coderhub-metas.mjs — CoderHub OS (D25): the goals table,
// mentoria/avances/metas.csv. Pure: no disk, no git.
//
// Only the client's OS writes it, but people open it: GitHub renders it as a
// table and Excel saves it with a BOM, `;`, CRLF, local dates or Windows-1252.
// A table that cannot be read with certainty throws, so it is never rewritten
// over the client's data.

export const COLUMNAS = ['id', 'meta', 'sesion', 'estado', 'fecha', 'evidencia'];
export const ESTADOS = ['hecha', 'pendiente'];
export const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// A cell starting with one of these runs as a formula in a spreadsheet.
const FORMULA_RE = /^'*[=+\-@\t\r]/;
const escapeCell = (v) => (FORMULA_RE.test(v) ? `'${v}` : v);
const unescapeCell = (v) => (v.startsWith("'") && FORMULA_RE.test(v) ? v.slice(1) : v);

function decode(input) {
  if (typeof input === 'string') return input;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(input);
  } catch {
    return new TextDecoder('windows-1252').decode(input);
  }
}

/** RFC 4180 rows of `text` split by `sep`. */
function rows(text, sep) {
  const out = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (quoted) throw new Error('hay una comilla sin cerrar');
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  return out;
}

/** `28/12/2026` (what Excel writes in es-AR) back to `2026-12-28`. */
function isoDate(v) {
  const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v;
}

/**
 * @param {string|Uint8Array} input - the file's content.
 * @returns {{columnas: string[], filas: Record<string, string>[]}}
 */
export function parseTabla(input) {
  let text = decode(input).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  let sep = null;
  const hint = text.match(/^sep=(.)\n/i);
  if (hint) { sep = hint[1]; text = text.slice(hint[0].length); }
  const first = text.split('\n', 1)[0];
  sep ??= [';', '\t'].find((s) => first.includes(s) && !first.includes(',')) ?? ',';
  const [header = [], ...body] = rows(text, sep);
  const names = header.map((h) => h.trim().toLowerCase());
  if (!names.includes('id') || !names.includes('estado')) throw new Error('faltan las columnas "id" y "estado"');
  const columnas = [...COLUMNAS, ...names.filter((n) => n && !COLUMNAS.includes(n))];

  const byId = new Map();
  body.forEach((cells, i) => {
    if (cells.every((c) => c.trim() === '')) return;
    const fila = Object.fromEntries(columnas.map((c) => [c, '']));
    names.forEach((n, j) => { if (n) fila[n] = unescapeCell(cells[j] ?? ''); });
    fila.id = fila.id.trim();
    fila.estado = fila.estado.trim().toLowerCase();
    fila.fecha = isoDate(fila.fecha.trim());
    if (!TASK_ID_RE.test(fila.id)) throw new Error(`fila ${i + 2}: id inválido ${JSON.stringify(fila.id.slice(0, 40))}`);
    if (!ESTADOS.includes(fila.estado)) throw new Error(`fila ${i + 2}: estado tiene que ser "hecha" o "pendiente"`);
    const previous = byId.get(fila.id);
    if (!previous || fila.fecha >= previous.fecha) byId.set(fila.id, fila);
  });
  return { columnas, filas: [...byId.values()] };
}

export function serializarTabla({ columnas = COLUMNAS, filas }) {
  const cell = (v) => {
    const s = escapeCell(String(v ?? ''));
    return /[",;\n\t\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columnas.join(','), ...filas.map((f) => columnas.map((c) => cell(f[c])).join(','))].join('\n') + '\n';
}

// What makes a row "changed": the text of a goal is refreshed from its session,
// so it does not count.
const same = (a, b) => !!a && !!b && a.estado === b.estado && a.fecha === b.fecha && a.evidencia === b.evidencia;

/**
 * Three-way merge by id, for two computers of the same client. The side that
 * changed a row against the base wins; when both did, the newest date, and on
 * the same day `preferOurs`.
 */
export function unirTablas(base, ours, theirs, preferOurs = true) {
  const map = (t) => new Map((t?.filas ?? []).map((f) => [f.id, f]));
  const [b, o, t] = [map(base), map(ours), map(theirs)];
  const filas = [...new Set([...o.keys(), ...t.keys()])].map((id) => {
    const [mine, other, was] = [o.get(id), t.get(id), b.get(id)];
    if (!mine) return other;
    if (!other || same(mine, other) || same(other, was)) return mine;
    if (same(mine, was)) return other;
    if (mine.fecha !== other.fecha) return mine.fecha > other.fecha ? mine : other;
    return preferOurs ? mine : other;
  });
  return { columnas: [...new Set([...ours.columnas, ...theirs.columnas])], filas };
}
