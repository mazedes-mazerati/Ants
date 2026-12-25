/** Was der lokale Dienst gerade kann (Schlüssel hinterlegt, Artlist verbunden …). */
import { useSyncExternalStore } from 'react';
import { type Status, api } from '../api';

let state: { ready: boolean; s: Status | null } = { ready: false, s: null };
const ls = new Set<() => void>();
export async function refreshStatus() { state = { ready: true, s: await api.status() }; ls.forEach((l) => l()); return state.s; }
export const status = () => state.s;
export const useStatus = () => useSyncExternalStore((l) => { ls.add(l); return () => void ls.delete(l); }, () => state);
