import Link from "next/link";

export const metadata = { title: "How it works · ShowOnce" };

type Item = { t: string; d: React.ReactNode };

const flow: Item[] = [
  { t: "Record", d: "Press Record in the extension and do the task once in a normal tab." },
  { t: "Review", d: "Check the steps, inputs and checks it produced. Edit anything in plain language, and try it before saving." },
  { t: "Save", d: "The skill is stored in your library as version 1. Every later edit is a new version; old ones are never changed." },
  { t: "Run", d: "Pick a skill, type new values for its inputs, and watch it work in your tab. It stops and asks when something looks off." },
];

const demos = [
  { id: "wikipedia", t: "Wikipedia: look up a person", d: "Record a search for Sam Altman once, then run it for Marie Curie and Alan Turing." },
  { id: "github", t: "GitHub: search a repository's issues", d: "Record one issues search on a public repository, then run it on other repositories with new queries. No sign-in needed." },
  { id: "httpbin", t: "httpbin: fill in a form and send it", d: "Record filling a form, then run it with a different name, e-mail and options. The submit step asks for confirmation first." },
];

const extension: { h: string; items: Item[] }[] = [
  { h: "Recording", items: [
    { t: "What it keeps", d: "Clicks, committed typed values, option choices, Enter and page changes. Never keystrokes and never the clipboard." },
    { t: "What it skips", d: "Password, card, one-time-code and secret-looking fields are left out completely." },
    { t: "Typed values become inputs", d: "A value you typed is turned into a named input, so the skill never has your example hardcoded in a step." },
    { t: "Before anything is sent", d: "After Stop, you see the recording as plain lines with a switch for AI. Off builds the skill with fixed rules and sends nothing to an AI service." },
  ] },
  { h: "Review and test", items: [
    { t: "Guided editing", d: "Reorder, add and delete steps, rename inputs, edit checks, change a step's risk level. The raw SKILL.md is under Advanced." },
    { t: "Test it", d: "Runs the unsaved draft once in the current tab with its example values. Nothing is written to your history." },
  ] },
  { h: "Running", items: [
    { t: "Real input", d: "Clicks and typing go through Chrome's own input pipeline, so pages see them as a person's. A native dropdown is the one exception." },
    { t: "Finding things again", d: "Each target is found from what it is called and where it sits, not from a fixed position. Page changes such as renamed or moved buttons are tolerated." },
    { t: "On-page cue", d: "Before each action the page shows what it is about to touch." },
    { t: "Checks", d: "After the steps that carry one, the run compares the page with what the skill expects." },
    { t: "Stop", d: "A Stop button is always there and always wins, including while a run is starting." },
  ] },
];

const safety: Item[] = [
  { t: "Risky actions ask first", d: "A step marked risky, or a button whose text looks destructive or like a payment, shows a confirmation before it happens. This covers clicks, typing, choices, navigation and Enter. Declining ends the run cleanly." },
  { t: "Your yes means what you saw", d: "After you confirm, the target is found again. If its label changed, nothing happens and the run pauses." },
  { t: "Pause, don't guess", d: "Two matches, no match, a covered target, a failed check or a sign-in page: the run stops, says why, and offers choices. It never takes \"the first one\"." },
  { t: "No passwords", d: "When a site wants you to sign in, the run pauses and you sign in yourself. The extension never types passwords." },
  { t: "No repeats by accident", d: <>After a step has sent input, a pause offers <b>Check again</b> (checks only) and, separately, <b>Repeat the step</b>.</> },
  { t: "Interruptions are honest", d: "If the tab closes or the browser's debugging banner is cancelled, the run ends as interrupted and says the last action may or may not have happened." },
];

const website: Item[] = [
  { t: "Library", d: "Skills you recorded and skills shared with you. A flag shows when your last run did not finish, because the site may have changed. Delete removes your own skill with its history; Remove only takes a shared one out of your library." },
  { t: "Skill page", d: "Edit in the Guided view or the SKILL.md file. Problems are shown as you type and block saving. Save creates a new version, and a save based on an older version than the newest is refused." },
  { t: "Versions", d: "Click any version to view it. Runs are tied to the version they used, so history stays true." },
  { t: "Sharing", d: "Enter the email of someone who already has an account. The access belongs to that account, and you can allow editing. An address with no account is refused." },
  { t: "Run history", d: "Each run shows the inputs, every step with its outcome, and each check with what the page actually showed. Query strings and page headings are not kept, and secret-looking values are masked." },
];

const limits = [
  "Recording and running happen only in the Chrome extension (Chrome and other Chromium browsers). The website never drives your browser.",
  "A button with a harmless label that does something destructive is only caught if the skill marks it risky.",
  "Closed shadow roots, sign-in popups and some in-page navigations are not handled; those runs pause rather than guess.",
  "Typed input values are stored for you, the owner, so runs can be repeated. Secret-looking values are masked in history.",
];

function List({ items }: { items: Item[] }) {
  return (
    <dl className="mt-4 divide-y divide-border border-y border-border">
      {items.map(i => (
        <div key={i.t} className="grid gap-1 py-3 md:grid-cols-[13rem_1fr] md:gap-6">
          <dt className="font-medium">{i.t}</dt>
          <dd className="text-muted-foreground">{i.d}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function HowItWorks() {
  return (
    <div className="max-w-3xl py-4">
      <h1 className="text-4xl font-semibold">How it works</h1>
      <p className="mt-3 max-w-prose text-muted-foreground">
        ShowOnce records a browser task once and runs it again with new inputs. The extension does the recording and running; this website keeps your skills, versions, sharing and run history.
      </p>

      <ol className="mt-8 grid gap-4 sm:grid-cols-2">
        {flow.map((s, i) => (
          <li key={s.t} className="flex gap-3">
            <span aria-hidden className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-medium">{i + 1}</span>
            <div><h2 className="text-base font-semibold">{s.t}</h2><p className="mt-1 text-muted-foreground">{s.d}</p></div>
          </li>
        ))}
      </ol>

      <h2 className="mt-14 text-2xl font-semibold">See it in action</h2>
      <p className="mt-2 max-w-prose text-muted-foreground">Each video is a real recording of the extension: record one task, edit it, then run it again with new inputs. The site is on the left and the extension's side panel on the right.</p>
      <div className="mt-6 space-y-10">
        {demos.map(v => (
          <figure key={v.id}>
            <video controls muted playsInline preload="metadata" poster={`/demos/${v.id}.jpg`} className="w-full rounded-md border border-border" aria-label={v.t}>
              <source src={`/demos/${v.id}.mp4`} type="video/mp4" />
            </video>
            <figcaption className="mt-2"><span className="font-medium">{v.t}.</span> <span className="text-muted-foreground">{v.d}</span></figcaption>
          </figure>
        ))}
      </div>

      <h2 className="mt-14 text-2xl font-semibold">The extension</h2>
      {extension.map(g => (
        <section key={g.h} className="mt-6"><h3 className="text-lg font-semibold">{g.h}</h3><List items={g.items} /></section>
      ))}

      <h2 className="mt-14 text-2xl font-semibold">Safety</h2>
      <List items={safety} />

      <h2 className="mt-14 text-2xl font-semibold">The website</h2>
      <List items={website} />

      <h2 className="mt-14 text-2xl font-semibold">Limits</h2>
      <ul className="mt-4 list-disc space-y-1.5 pl-5 text-muted-foreground">{limits.map(l => <li key={l}>{l}</li>)}</ul>

      <p className="mt-12 text-sm text-muted-foreground">Ready? <Link href="/install">Install the extension</Link> or <Link href="/login">sign in</Link>.</p>
    </div>
  );
}
