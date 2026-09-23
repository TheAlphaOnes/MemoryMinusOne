import Link from 'next/link';

// The tree, grouped by sector. Each sector is a row group with a hairline.
const sectors: Array<{
  path: string;
  files: Array<{ id: string; note?: string; muted?: boolean }>;
}> = [
  { path: 'entities/people/', files: [{ id: 'maya' }] },
  { path: 'knowledge/preferences/', files: [{ id: 'dining', note: 'HEAD' }] },
  { path: 'knowledge/decisions/', files: [{ id: 'flat-2026' }] },
  { path: 'workstreams/active/', files: [{ id: 'move-lisbon' }] },
  { path: 'sessions/', files: [{ id: 'chat_1', note: 'unreliable', muted: true }] },
];

// What files.read returns for the dining file.
const fileLines: Array<{ text: string; tone?: 'faint' | 'strong' }> = [
  { text: '---', tone: 'faint' },
  { text: 'id: dining', tone: 'faint' },
  { text: 'type: preference', tone: 'faint' },
  { text: 'aliases: [pasta, takeout, food, dining]', tone: 'faint' },
  { text: '---', tone: 'faint' },
  { text: '' },
  { text: '- Pasta: Loves pasta; stated on 2026-09-15.', tone: 'strong' },
  { text: '- Related: [[maya]]', tone: 'strong' },
];

const commits = [
  { id: 'a3f9c1', actor: 'decision', message: 'stated a food preference' },
  { id: '7b2e04', actor: 'dream', message: 'shortened a story into a trait' },
];

const principles = [
  {
    title: 'A filesystem, not a blob store',
    body: 'Memory for each user is a tree of markdown files in your database: sectors, aliases, and links between records.',
  },
  {
    title: 'Our own version history',
    body: 'Every write is a commit. The previous revision stays readable, and log, show, and diff work the way you expect.',
  },
  {
    title: 'Your database, your models',
    body: 'Pass the Drizzle instance you already have. Our tables are prefixed mmo_ and never touch yours.',
  },
  {
    title: 'Search without a vector index',
    body: 'Keyword search over aliases and facts needs no model. Embeddings are optional and merge with the lexical score.',
  },
  {
    title: 'Writes go through a decision',
    body: 'A pluggable plugin returns a ticket: store, correct, drop, or defer. Applying a ticket is the only write for new text.',
  },
  {
    title: 'Nothing happens on its own',
    body: 'The library does not dream, compact a chat, or file a memory by itself. Your application calls those when it wants them.',
  },
];

