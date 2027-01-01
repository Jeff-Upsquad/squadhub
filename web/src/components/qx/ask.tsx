'use client';

import { useEffect, useState } from 'react';
import QWindow from './QWindow';

// The app's own "are you sure" and "type a value" windows. Any code can await
// them; AskHost, mounted once by the layout, draws them.

type Confirm = { kind: 'confirm'; title: string; body?: string; action: string; danger: boolean; done: (ok: boolean) => void };
type Value = { kind: 'value'; title: string; value: string; placeholder?: string; action: string; allowEmpty: boolean; done: (value: string | null) => void };
type Ask = (Confirm | Value) & { id: number };

let show: ((ask: Ask) => void) | null = null;
let nextId = 1;

/** Asks before something that cannot be taken back. Resolves to true only when confirmed. */
export function askConfirm(
  { title, body, action = 'Delete', danger = true }: { title: string; body?: string; action?: string; danger?: boolean },
): Promise<boolean> {
  if (!show) return Promise.resolve(window.confirm(body ? `${title}\n\n${body}` : title));
  return new Promise((done) => show!({ id: nextId++, kind: 'confirm', title, body, action, danger, done }));
}

/** Asks for one line of text. Resolves to null when cancelled. */
export function askValue(
  { title, value = '', placeholder, action = 'Save', allowEmpty = false }: {
    title: string; value?: string; placeholder?: string; action?: string;
    /** Lets an emptied field be saved, for values that can be removed. */
    allowEmpty?: boolean;
  },
): Promise<string | null> {
  if (!show) return Promise.resolve(window.prompt(title, value || placeholder));
  return new Promise((done) => show!({ id: nextId++, kind: 'value', title, value, placeholder, action, allowEmpty, done }));
}

export function AskHost() {
  const [queue, setQueue] = useState<Ask[]>([]);
  useEffect(() => {
    const mine = (ask: Ask) => setQueue((q) => [...q, ask]);
    show = mine;
    return () => { if (show === mine) show = null; };
  }, []);
  const ask = queue[0];
  if (!ask) return null;
  const next = () => setQueue((q) => q.filter((a) => a.id !== ask.id));
  return ask.kind === 'confirm'
    ? <ConfirmWindow key={ask.id} ask={ask} onDone={(ok) => { next(); ask.done(ok); }} />
    : <ValueWindow key={ask.id} ask={ask} onDone={(v) => { next(); ask.done(v); }} />;
}

function ConfirmWindow({ ask, onDone }: { ask: Confirm; onDone: (ok: boolean) => void }) {
  return (
    <QWindow label={ask.title} width={420} front onClose={() => onDone(false)}>
      <header style={{ marginBottom: 4 }}><h2 className="gw-ask">{ask.title}</h2></header>
      {ask.body && <p className="gw-why">{ask.body}</p>}
      <footer className="gw-f" style={{ justifyContent: 'flex-end', marginTop: 22 }}>
        <button type="button" className="pi" onClick={() => onDone(false)}>Cancel</button>
        <button type="button" autoFocus className={ask.danger ? 'pi gw-rd' : 'pi k'} onClick={() => onDone(true)}>{ask.action}</button>
      </footer>
    </QWindow>
  );
}

function ValueWindow({ ask, onDone }: { ask: Value; onDone: (value: string | null) => void }) {
  const [value, setValue] = useState(ask.value);
  // An address that is still only its prefix has not been filled in.
  const ready = (ask.allowEmpty || !!value.trim()) && !/^https?:\/\/$/i.test(value.trim());
  return (
    <QWindow label={ask.title} width={440} front onClose={() => onDone(null)}>
      <form onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (ready) onDone(value.trim()); }}>
        <header style={{ marginBottom: 14 }}><h2>{ask.title}</h2></header>
        <label className="gw-in">
          <input
            type="text" autoFocus aria-label={ask.title} placeholder={ask.placeholder} value={value}
            onFocus={(e) => e.currentTarget.select()} onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <footer className="gw-f" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="pi" onClick={() => onDone(null)}>Cancel</button>
          <button type="submit" className="pi k" disabled={!ready}>{ask.action}</button>
        </footer>
      </form>
    </QWindow>
  );
}
