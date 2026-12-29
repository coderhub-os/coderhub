// coderhub (D25): the state behind the goal checkboxes. A click shows at once
// and is saved in order; if it cannot be saved it goes back and says why.
// Publishing (git pull + push) happens afterwards, never in the way of a click.

/**
 * @param {object} io
 * @param {(id: string, hecha: boolean) => Promise<object>} io.guardar - resolves with the new data, rejects if nothing was saved.
 * @param {() => Promise<object>} io.subir - pull + push; resolves with the new data.
 * @param {(state: {data: object|null, error: string|null, syncing: boolean}) => void} io.onChange
 * @param {number} [io.espera] - ms to wait after the last click before publishing.
 */
export function crearMetas({ guardar, subir, onChange, espera = 800 }) {
  let data = null;
  let error = null;
  let syncing = 0;
  let pendientes = 0;
  let version = 0;
  let timer = null;
  let cola = Promise.resolve();
  const clicks = new Map(); // id -> { hecha, n }: clicked, not saved yet

  const vista = () => {
    if (!data?.metas || clicks.size === 0) return data;
    return { ...data, metas: data.metas.map((m) => (clicks.has(m.id) ? { ...m, hecha: clicks.get(m.id).hecha } : m)) };
  };
  const emit = () => onChange({ data: vista(), error, syncing: syncing > 0 });

  /** Apply a full read, unless a click made it stale meanwhile. */
  async function traer(leer) {
    const v = version;
    syncing++;
    emit();
    try {
      const next = await leer();
      if (v === version && pendientes === 0) data = next;
    } catch (err) {
      data ??= { error: err.message };
    } finally {
      syncing--;
      emit();
    }
  }

  const programarSubida = () => {
    clearTimeout(timer);
    timer = setTimeout(() => traer(subir), espera);
  };

  function alternar(id) {
    const meta = vista()?.metas?.find((m) => m.id === id);
    if (!meta) return cola;
    const hecha = !meta.hecha;
    const n = ++version;
    clicks.set(id, { hecha, n });
    pendientes++;
    error = null;
    clearTimeout(timer);
    emit();
    cola = cola.then(async () => {
      try {
        data = { ...data, ...(await guardar(id, hecha)) };
      } catch (err) {
        error = `No se pudo guardar "${meta.texto}": ${err.message}`;
      } finally {
        pendientes--;
        if (clicks.get(id)?.n === n) clicks.delete(id);
        emit();
        if (pendientes === 0) programarSubida();
      }
    });
    return cola;
  }

  return { alternar, traer, subir: () => traer(subir), detener: () => clearTimeout(timer) };
}
