import Link from 'next/link';

const features = [
  {
    title: 'A filesystem, not a blob store',
    body: 'Memory for each user is a tree of markdown files in your database: sectors, aliases, and links between records. You can list it, read it, and diff it.',
  },
  {
    title: 'Our own version history',
    body: 'Every write is a commit. The previous revision stays readable, and log, show, and diff work the way you expect. No git binary, no git repository.',
  },
  {
    title: 'Your database, your models',
    body: 'Pass the Drizzle instance you already have. Pass an AI SDK model only on the calls that need one. Our tables are prefixed mmo_ and never touch yours.',
  },
  {
    title: 'Search without a vector index',
    body: 'Keyword search over aliases and facts needs no model. Embeddings are optional, and you can query either channel alone or merge the two scores.',
  },
  {
    title: 'Writes go through a decision',
    body: 'A pluggable plugin returns a ticket: store, correct, drop, or defer. Use a formula, use a model, or write your own. Applying a ticket is the only write for new text.',
  },
  {
    title: 'Nothing happens on its own',
    body: 'The library does not dream, compact a chat, or file a memory by itself. Your application calls those when it wants them, and the agent tools stay read-only.',
  },
];

export default function HomePage() {
  return (
    <main className="flex flex-1 flex-col">
      <section className="mx-auto w-full max-w-3xl px-6 py-20 text-center sm:py-28">
        <p className="text-sm font-medium tracking-wide text-fd-muted-foreground uppercase">
          Memory layer for AI agents
        </p>
        <h1 className="mt-4 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          Memory Minus One
        </h1>
        <p className="mt-6 text-lg text-pretty text-fd-muted-foreground">
          One package, framework-free. You pass the Drizzle database you already have, and an AI SDK
          model when you want the library to read or write with a model. Memory for each user is a
          tree of files in your database, with its own history.
        </p>

        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/docs"
            className="rounded-lg bg-fd-primary px-5 py-2.5 text-sm font-medium text-fd-primary-foreground transition-colors hover:bg-fd-primary/90"
          >
            Read the docs
          </Link>
          <Link
            href="/docs/quickstart"
            className="rounded-lg border border-fd-border px-5 py-2.5 text-sm font-medium transition-colors hover:bg-fd-accent"
          >
            Quickstart
          </Link>
        </div>

        <pre className="mx-auto mt-10 w-fit rounded-lg border border-fd-border bg-fd-card px-5 py-3 text-left text-sm">
          <code>pnpm add memory-minus-one</code>
        </pre>
      </section>

      <section className="mx-auto w-full max-w-5xl px-6 pb-24">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((feature) => (
            <div
              key={feature.title}
              className="rounded-xl border border-fd-border bg-fd-card p-5 text-left"
            >
              <h2 className="text-base font-medium">{feature.title}</h2>
              <p className="mt-2 text-sm text-fd-muted-foreground">{feature.body}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
