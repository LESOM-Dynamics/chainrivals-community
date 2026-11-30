import { Spinner } from "@/components/shared-ui";
import { Skeleton } from "@/components/ui/skeleton";

/** Shown while a lazy-loaded main view chunk is downloading / parsing. */
export function NavRouteFallback() {
  return (
    <div
      className="page-container space-y-6 py-8 sm:py-10"
      role="status"
      aria-label="Loading page"
    >
      <div className="space-y-2">
        <Skeleton className="h-7 w-48 max-w-full sm:w-64" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4 sm:gap-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-24 rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-56 w-full rounded-lg sm:h-64" />
      <div className="flex justify-center pt-6">
        <Spinner size={28} />
      </div>
    </div>
  );
}
