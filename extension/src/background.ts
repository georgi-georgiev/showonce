// MV3 service worker: owns run state, dispatches REAL input via CDP, enforces Stop + confirmation, logs steps to the backend.
import { isRecording, pushEvent, startRecording, stopRecording } from "./recorder";
import { answerConfirm, answerDecision, dismissRepairs, getHud, getState, saveRepairs, startRun, stopRun } from "./runner";
import * as input from "./input";
import type { RecordedEvent } from "./messages";

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.runtime.onMessage.addListener((m: any, sender, reply) => {
  (async () => {
    switch (m.t) {
      case "hello": return reply({ recording: sender.tab?.id ? await isRecording(sender.tab.id) : false, hud: getHud(sender.tab?.id) });
      case "event": if (sender.tab?.id) await pushEvent(sender.tab.id, m.ev as RecordedEvent); return reply({ ok: true });
      case "rec:start": return reply(await startRecording());
      case "rec:stop": return reply({ events: await stopRecording() });
      case "run:start": return reply(await startRun({ versionId: m.versionId }, m.values));
      case "run:start-draft": return reply(await startRun({ markdown: m.markdown }, m.values));
      case "run:stop": await stopRun(); return reply({ ok: true });
      case "run:confirm": answerConfirm(!!m.ok); return reply({ ok: true });
      case "run:decide": answerDecision(m.decision); return reply({ ok: true });
      case "run:save-repairs": return reply(await saveRepairs());
      case "run:dismiss-repairs": dismissRepairs(); return reply({ ok: true });
      case "run:state": return reply({ run: getState() });
      case "dev:clickTest": {            // Milestone-1 proof: real click on the local fixture, no script click involved
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const r: any = await chrome.tabs.sendMessage(tab.id!, { t: "resolve", target: { role: "button", name: "Target" }, params: {} });
        if (!r?.ok) return reply({ ok: false, r });
        await input.click(tab.id!, r.x, r.y); await input.detach();
        const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id! }, func: () => document.getElementById("o")?.textContent });
        return reply({ ok: true, page: res.result });
      }
    }
  })().catch(e => reply({ ok: false, error: String(e) }));
  return true;
});
