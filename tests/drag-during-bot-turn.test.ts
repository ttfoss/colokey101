import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountOkeyApp } from '../src/ui/gameApp';

/**
 * Gerçek tarayıcı bağımlılığı olmadan mountOkeyApp'i çalıştırmak için
 * minimal DOM ortamı (innerHTML temizlendiğinde alt düğümleri koparır).
 */
class MiniClassList {
  private readonly set = new Set<string>();
  constructor(private readonly el: MiniElement) {}

  syncFromClassName(cn: string): void {
    this.set.clear();
    for (const part of cn.split(/\s+/)) {
      if (part) this.set.add(part);
    }
  }

  add(...names: string[]): void {
    for (const n of names) if (n) this.set.add(n);
    this.el._className = Array.from(this.set).join(' ');
  }

  remove(...names: string[]): void {
    for (const n of names) this.set.delete(n);
    this.el._className = Array.from(this.set).join(' ');
  }

  toggle(name: string, force?: boolean): boolean {
    const shouldAdd = force !== undefined ? force : !this.set.has(name);
    if (shouldAdd) this.add(name);
    else this.remove(name);
    return shouldAdd;
  }

  contains(name: string): boolean {
    return this.set.has(name);
  }
}

class MiniElement {
  readonly tagName: string;
  _className = '';
  readonly classList: MiniClassList;
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, unknown> & {
    setProperty: (k: string, v: string) => void;
  };
  readonly attributes = new Map<string, string>();
  readonly children: MiniElement[] = [];
  parentNode: MiniElement | null = null;
  textContent = '';
  type = '';
  value = '';
  disabled = false;
  checked = false;
  private _innerHTML = '';
  private readonly listeners = new Map<string, Set<(e: unknown) => void>>();
  rect = { left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720 };

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    this.classList = new MiniClassList(this);
    const styleTarget: Record<string, unknown> & {
      setProperty: (k: string, v: string) => void;
    } = {
      setProperty(k: string, v: string) {
        this[k] = v;
      },
    };
    this.style = styleTarget;
  }

  get className(): string {
    return this._className;
  }

  set className(val: string) {
    this._className = val;
    this.classList.syncFromClassName(val);
  }

  get innerHTML(): string {
    return this._innerHTML;
  }

  set innerHTML(val: string) {
    this._innerHTML = val;
    for (const c of this.children) c.parentNode = null;
    this.children.length = 0;
  }

  appendChild<T extends MiniElement>(child: T): T {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx !== -1) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }

  setAttribute(name: string, val: string): void {
    this.attributes.set(name, val);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type: string, fn: (e: unknown) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(ev: { type: string; [k: string]: unknown }): void {
    const set = this.listeners.get(ev.type);
    if (set) {
      for (const fn of Array.from(set)) fn(ev);
    }
  }

  getBoundingClientRect() {
    if (this.classList.contains('rack-slot')) {
      const idx = Number(this.dataset.slotIndex ?? 0);
      const row = Math.floor(idx / 15);
      const col = idx % 15;
      const left = 26 + col * 82;
      const top = 502 + row * 100;
      return { left, top, width: 80, height: 98, right: left + 80, bottom: top + 98 };
    }
    if (this.dataset.dropZone === 'discard') {
      return { left: 1208, top: 406, width: 56, height: 70, right: 1264, bottom: 476 };
    }
    if (this.dataset.dropZone === 'return-discard') {
      return { left: 16, top: 406, width: 56, height: 70, right: 72, bottom: 476 };
    }
    return this.rect;
  }

  matchesSingle(sel: string): boolean {
    const s = sel.trim();
    const attrMatch = s.match(/\[([^=\]]+)="([^"]+)"\]/);
    let rest = s;
    if (attrMatch) {
      const attrName = attrMatch[1]!;
      const attrVal = attrMatch[2]!;
      if (attrName.startsWith('data-')) {
        const camel = attrName
          .slice(5)
          .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
        if (this.dataset[camel] !== attrVal) return false;
      } else if (this.getAttribute(attrName) !== attrVal) {
        return false;
      }
      rest = s.replace(attrMatch[0], '');
    }
    const classes = rest.match(/\.([a-zA-Z0-9_-]+)/g) ?? [];
    for (const c of classes) {
      if (!this.classList.contains(c.slice(1))) return false;
    }
    return true;
  }

  querySelectorAll(selector: string): MiniElement[] {
    const parts = selector.trim().split(/\s+/);
    const out: MiniElement[] = [];

    const walk = (node: MiniElement, depthIdx: number): void => {
      for (const child of node.children) {
        if (child.matchesSingle(parts[depthIdx]!)) {
          if (depthIdx === parts.length - 1) {
            out.push(child);
          } else {
            walk(child, depthIdx + 1);
          }
        }
        walk(child, depthIdx);
      }
    };

    walk(this, 0);
    return Array.from(new Set(out));
  }

  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function setupFakeBrowserEnv() {
  const winListeners = new Map<string, Set<(e: unknown) => void>>();
  const storage = new Map<string, string>();
  const body = new MiniElement('body');

  const fakeDoc = {
    createElement: (tag: string) => new MiniElement(tag),
    body,
  };

  const fakeWin = {
    innerWidth: 1280,
    innerHeight: 720,
    location: {
      pathname: '/',
      search: '?start=1',
      hash: '',
    },
    history: {
      state: null as unknown,
      replaceState(s: unknown) {
        this.state = s;
      },
      pushState(s: unknown) {
        this.state = s;
      },
    },
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener(type: string, fn: (e: unknown) => void) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (e: unknown) => void) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(ev: { type: string; [k: string]: unknown }) {
      const set = winListeners.get(ev.type);
      if (set) {
        for (const fn of Array.from(set)) fn(ev);
      }
    },
  };

  (globalThis as unknown as { document: unknown }).document = fakeDoc;
  (globalThis as unknown as { window: unknown }).window = fakeWin;

  return { fakeDoc, fakeWin, mount: new MiniElement('div') };
}