export default function HomePage() {
  return (
    <main className="relative flex flex-1 flex-col overflow-hidden">
      <div aria-hidden className="mmo-glow" />

      {/* Hero */}
      <section className="relative mx-auto w-full max-w-6xl px-6 pt-24 pb-16 sm:pt-32">
        <p className="mmo-rise font-mono text-[11px] tracking-[0.2em] text-fd-muted-foreground uppercase">
          Memory layer for AI agents
        </p>

        <h1 className="mmo-rise mt-7 bg-gradient-to-b from-fd-foreground to-fd-foreground/65 bg-clip-text text-[clamp(2.75rem,7.5vw,5.75rem)] leading-[0.9] font-semibold tracking-[-0.045em] text-balance text-transparent [animation-delay:60ms]">
          Memory Minus One
        </h1>

        <div className="mmo-rise mt-12 flex flex-col gap-10 sm:flex-row sm:items-end sm:justify-between [animation-delay:120ms]">
          <p className="max-w-lg text-[17px] leading-relaxed text-pretty text-fd-muted-foreground">
            One package, framework-free. You pass the Drizzle database you already have, and an AI
            SDK model when you want the library to read or write with a model. Memory for each user
            is a tree of files in your database, with its own history.
          </p>

          <div className="flex shrink-0 items-center gap-3">
            <Link
              href="/docs"
              className="rounded-md bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90"
            >
              Read the docs
            </Link>
            <Link
              href="/docs/quickstart"
              className="rounded-md border border-fd-border px-4 py-2 text-sm font-medium transition-colors hover:bg-fd-accent"
            >
              Quickstart
            </Link>
          </div>
        </div>
      </section>

      {/* Install */}
      <section className="relative border-t border-fd-border">
        <div className="mx-auto flex w-full max-w-6xl items-baseline gap-4 px-6 py-5 font-mono text-[13px]">
          <span className="text-fd-muted-foreground/40 select-none">$</span>
          <span>pnpm add memory-minus-one</span>
        </div>
      </section>

      {/* The shape of the thing */}
      <section className="relative border-t border-fd-border">
        <div className="mx-auto grid w-full max-w-6xl gap-14 px-6 py-16 lg:grid-cols-[1fr_1.1fr] lg:gap-20">
          <div>
            <h2 className="font-mono text-[11px] tracking-[0.2em] text-fd-muted-foreground uppercase">
              The tree
            </h2>

            <div className="mt-8">
              {sectors.map((sector, index) => (
                <div
                  key={sector.path}
                  className={index === 0 ? 'pb-4' : 'border-t border-fd-border py-4'}
                >
                  <p className="font-mono text-[12.5px] text-fd-muted-foreground/70">
                    {sector.path}
                  </p>
                  {sector.files.map((file) => (
                    <div
                      key={file.id}
                      className="mt-1.5 flex items-baseline justify-between gap-6 pl-5"
                    >
                      <span
                        className={
                          file.muted
                            ? 'font-mono text-[13px] text-fd-muted-foreground/50'
                            : 'font-mono text-[13px] text-fd-foreground'
                        }
                      >
                        {file.id}
                      </span>
                      {file.note ? (
                        <span className="shrink-0 font-mono text-[10px] tracking-[0.16em] text-fd-muted-foreground/50 uppercase">
                          {file.note}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="lg:border-l lg:border-fd-border lg:pl-20">
            <h2 className="font-mono text-[11px] tracking-[0.2em] text-fd-muted-foreground uppercase">
              The file
            </h2>

            <pre className="mt-8 font-mono text-[12.5px] leading-[1.95]">
              {fileLines.map((line, index) => (
                <div
                  key={index}
                  className={
                    line.tone === 'faint'
                      ? 'text-fd-muted-foreground/50'
                      : line.tone === 'strong'
                        ? 'text-fd-foreground'
                        : ''
                  }
                >
                  {line.text || '\u00a0'}
                </div>
              ))}
            </pre>

            <div className="mmo-rule mt-10" />

            <ul className="mt-6 space-y-3">
              {commits.map((commit) => (
                <li key={commit.id} className="flex items-baseline gap-3 font-mono text-[12px]">
                  <span className="shrink-0 text-fd-foreground tabular-nums">{commit.id}</span>
                  <span className="shrink-0 text-fd-muted-foreground/50">{commit.actor}</span>
                  <span className="text-fd-muted-foreground">{commit.message}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Principles */}
      <section className="relative border-t border-fd-border">
        <div className="mx-auto w-full max-w-6xl px-6 py-16">
          <h2 className="font-mono text-[11px] tracking-[0.2em] text-fd-muted-foreground uppercase">
            What it is
          </h2>

          <div className="mt-10 grid gap-x-16 gap-y-0 sm:grid-cols-2 lg:grid-cols-3">
            {principles.map((principle) => (
              <div key={principle.title} className="border-t border-fd-border py-6">
                <h3 className="text-[15px] font-medium tracking-[-0.01em]">{principle.title}</h3>
                <p className="mt-2.5 text-[13.5px] leading-relaxed text-fd-muted-foreground">
                  {principle.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Closing */}
      <section className="relative border-t border-fd-border">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-6 py-16 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="max-w-md text-2xl font-semibold tracking-[-0.025em] text-balance">
              Start with the quickstart. It runs on an in-process Postgres and needs no model.
            </h2>
            <div className="mt-7 flex items-center gap-3">
              <Link
                href="/docs/quickstart"
                className="rounded-md bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90"
              >
                Quickstart
              </Link>
              <Link
                href="/docs/concepts/architecture"
                className="rounded-md border border-fd-border px-4 py-2 text-sm font-medium transition-colors hover:bg-fd-accent"
              >
                Architecture
              </Link>
            </div>
          </div>

          <dl className="w-full space-y-3 font-mono text-[11.5px] sm:w-72">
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
