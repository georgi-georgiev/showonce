// Shadow-DOM-aware DOM helpers (open shadow roots only; closed roots are invisible to page scripts by design).
// Used by the content script's resolver, hit-test, checkpoints and recorder. Pure reads: nothing here dispatches input.

type Root = Document | ShadowRoot;

/** Like root.querySelectorAll(sel) but also descends into open shadow roots, in (approximate) flat-tree order. */
export function deepQueryAll(sel: string, root: Root = document): Element[] {
  const out: Element[] = [];
  const walk = (r: Root) => {
    for (const el of r.querySelectorAll("*")) {
      if (el.matches(sel)) out.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(root);
  return out;
}

/** closest() that continues through shadow hosts instead of stopping at the shadow boundary. */
export function closestComposed(el: Element, sel: string): Element | null {
  let cur: Element | null = el;
  while (cur) {
    const hit = cur.closest(sel);
    if (hit) return hit;
    const root = cur.getRootNode();
    cur = root instanceof ShadowRoot ? root.host : null;
  }
  return null;
}

/** contains() across shadow boundaries. */
export function containsComposed(ancestor: Node, node: Node | null): boolean {
  let cur: Node | null = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parentNode ?? (cur instanceof ShadowRoot ? cur.host : null);
  }
  return false;
}

/** elementFromPoint that drills into open shadow roots (document.elementFromPoint stops at the host). */
export function deepElementFromPoint(x: number, y: number): Element | null {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

/** The real event origin: composedPath()[0] sees through open shadow roots (e.target is retargeted to the host). */
export function composedTarget(e: Event): Element | null {
  const t = e.composedPath()[0] ?? e.target;
  return t instanceof Element ? t : null;
}

/** Rendered text of the page, including open shadow roots (document.body.innerText skips them). Hidden shadow content is excluded. */
export function deepText(): string {
  const parts = [document.body?.innerText ?? ""];
  const walk = (r: Root) => {
    for (const el of r.querySelectorAll("*")) {
      const sr = el.shadowRoot;
      if (!sr) continue;
      for (const c of sr.children) if (c instanceof HTMLElement && c.getClientRects().length) parts.push(c.innerText);
      walk(sr);
    }
  };
  walk(document);
  return parts.join("\n");
}
