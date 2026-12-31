'use client';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-16 text-center">
      <h2 className="mb-2 text-xl font-semibold">Something went wrong</h2>
      <p className="text-fd-muted-foreground mb-6 text-sm">{error.message}</p>
      <button
        onClick={reset}
        className="rounded-md bg-fd-primary px-4 py-2 text-sm text-fd-primary-foreground"
      >
        Try again
      </button>
    </div>
  );
}
