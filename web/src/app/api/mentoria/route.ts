// coderhub (D25): the Mentoría screen. Reads mentoria/ from the engine checkout
// (it is git-tracked, so it lives with the code, not in DATA_ROOT) through the
// same library /coderhub mentoria uses. GET never touches git; PATCH sets one
// goal and commits it locally; POST pulls and pushes (non-interactive, see
// lib/coderhub-mentoria.mjs) in a child process, so a slow network never
// blocks a click.
import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { rootScript } from "@/lib/career-ops";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function core() {
  return import(/* webpackIgnore: true */ pathToFileURL(rootScript("lib/coderhub-mentoria")).href);
}

const codeRoot = () => resolveCodeRoot(process.cwd(), process.env);
const failed = (e: unknown, status = 500) =>
  Response.json({ error: e instanceof Error ? e.message : "mentoría no disponible" }, { status });

export async function GET() {
  try {
    const m = await core();
    return Response.json(m.readMentoria(codeRoot()));
  } catch (e) {
    return failed(e);
  }
}

export async function POST() {
  try {
    const script = rootScript("coderhub-mentoria");
    const { stdout } = await promisify(execFile)(process.execPath, [script, "estado", "--json"], {
      cwd: codeRoot(),
      timeout: 150_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return new Response(stdout, { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    return failed(e);
  }
}

export async function PATCH(req: Request) {
  const body = await readJsonObject<{ id?: unknown; hecha?: unknown }>(req);
  if (typeof body?.id !== "string" || typeof body?.hecha !== "boolean") {
    return Response.json({ error: "pedido inválido" }, { status: 400 });
  }
  try {
    const m = await core();
    const root = codeRoot();
    const r = m.ponerEstado(root, {
      tarea: body.id,
      estado: body.hecha ? "hecha" : "pendiente",
      evidencia: "marcada en el panel",
      publicar: false,
    });
    if (r.motivo === "tabla-ilegible") {
      return Response.json({ error: `no puedo leer ${r.archivo} (${r.detalle}), así que no la toco` }, { status: 409 });
    }
    return Response.json({
      ...m.readMentoria(root),
      guardado: { ok: r.ok, motivo: r.motivo },
      sinPublicar: m.clientRepo(root) ? m.unpublishedAvances(root) : 0,
    });
  } catch (e) {
    return failed(e, e instanceof Error && /^(id de tarea inválido|no hay ninguna tarea)/.test(e.message) ? 400 : 500);
  }
}
