// coderhub (D25): optimistic goal checkboxes, and the same-origin guard on the
// route that changes them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { crearMetas } from "../../src/lib/mentoria-metas.mjs";
import { checkRequest } from "../../src/lib/origin-guard.mjs";

const data = (a, b) => ({ metas: [{ id: "a", texto: "A", hecha: a }, { id: "b", texto: "B", hecha: b }] });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((ok, no) => { resolve = ok; reject = no; });
  return { promise, resolve, reject };
};

function setup() {
  const calls = [];
  const subidas = [];
  let state;
  const metas = crearMetas({
    guardar: (id, hecha) => { const d = deferred(); calls.push({ id, hecha, d }); return d.promise; },
    subir: () => { const d = deferred(); subidas.push(d); return d.promise; },
    onChange: (s) => { state = s; },
    espera: 5,
  });
  const hechas = () => state.data.metas.map((m) => m.hecha);
  return { metas, calls, subidas, hechas, state: () => state };
}

test("a click shows at once, saves in order and publishes after the last one", async () => {
  const s = setup();
  await s.metas.traer(async () => data(false, false));
  s.metas.alternar("a");
  s.metas.alternar("b");
  assert.deepEqual(s.hechas(), [true, true]);
  await sleep(1);
  assert.equal(s.calls.length, 1, "the second save waits for the first");
  s.calls[0].d.resolve(data(true, false));
  await sleep(1);
  assert.deepEqual(s.hechas(), [true, true], "the unsaved click is still shown");
  s.calls[1].d.resolve(data(true, true));
  await sleep(20);
  assert.equal(s.subidas.length, 1);
});

test("a save that fails goes back and says so", async () => {
  const s = setup();
  await s.metas.traer(async () => data(false, false));
  const done = s.metas.alternar("a");
  assert.deepEqual(s.hechas(), [true, false]);
  await sleep(1);
  s.calls[0].d.reject(new Error("sin servidor"));
  await done;
  assert.deepEqual(s.hechas(), [false, false]);
  assert.match(s.state().error, /"A": sin servidor/);
  s.metas.detener();
});

test("clicking twice the same goal ends where the clicks say", async () => {
  const s = setup();
  await s.metas.traer(async () => data(false, false));
  s.metas.alternar("a");
  const done = s.metas.alternar("a");
  assert.deepEqual(s.hechas(), [false, false]);
  await sleep(1);
  s.calls[0].d.resolve(data(true, false));
  await sleep(1);
  assert.equal(s.calls[1].hecha, false);
  s.calls[1].d.resolve(data(false, false));
  await done;
  assert.deepEqual(s.hechas(), [false, false]);
  s.metas.detener();
});

test("a read that started before a click does not undo it", async () => {
  const s = setup();
  await s.metas.traer(async () => data(false, false));
  const old = deferred();
  const reading = s.metas.traer(() => old.promise);
  const done = s.metas.alternar("a");
  await sleep(1);
  s.calls[0].d.resolve(data(true, false));
  await done;
  old.resolve(data(false, false));
  await reading;
  assert.deepEqual(s.hechas(), [true, false]);
  s.metas.detener();
});

test("PATCH /api/mentoria is refused from another origin", () => {
  const host = "localhost:3000";
  assert.equal(checkRequest({ secFetchSite: "cross-site", origin: "https://example.invalid", host }).ok, false);
  assert.equal(checkRequest({ secFetchSite: null, origin: "https://example.invalid", host }).ok, false);
  assert.equal(checkRequest({ secFetchSite: "same-origin", origin: `http://${host}`, host }).ok, true);
});
