import { useEffect, useRef } from 'react';
import type { Intent } from './nav';

// One pending request ("open a new booking") that survives the tab switch: the screen that
// handles it takes it when it mounts, or right away if it is already showing.
let pending: Intent | null = null;
const EVENT = 'sc:intent';

export function fireIntent(intent: Intent): void {
  pending = intent;
  window.dispatchEvent(new Event(EVENT));
}

export function useIntent(kind: Intent['kind'], handler: () => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const take = () => {
      if (pending?.kind !== kind) return;
      pending = null;
      // After the screen has painted, so focus and sheets land on real elements.
      requestAnimationFrame(() => latest.current());
    };
    take();
    window.addEventListener(EVENT, take);
    return () => window.removeEventListener(EVENT, take);
  }, [kind]);
}

// Undo: any screen offers it, the app shows one toast at a time.
export interface UndoOffer {
  message: string;
  undo: () => Promise<void> | void;
}
const UNDO_EVENT = 'sc:undo';

export function offerUndo(offer: UndoOffer): void {
  window.dispatchEvent(new CustomEvent<UndoOffer>(UNDO_EVENT, { detail: offer }));
}

export function onUndoOffer(listener: (offer: UndoOffer) => void): () => void {
  const handle = (e: Event) => listener((e as CustomEvent<UndoOffer>).detail);
  window.addEventListener(UNDO_EVENT, handle);
  return () => window.removeEventListener(UNDO_EVENT, handle);
}

/** What is waiting, without taking it: the app uses this to switch to the right tab first. */
export function peekIntent(): Intent | null {
  return pending;
}

export function takeIntent(): Intent | null {
  const p = pending;
  pending = null;
  return p;
}

export function onIntent(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
