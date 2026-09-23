import Link from 'next/link';

const tree = [
  { path: 'entities/people/', id: 'maya' },
  { path: 'knowledge/preferences/', id: 'dining' },
  { path: 'knowledge/decisions/', id: 'flat-2026' },
  { path: 'workstreams/active/', id: 'move-lisbon' },
  { path: 'sessions/', id: 'chat_1', unreliable: true },
];

const commits = [
  { id: 'a3f9c1', actor: 'decision', message: 'stated a food preference' },
  { id: 'c81d55', actor: 'dream', message: 'moved a transfer detail onto a workstream' },
  { id: '7b2e04', actor: 'dream', message: 'shortened a story into a trait' },
];

const principles = [
  {
    n: '01',
    title: 'A filesystem, not a blob store',
    body: 'Memory for each user is a tree of markdown files in your database: sectors, aliases, and links between records. You can list it, read it, and diff it.',
  },
  {
    n: '02',
    title: 'Our own version history',
    body: 'Every write is a commit. The previous revision stays readable, and log, show, and diff work the way you expect. No git binary, no git repository.',
  },
  {
    n: '03',
    title: 'Your database, your models',
    body: 'Pass the Drizzle instance you already have. Pass an AI SDK model only on the calls that need one. Our tables are prefixed mmo_ and never touch yours.',
  },
  {
    n: '04',
    title: 'Search without a vector index',
    body: 'Keyword search over aliases and facts needs no model. Embeddings are optional, and you can query either channel alone or merge the two scores.',
  },
  {
    n: '05',
    title: 'Writes go through a decision',
    body: 'A pluggable plugin returns a ticket: store, correct, drop, or defer. Use a formula, use a model, or write your own. Applying a ticket is the only write for new text.',
  },
  {
    n: '06',
    title: 'Nothing happens on its own',
    body: 'The library does not dream, compact a chat, or file a memory by itself. Your application calls those when it wants them, and the agent tools stay read-only.',
  },
];

