"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <main className="fatalError">
          <section>
            <p className="eyebrow">Private workspace</p>
            <h1>Nothing was changed</h1>
            <p>
              The workspace could not finish loading. Your confirmed records
              remain unchanged.
            </p>
            <button type="button" onClick={reset}>
              Try again
            </button>
            {error.digest && <small>Reference {error.digest}</small>}
          </section>
        </main>
      </body>
    </html>
  );
}
