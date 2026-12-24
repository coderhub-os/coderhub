// coderhub (D25): the Mentoría screen. Reads mentoria/ from the engine checkout
// (it is git-tracked, so it lives with the code, not in DATA_ROOT) through the
// same library /coderhub mentoria uses. GET never touches git; POST pulls the
// mentor's new files first (non-interactive, see lib/coderhub-mentoria.mjs).
import { pathToFileURL } from "node:url";
import { rootScript } from "@/lib/career-ops";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function core() {
  return import(/* webpackIgnore: true */ pathToFileURL(rootScript("lib/coderhub-mentoria")).href);
}

const codeRoot = () => resolveCodeRoot(process.cwd(), process.env);

export async function GET() {
  try {
    const m = await core();
    return Response.json(m.readMentoria(codeRoot()));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "mentoría no disponible" }, { status: 500 });
  }
}

export async function POST() {
  try {
    const m = await core();
    return Response.json(m.estado(codeRoot(), { traer: true }));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "mentoría no disponible" }, { status: 500 });
  }
}