describe('Madde 7: Başkası hamle yaparken ıstakada sürükleme kesilmemeli', () => {
  const origDoc = (globalThis as unknown as { document?: unknown }).document;
  const origWin = (globalThis as unknown as { window?: unknown }).window;

  beforeEach(() => {
    vi.useFakeTimers();
    // İlk çağrı dealerSeat = 0 -> startingSeat = 1 (Bot 1 başlar!), kalanı deterministik gerçekçi karıştırma
    let seed = 1234567;
    let firstCall = true;
    vi.spyOn(Math, 'random').mockImplementation(() => {
      if (firstCall) {
        firstCall = false;
        return 0.01;
      }
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    (globalThis as unknown as { document?: unknown }).document = origDoc;
    (globalThis as unknown as { window?: unknown }).window = origWin;
  });

  it('ben taş sürüklerken bot çekip atınca sürükleme kesilmez, ıstaka yeniden çizilmez ve taş hedef yuvaya sağlam yerleşir', () => {
    const { fakeWin, mount } = setupFakeBrowserEnv();
    const unmount = mountOkeyApp(mount as unknown as HTMLElement);

    try {
      // Başlangıç ıstaka DOM düğümü ve 0. yuvadaki taş
      const rackBefore = mount.querySelector('.rack-board');
      expect(rackBefore).not.toBeNull();

      const slot0 = mount.querySelector('.rack-slot[data-slot-index="0"]');
      const draggedTileEl = slot0?.querySelector('.tile');
      expect(draggedTileEl).not.toBeNull();
      const draggedTileId = draggedTileEl!.dataset.tileId;

      const initialTileIds = mount
        .querySelectorAll('.rack-slot .tile')
        .map((t) => t.dataset.tileId)
        .sort();
      expect(initialTileIds).toHaveLength(21);

      // 1) İnsan oyuncu 0. yuvadaki taşı sürüklemeye başlar
      draggedTileEl!.dispatchEvent({
        type: 'pointerdown',
        pointerId: 1,
        button: 0,
        pointerType: 'mouse',
        clientX: 60,
        clientY: 540,
        preventDefault() {},
      });

      // 14. yuvaya (boş yuva: 26 + 14*82 = 1174..1254) doğru sürükle
      fakeWin.dispatch({
        type: 'pointermove',
        pointerId: 1,
        clientX: 1200,
        clientY: 540,
      });

      const ghostBeforeBot = mount.querySelector('.drag-ghost');
      expect(ghostBeforeBot).not.toBeNull();

      // 2) Ben hâlâ sürüklerken zaman ilerler: Bot 1 taş atar, Bot 2 çeker ve atar!
      vi.advanceTimersByTime(4500);

      // Sürükleme hayaleti HÂLÂ sahnede olmalı ve aynı ıstaka DOM'u bozulmamalı!
      const ghostAfterBot = mount.querySelector('.drag-ghost');
      expect(ghostAfterBot).toBe(ghostBeforeBot);
      expect(mount.querySelector('.rack-board')).toBe(rackBefore);

      // 3) Parmağı 14. yuvada bırak -> taş 14. yuvaya geçmeli, kayıp/çoğalma olmamalı
      fakeWin.dispatch({
        type: 'pointerup',
        pointerId: 1,
        clientX: 1200,
        clientY: 540,
      });

      const slot14Tile = mount.querySelector(
        '.rack-slot[data-slot-index="14"] .tile',
      );
      expect(slot14Tile?.dataset.tileId).toBe(draggedTileId);
      expect(
        mount.querySelector('.rack-slot[data-slot-index="0"] .tile'),
      ).toBeNull();

      const finalTileIds = mount
        .querySelectorAll('.rack-slot .tile')
        .map((t) => t.dataset.tileId)
        .sort();
      expect(finalTileIds).toEqual(initialTileIds);
    } finally {
      unmount();
    }
  });

  it('sürükleme yarıda kesilirse (pointercancel) taş eski yuvasına döner, kaybolmaz ve çoğalmaz', () => {
    const { fakeWin, mount } = setupFakeBrowserEnv();
    const unmount = mountOkeyApp(mount as unknown as HTMLElement);

    try {
      const slot0 = mount.querySelector('.rack-slot[data-slot-index="0"]');
      const draggedTileEl = slot0?.querySelector('.tile');
      const draggedTileId = draggedTileEl!.dataset.tileId;
      const initialTileIds = mount
        .querySelectorAll('.rack-slot .tile')
        .map((t) => t.dataset.tileId)
        .sort();

      draggedTileEl!.dispatchEvent({
        type: 'pointerdown',
        pointerId: 7,
        button: 0,
        pointerType: 'touch',
        clientX: 60,
        clientY: 540,
        preventDefault() {},
      });
      fakeWin.dispatch({
        type: 'pointermove',
        pointerId: 7,
        clientX: 1200,
        clientY: 540,
      });
      expect(mount.querySelector('.drag-ghost')).not.toBeNull();

      // Yarıda iptal (pointercancel)
      fakeWin.dispatch({
        type: 'pointercancel',
        pointerId: 7,
        clientX: 1200,
        clientY: 540,
      });

      expect(mount.querySelector('.drag-ghost')).toBeNull();
      expect(
        mount.querySelector('.rack-slot[data-slot-index="0"] .tile')?.dataset
          .tileId,
      ).toBe(draggedTileId);
      expect(
        mount
          .querySelectorAll('.rack-slot .tile')
          .map((t) => t.dataset.tileId)
          .sort(),
      ).toEqual(initialTileIds);
    } finally {
      unmount();
    }
  });
});
