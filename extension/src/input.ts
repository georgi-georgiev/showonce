// REAL input via CDP (Input.dispatchMouseEvent / dispatchKeyEvent / insertText). Browser-generated => event.isTrusted === true.
export class Cancelled extends Error { constructor() { super("cancelled"); } }

let attached: number | null = null;
let selfDetach = false;
let onUnexpectedDetach: (reason: string) => void = () => {};
export const setDetachHandler = (f: (reason: string) => void) => { onUnexpectedDetach = f; };
let isCancelled: () => boolean = () => false;
export const setCancelCheck = (f: () => boolean) => { isCancelled = f; };

chrome.debugger.onDetach.addListener((src, reason) => {
  if (selfDetach || src.tabId !== attached) return;
  attached = null; onUnexpectedDetach(reason);          // e.g. user pressed "Cancel" on the debugging banner, or tab closed
});

async function ensure(tabId: number) {
  if (isCancelled()) throw new Cancelled();
  if (attached === tabId) return;
  if (attached !== null) await detach();
  await chrome.debugger.attach({ tabId }, "1.3");
  attached = tabId;
}
export async function detach() {
  if (attached === null) return;
  selfDetach = true;
  try { await chrome.debugger.detach({ tabId: attached }); } catch {}
  selfDetach = false; attached = null;
}
const send = (tabId: number, method: string, params: object) => chrome.debugger.sendCommand({ tabId }, method, params);

export async function click(tabId: number, x: number, y: number) {
  await ensure(tabId);
  const b = { x, y, button: "left", clickCount: 1 } as const;
  await send(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  if (isCancelled()) throw new Cancelled();                     // checked again immediately before the press
  await send(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", ...b });
  await send(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", ...b });
}
export async function selectAll(tabId: number) {
  await ensure(tabId);
  await send(tabId, "Input.dispatchKeyEvent", { type: "rawKeyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, commands: ["selectAll"] });
  await send(tabId, "Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
}
export async function insertText(tabId: number, text: string) {
  await ensure(tabId);
  if (isCancelled()) throw new Cancelled();
  await send(tabId, "Input.insertText", { text });
}
const KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: "Enter", vk: 13, text: "\r" }, Tab: { code: "Tab", vk: 9 }, Escape: { code: "Escape", vk: 27 },
};
export async function key(tabId: number, name: string) {
  await ensure(tabId);
  const k = KEYS[name]; if (!k) throw new Error(`Unsupported key ${name}`);
  if (isCancelled()) throw new Cancelled();
  const e = { key: name, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
  await send(tabId, "Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...e, text: k.text });
  await send(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...e });
}
