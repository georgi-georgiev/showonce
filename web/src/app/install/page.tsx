import Link from "next/link";

export const metadata = { title: "Install the extension · ShowOnce" };

// "latest" always points at the newest release, so this page never goes stale when a new ZIP is published.
const ZIP = "https://github.com/georgi-georgiev/showonce/releases/latest/download/showonce-extension.zip";

const steps = [
  { t: "Download and unzip", d: "Save the ZIP, then unzip it to a folder you will keep (Chrome reads the extension from there, so don't delete it)." },
  { t: "Open the extensions page", d: <>In Chrome, go to <code>chrome://extensions</code> and switch on <b>Developer mode</b> (top right).</> },
  { t: "Load the folder", d: <>Click <b>Load unpacked</b> and pick the unzipped folder. ShowOnce appears in the list; pin it from the puzzle-piece menu.</> },
  { t: "Open the panel and sign in", d: <>Click the ShowOnce icon to open the side panel. It is already pointed at this site, so sign in with your ShowOnce account.</> },
  { t: "Record, then run", d: <>Press <b>Record</b>, do the task once, and save it. Next time, open it from your library, change the inputs, and run.</> },
];

export default function Install() {
  return (
    <div className="max-w-2xl py-4">
      <h1 className="text-4xl font-semibold">Install the extension</h1>
      <p className="mt-3 text-muted-foreground">ShowOnce records and runs tasks inside Chrome, so the extension is required. It works in Chrome and other Chromium browsers.</p>
      <a href={ZIP} className="mt-6 inline-flex h-10 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground no-underline hover:opacity-90">Download showonce-extension.zip</a>
      <ol className="mt-10 space-y-5">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-4">
            <span aria-hidden className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-medium">{i + 1}</span>
            <div><h2 className="text-base font-semibold">{s.t}</h2><p className="mt-1 text-muted-foreground">{s.d}</p></div>
          </li>
        ))}
      </ol>
      <p className="mt-10 text-sm text-muted-foreground">Updating: download the new ZIP, replace the folder's contents, then click the reload icon on the ShowOnce card in <code>chrome://extensions</code>. Don't have an account yet? <Link href="/login">Create one</Link>.</p>
    </div>
  );
}
