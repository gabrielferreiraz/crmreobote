function Skeleton({ className }: { className: string }) {
  return <div className={`animate-skeleton-shimmer rounded-md ${className}`} />;
}

export default function WinsLoading() {
  return (
    <div className="space-y-5 pb-8" aria-busy="true" aria-label="Carregando negócios ganhos">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-9 w-full max-w-xl" />
      <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="card hidden space-y-4 p-4 lg:block">
          {Array.from({ length: 9 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
        <div className="space-y-5">
          <Skeleton className="h-14 w-72 max-w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-52 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      </div>
    </div>
  );
}
