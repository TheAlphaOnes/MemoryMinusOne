import Link from 'next/link';

// The tree is the point, so it gets the space. Each line is one row of the
// rendered tree, with an optional note pushed to the right so nothing wraps.
const treeLines: Array<{ text: string; note?: string; tone?: 'strong' | 'muted' }> = [
  { text: 'memory/' },
  { text: '├── entities/people/' },
  { text: '│   └── maya' },
  { text: '├── knowledge/preferences/' },
  { text: '│   └── dining', note: 'HEAD', tone: 'strong' },
  { text: '├── knowledge/decisions/' },
  { text: '│   └── flat-2026' },
  { text: '├── workstreams/active/' },
  { text: '│   └── move-lisbon' },
  { text: '└── sessions/' },
  { text: '    └── chat_1', note: 'unreliable', tone: 'muted' },
];

const commits = [
  { id: 'a3f9c1', actor: 'decision', message: 'stated a food preference' },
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
      <section className="relative mx-auto w-full max-w-6xl px-6 pt-20 pb-20 sm:pt-28">
        <div className="mmo-rise">
          <div className="flex items-center gap-3 font-mono text-[11px] tracking-[0.18em] text-fd-muted-foreground uppercase">
            <span className="inline-block size-1.5 rounded-full bg-fd-primary" />
            Memory layer for AI agents
          </div>

          <h1 className="mt-8 max-w-3xl text-[3.25rem] leading-[0.9] font-semibold tracking-[-0.035em] text-balance sm:text-7xl lg:text-[5.5rem]">
            Memory Minus One
          </h1>
        </div>

        <div className="mt-14 grid gap-12 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
          <div className="mmo-rise flex flex-col justify-center [animation-delay:80ms]">
            <p className="max-w-md text-base leading-relaxed text-pretty text-fd-muted-foreground sm:text-lg">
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

            <div className="mt-10 inline-flex w-fit items-center gap-3 rounded-lg border border-fd-border bg-fd-card/50 px-4 py-2.5 font-mono text-[13px]">
              <span className="text-fd-muted-foreground select-none">$</span>
              <span>pnpm add memory-minus-one</span>
            </div>
          </div>

          {/* The shape of the thing: a real tree, then the commits that wrote it */}
          <div className="mmo-rise [animation-delay:160ms]">
            <div className="rounded-2xl border border-fd-border bg-fd-card/40 p-6 backdrop-blur-sm sm:p-7">
              <div className="flex items-baseline justify-between gap-4">
                <span className="font-mono text-[10px] tracking-[0.16em] text-fd-muted-foreground uppercase">
                  memory / user_1
                </span>
                <span className="font-mono text-[10px] text-fd-muted-foreground/50">
                  one user&rsquo;s tree
                </span>
              </div>

              <div className="mmo-rule mt-5" />

              <ul className="mt-5 space-y-[7px] font-mono text-[12px]">
                {treeLines.map((line) => (
                  <li key={line.text} className="flex items-baseline justify-between gap-4">
                    <span
                      className={
                        line.tone === 'strong'
                          ? 'text-fd-foreground'
                          : line.tone === 'muted'
                            ? 'text-fd-muted-foreground/45'
                            : 'text-fd-muted-foreground/80'
                      }
                    >
                      {line.text}
                    </span>
                    {line.note ? (
                      <span
                        className={
                          line.tone === 'strong'
                            ? 'shrink-0 text-[10px] tracking-[0.14em] text-fd-foreground uppercase'
                            : 'shrink-0 text-[10px] tracking-[0.14em] text-fd-muted-foreground/50 uppercase'
                        }
                      >
                        {line.note}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>

              <div className="mmo-rule mt-6" />

              <ul className="mt-5 space-y-3 font-mono text-[11.5px]">
                {commits.map((commit) => (
                  <li key={commit.id} className="flex items-baseline gap-3">
                    <span className="shrink-0 text-fd-foreground">{commit.id}</span>
                    <span className="shrink-0 text-fd-muted-foreground/50">{commit.actor}</span>
                    <span className="text-fd-muted-foreground">{commit.message}</span>
                  </li>
                ))}
              </ul>
            </div>

            <p className="mt-4 font-mono text-[11px] text-fd-muted-foreground/70">
              every write is a commit, and the parent revision stays readable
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
            <div key={principle.n}>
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

          <dl className="w-full space-y-3 font-mono text-[11px] sm:w-72">
            {[
              ['tables', 'mmo_ prefixed'],
              ['history', 'commit, log, show, diff'],
              ['search', 'lexical, embedding, combined'],
              ['license', 'MIT'],
            ].map(([term, value]) => (
              <div
                key={term}
                className="flex items-baseline justify-between gap-6 border-b border-fd-border pb-2.5 last:border-0"
              >
                <dt className="text-fd-muted-foreground/60">{term}</dt>
                <dd className="text-fd-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </main>
  );
}
