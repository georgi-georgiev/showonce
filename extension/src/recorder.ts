import type { RecordedEvent } from "./messages";

interface Rec { tabId: number; events: RecordedEvent[]; startedAt: number }
// MV3 service workers are killed when idle: recording state lives in storage.session, not in memory.
const load = async (): Promise<Rec | null> => ((await chrome.storage.session.get("rec")).rec as Rec | undefined) ?? null;
const save = (r: Rec | null) => (r ? chrome.storage.session.set({ rec: r }) : chrome.storage.session.remove("rec"));
const notify = (r: Rec | null) => chrome.runtime.sendMessage({ t: "rec:update", count: r?.events.length ?? 0, recording: !!r }).catch(() => {});

// Every read-modify-write of `rec` goes through one queue: the content script emits a committed value and the Enter key in the same tick,
// and two concurrent load→push→save calls would both start from the same state, so the later save silently drops the earlier event.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const r = queue.then(fn, fn); queue = r.catch(() => {}); return r; };

export async function startRecording(): Promise<{ ok: boolean; error?: string }> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) return { ok: false, error: "Open the site you want to record in the active tab (log in first)." };
  const rec: Rec = { tabId: tab.id, events: [{ kind: "navigate", url: tab.url, ts: Date.now() }], startedAt: Date.now() };
  await save(rec);
  await chrome.tabs.sendMessage(tab.id, { t: "record", on: true }).catch(() => {});
  notify(rec);
  return { ok: true };
}
export const stopRecording = (): Promise<RecordedEvent[]> => serial(async () => {
  const rec = await load(); await save(null);
  if (rec) await chrome.tabs.sendMessage(rec.tabId, { t: "record", on: false }).catch(() => {});
  notify(null);
  return rec?.events ?? [];
});
export const pushEvent = (tabId: number, ev: RecordedEvent): Promise<void> => serial(async () => {
  const rec = await load(); if (!rec || rec.tabId !== tabId) return;
  rec.events.push(ev); await save(rec); notify(rec);
});
export async function isRecording(tabId: number) { const r = await load(); return !!r && r.tabId === tabId; }

// Once the page has loaded, note its main heading on the navigation event, so the generator can suggest a check that the result page appeared.
chrome.webNavigation.onCompleted.addListener(async d => {
  if (d.frameId !== 0) return;
  const rec = await load(); if (!rec || rec.tabId !== d.tabId) return;
  const r: { heading?: string } | undefined = await chrome.tabs.sendMessage(d.tabId, { t: "heading" }).catch(() => undefined);
  if (!r?.heading) return;
  await serial(async () => {
    const again = await load(); if (!again || again.tabId !== d.tabId) return;      // storage may have changed while waiting
    for (let i = again.events.length - 1; i >= 0; i--) { const e = again.events[i]; if (e.kind === "navigate") { if (e.url === d.url) { e.heading = r.heading; await save(again); } break; } }
  });
});
chrome.webNavigation.onCommitted.addListener(async d => {
  if (d.frameId !== 0) return;
  await serial(async () => {
    const rec = await load(); if (!rec || rec.tabId !== d.tabId) return;
    const last = rec.events[rec.events.length - 1];
    if (last?.kind === "navigate" && last.url === d.url) return;
    rec.events.push({ kind: "navigate", url: d.url, ts: Date.now() }); await save(rec); notify(rec);
  });
});
