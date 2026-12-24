import { Skeleton } from "@/components/ui/skeleton";

// coderhub (D25): mirrors mentoria/page.tsx: header, next session + tasks, sessions.
export default function MentoriaLoading() {
  return (
    <div className="mx-auto max-w-5xl space-y-6" aria-label="Cargando mentoría">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-72" />
        </div>
        <Skeleton className="h-8 w-36" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-36 w-full" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}