export default function HomePage() {
  return (
    <main className="relative flex flex-1 flex-col overflow-hidden">
      <div aria-hidden className="mmo-glow" />
      <div aria-hidden className="mmo-grid" />

      {/* Hero */}
      <section className="relative mx-auto w-full max-w-6xl px-6 pt-20 pb-16 sm:pt-28">
        <div className="grid items-center gap-14 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
          <div className="mmo-rise">
            <div className="flex items-center gap-3 font-mono text-[11px] tracking-[0.18em] text-fd-muted-foreground uppercase">
              <span className="inline-block size-1.5 rounded-full bg-fd-primary" />
              Memory layer for AI agents
            </div>

            <h1 className="mt-7 text-5xl leading-[0.92] font-semibold tracking-[-0.03em] text-balance sm:text-6xl lg:text-7xl">
              Memory
              <br />
              Minus One
            </h1>

            <p className="mt-7 max-w-lg text-base leading-relaxed text-pretty text-fd-muted-foreground sm:text-lg">
              One package, framework-free. You pass the Drizzle database you already have, and an AI
              SDK model when you want the library to read or write with a model. Memory for each user
              is a tree of files in your database, with its own history.
            </p>

            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Link
                href="/docs"
                className="group inline-flex items-center gap-2 rounded-full bg-fd-primary px-5 py-2.5 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90"
              >
                Read the docs
                <span className="transition-transform group-hover:translate-x-0.5">→</span>
              </Link>
              <Link
                href="/docs/quickstart"
                className="inline-flex items-center rounded-full border border-fd-border px-5 py-2.5 text-sm font-medium transition-colors hover:bg-fd-accent"
              >
                Quickstart
              </Link>
            </div>

            <div className="mt-9 inline-flex items-center gap-3 rounded-lg border border-fd-border bg-fd-card/50 px-4 py-2.5 font-mono text-[13px]">
              <span className="text-fd-muted-foreground select-none">$</span>
              <span>pnpm add memory-minus-one</span>
            </div>
          </div>

          {/* The shape of the thing */}
          <div className="mmo-rise [animation-delay:120ms]">
            <div className="overflow-hidden rounded-xl border border-fd-border bg-fd-card/60 shadow-2xl shadow-black/5 backdrop-blur-sm">
              <div className="flex items-center gap-2 border-b border-fd-border px-4 py-3">
                <span className="size-2.5 rounded-full bg-fd-muted-foreground/25" />
                <span className="size-2.5 rounded-full bg-fd-muted-foreground/25" />
                <span className="size-2.5 rounded-full bg-fd-muted-foreground/25" />
                <span className="ml-2 font-mono text-[11px] text-fd-muted-foreground">
                  memory / user_1
                </span>
              </div>

              <div className="grid sm:grid-cols-[1fr_1.15fr]">
                <div className="border-b border-fd-border p-4 sm:border-r sm:border-b-0">
                  <p className="font-mono text-[10px] tracking-[0.16em] text-fd-muted-foreground uppercase">
                    Tree
                  </p>
                  <ul className="mt-3.5 space-y-2 font-mono text-[11.5px]">
                    {tree.map((entry) => (
                      <li key={entry.id} className="flex items-baseline gap-2">
                        <span
                          className={
                            entry.unreliable
                              ? 'text-fd-muted-foreground/50'
                              : 'text-fd-muted-foreground/70'
                          }
                        >
                          {entry.path}
                        </span>
                        <span
                          className={
                            entry.unreliable
                              ? 'text-fd-muted-foreground/60 italic'
                              : 'text-fd-foreground'
                          }
                        >
                          {entry.id}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-4 font-mono text-[10px] text-fd-muted-foreground/70">
                    sessions are unreliable
                  </p>
                </div>

                <div className="p-4">
                  <p className="font-mono text-[10px] tracking-[0.16em] text-fd-muted-foreground uppercase">
                    History
                  </p>
                  <ul className="mt-3.5 space-y-3 font-mono text-[11.5px]">
                    {commits.map((commit) => (
                      <li key={commit.id}>
                        <div className="flex items-baseline gap-2">
                          <span className="text-fd-foreground">{commit.id}</span>
                          <span className="text-fd-muted-foreground/60">{commit.actor}</span>
                        </div>
                        <p className="mt-0.5 text-fd-muted-foreground">{commit.message}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            <p className="mt-4 text-center font-mono text-[11px] text-fd-muted-foreground">
              every write is a commit, and the parent stays readable
            </p>
          </div>
        </div>
      </section>

      <div className="mmo-rule mx-auto w-full max-w-6xl" />

      {/* Principles */}
      <section className="relative mx-auto w-full max-w-6xl px-6 py-20">
        <div className="flex items-baseline justify-between gap-6">
          <h2 className="font-mono text-[11px] tracking-[0.18em] text-fd-muted-foreground uppercase">
            What it is
          </h2>
          <span className="font-mono text-[11px] text-fd-muted-foreground/60">six things</span>
        </div>

        <div className="mt-10 grid gap-x-14 gap-y-10 sm:grid-cols-2">
          {principles.map((principle) => (
            <div key={principle.n} className="group relative">
              <div className="flex items-baseline gap-4">
                <span className="font-mono text-[11px] text-fd-muted-foreground/60 tabular-nums">
                  {principle.n}
                </span>
                <h3 className="text-lg font-medium tracking-[-0.01em]">{principle.title}</h3>
              </div>
              <p className="mt-3 pl-8 text-sm leading-relaxed text-fd-muted-foreground">
                {principle.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      <div className="mmo-rule mx-auto w-full max-w-6xl" />

      {/* Closing */}
      <section className="relative mx-auto w-full max-w-6xl px-6 py-20">
        <div className="flex flex-col items-start justify-between gap-8 sm:flex-row sm:items-end">
          <div>
            <h2 className="max-w-md text-2xl font-semibold tracking-[-0.02em] text-balance sm:text-3xl">
              Start with the quickstart. It runs on an in-process Postgres and needs no model.
            </h2>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href="/docs/quickstart"
                className="inline-flex items-center rounded-full bg-fd-primary px-5 py-2.5 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90"
              >
                Quickstart
              </Link>
              <Link
                href="/docs/concepts/architecture"
                className="inline-flex items-center rounded-full border border-fd-border px-5 py-2.5 text-sm font-medium transition-colors hover:bg-fd-accent"
              >
                Architecture
              </Link>
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-x-10 gap-y-5 font-mono text-[11px] sm:text-right">
            <div>
              <dt className="text-fd-muted-foreground/60">tables</dt>
              <dd className="mt-1 text-fd-foreground">mmo_ prefixed</dd>
            </div>
            <div>
              <dt className="text-fd-muted-foreground/60">history</dt>
              <dd className="mt-1 text-fd-foreground">commit, log, show, diff</dd>
            </div>
            <div>
              <dt className="text-fd-muted-foreground/60">search</dt>
              <dd className="mt-1 text-fd-foreground">lexical, embedding, combined</dd>
            </div>
            <div>
              <dt className="text-fd-muted-foreground/60">license</dt>
              <dd className="mt-1 text-fd-foreground">MIT</dd>
            </div>
          </dl>
        </div>
      </section>
    </main>
  );
}
