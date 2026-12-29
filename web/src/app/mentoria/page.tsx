"use client";

// coderhub (D25): sessions with the mentor, the next one and the tasks. Read
// from mentoria/ through /api/mentoria. Everything shown here was written by
// the mentor's assistant: the summary renders markdown without
// images, links or HTML; the recording link only when https.
import ReactMarkdown from "react-markdown";
import { noMarkdownImages } from "@/lib/markdown-options.mjs";
import { useEffect, useState } from "react";
import { crearMetas } from "@/lib/mentoria-metas.mjs";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertTriangle, CalendarClock, CheckCircle2, Circle, ExternalLink, GraduationCap, Loader2, RefreshCw } from "lucide-react";

type Tarea = { id: string; texto: string; comando: string | null; sesion?: number | null };
type Meta = Tarea & { hecha: boolean };
type Sesion = { archivo: string; numero: number | null; venta?: boolean; fecha: string | null; fathom: string | null; tareas: Tarea[]; resumen: string };
type Proxima = { fecha: string | null; zona: string | null; estado: string | null; sesion: number | null; texto: string };
type Sync = { ok: boolean; motivo?: string } | null;
type Mentoria = {
  existe: boolean;
  sesiones: Sesion[];
  proxima: Proxima | null;
  metas: Meta[];
  anomalias: { archivo: string; texto: string }[];
  errores: { archivo: string; error: string }[];
  sync?: Sync;
  reintento?: Sync;
  guardado?: { ok: boolean; motivo?: string } | null;
  sinPublicar?: number;
  error?: string;
};

const SYNC_MOTIVOS: Record<string, string> = {
  "sin-auth": "git no tiene tus credenciales de GitHub (corré gh auth login y gh auth setup-git)",
  "sin-red": "no hay conexión con GitHub",
  "cambios-locales": "tenés cambios sin commitear que chocan con lo nuevo",
  conflicto: "hubo un conflicto y se deshizo el merge",
  "sin-identidad": "git no tiene tu nombre ni tu email (corré git config --global user.name y user.email)",
  "tabla-ilegible": "no puedo leer mentoria/avances/metas.csv",
  "archivos-no-permitidos": "hay cambios en archivos que no se pueden subir",
  rechazado: "GitHub rechazó el cambio",
};

