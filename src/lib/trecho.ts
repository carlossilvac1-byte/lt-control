import { useSyncExternalStore } from 'react';
import type { Project } from './types';

/* Trecho aberto em cada projeto. É preferência de leitura, por aparelho: não muda dado nenhum. */
const KEY = 'lt-control:trecho'; const listeners = new Set<() => void>();
let state: Record<string, string> = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>; } catch { return {}; } })();
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function setTrecho(p: Project, code: string) { state = { ...state, [p.id]: code }; try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* preferência opcional */ } listeners.forEach((f) => f()); }
/** Código do trecho escolhido, ou vazio para todos. Só vale em projeto com mais de um trecho. */
export function useTrecho(p: Project | null | undefined): string { const all = useSyncExternalStore(subscribe, () => state); const code = p ? all[p.id] : ''; return p && p.lots.length > 1 && p.lots.some((l) => l.code === code) ? code : ''; }
export const trechoName = (p: Project, code: string) => { const l = p.lots.find((x) => x.code === code); return l?.name ? `${code} · ${l.name}` : code; };