function formatFecha(fecha: string | null): string {
  if (!fecha) return "sin fecha";
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(fecha);
  const d = dateOnly ? new Date(`${fecha}T12:00:00`) : new Date(fecha);
  if (Number.isNaN(d.getTime())) return fecha;
  return d.toLocaleString("es-AR", dateOnly
    ? { weekday: "long", day: "numeric", month: "long" }
    : { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

const safeLink = (url: string | null) => (url && /^https:\/\//.test(url) ? url : null);

async function api<T>(method: "GET" | "POST" | "PATCH", body?: object): Promise<T> {
  const res = await fetch("/api/mentoria", {
    method,
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  }).catch(() => {
    throw new Error("el panel no responde");
  });
  const json = await res.json().catch(() => ({ error: `error ${res.status}` }));
  if (!res.ok) throw new Error(json.error ?? `error ${res.status}`);
  return json;
}

export default function MentoriaPage() {
  const [state, setState] = useState<{ data: Mentoria | null; error: string | null; syncing: boolean }>({
    data: null,
    error: null,
    syncing: false,
  });
  const [metas] = useState(() =>
    crearMetas({
      guardar: (id: string, hecha: boolean) => api<Mentoria>("PATCH", { id, hecha }),
      subir: () => api<Mentoria>("POST"),
      onChange: (s: { data: object | null; error: string | null; syncing: boolean }) => setState(s as typeof state),
    }),
  );
  const { data, error, syncing } = state;

  useEffect(() => {
    metas.traer(() => api<Mentoria>("GET")).then(() => metas.subir());
  }, [metas]);

  const header = (
    <div className="flex items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Mentoría</h1>
        <p className="mt-1 text-sm text-muted">Tus sesiones 1-1, la próxima y las tareas que te quedan.</p>
      </div>
      <Button variant="outline" size="sm" onClick={() => metas.subir()} disabled={syncing}>
        {syncing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
        Traer novedades
      </Button>
    </div>
  );

  if (!data) {
    return (
      <div className="flex h-64 items-center justify-center text-muted">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (data.error || !data.existe) {
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        {header}
        <div className="flex flex-col items-center justify-center p-8 text-center">
          <div className="mb-4 rounded-full bg-surface-hover p-3 text-muted">
            <GraduationCap className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-medium text-foreground">{data.error ? "No pude leer la mentoría" : "Todavía no hay sesiones"}</h2>
          <p className="mt-1 max-w-md text-sm text-muted">
            {data.error ?? "Después de tu primera 1-1, tu mentora deja acá el resumen, la próxima sesión y las tareas."}
          </p>
        </div>
      </div>
    );
  }

  const sesiones = [...data.sesiones].reverse();
  const proxima = data.proxima;
  const total = data.metas.length;
  const hechas = data.metas.filter((m) => m.hecha).length;
  // The first reason that keeps the client's changes from reaching the mentor.
  const aviso = [data.guardado, data.sync, data.reintento].find((r) => r && !r.ok && r.motivo && SYNC_MOTIVOS[r.motivo]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {header}

      {aviso?.motivo && <p className="text-sm text-muted">No pude sincronizar: {SYNC_MOTIVOS[aviso.motivo]}.</p>}

      {data.anomalias.length > 0 && (
        <Card className="border-amber-500/40 p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-500" /> Texto raro en la mentoría (no se le hizo caso)
          </div>
          <ul className="mt-2 space-y-1 text-xs text-muted">
            {data.anomalias.map((a, i) => (
              <li key={i}><span className="font-mono">{a.archivo}</span>: {a.texto}</li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="p-5">
          <div className="flex items-center gap-2 text-sm text-muted">
            <CalendarClock className="h-4 w-4" /> Próxima sesión
          </div>
          <p className="mt-2 text-lg font-semibold text-foreground">
            {proxima?.estado === "suspendida" ? "En pausa" : formatFecha(proxima?.fecha ?? null)}
          </p>
          {proxima?.zona && proxima.estado !== "suspendida" && <p className="text-xs text-muted">{proxima.zona}</p>}
          {proxima?.texto && <p className="mt-2 whitespace-pre-line text-sm text-muted">{proxima.texto}</p>}
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-sm text-muted">
            <span>Tareas</span>
            <span className="tabular-nums" aria-live="polite">{hechas} de {total} hechas</span>
          </div>
          <ul className="mt-3 space-y-2">
            {data.metas.map((t) => (
              <li key={t.id} className="flex items-start gap-2 text-sm">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={t.hecha}
                  aria-labelledby={`meta-${t.id}`}
                  onClick={() => metas.alternar(t.id)}
                  className="-m-1 shrink-0 cursor-pointer rounded-full p-1 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
                >
                  {t.hecha ? (
                    <CheckCircle2 aria-hidden className="h-5 w-5 text-emerald-500" />
                  ) : (
                    <Circle aria-hidden className="h-5 w-5 text-muted" />
                  )}
                </button>
                <span className={`min-w-0 break-words pt-0.5 ${t.hecha ? "text-muted line-through" : "text-foreground"}`}>
                  <span id={`meta-${t.id}`}>{t.texto}</span>
                  {t.comando && !t.hecha && (
                    <code className="ml-2 rounded bg-surface-hover px-1.5 py-0.5 font-mono text-xs">{t.comando}</code>
                  )}
                </span>
              </li>
            ))}
            {total === 0 && <li className="text-sm text-muted">Sin tareas por ahora.</li>}
          </ul>
          {error && (
            <p role="alert" className="mt-3 text-xs text-red-500">{error}</p>
          )}
          {hechas < total && (
            <p className="mt-3 text-xs text-muted">Para hacer una, decile a CoderHub OS: /coderhub mentoria</p>
          )}
          {(data.sinPublicar ?? 0) > 0 && (
            <p className="mt-1 text-xs text-muted">
              {syncing ? "Subiendo tus cambios…" : "Tenés cambios sin subir: se reintenta solo."}
            </p>
          )}
        </Card>
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-medium text-muted">Sesiones</h2>
        {sesiones.map((s) => {
          const link = safeLink(s.fathom);
          return (
            <Card key={s.archivo} className="p-5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium text-foreground">
                  {`Sesión ${s.numero ?? "?"}${s.venta ? " · punto de partida" : ""}`}
                </h3>
                <span className="text-xs text-muted">{formatFecha(s.fecha)}</span>
                {link && (
                  <a href={link} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs text-brand-text hover:underline">
                    Grabación <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              {s.resumen && (
                <div className="mt-2 space-y-2 text-sm text-muted [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:font-semibold [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:pl-5">
                  {/* coderhub (D25): contenido no confiable; sin imágenes ni HTML, y los links quedan como texto */}
                  <ReactMarkdown {...noMarkdownImages} components={{ a: ({ children }) => <>{children}</> }}>
                    {s.resumen}
                  </ReactMarkdown>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {data.errores.length > 0 && (
        <p className="text-xs text-muted">
          No pude leer: {data.errores.map((e) => e.archivo).join(", ")}
        </p>
      )}
    </div>
  );
}
