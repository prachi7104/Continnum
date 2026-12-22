// Provides the functional Timeline Lab controls: start, advance, sample history and confirmed reset.
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { LabAction, LabView } from './api.ts';

const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });

function dateValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

export function LabPanel({ lab, busy, change, demo }: { lab: LabView; busy: boolean; change: (action: LabAction) => void; demo: () => void }) {
  const [, tick] = useState(0);
  const [start, setStart] = useState('');
  const [target, setTarget] = useState('');
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => tick((count) => count + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const elapsed = performance.now() - lab.receivedMs;
  const simulated = new Date(Date.parse(lab.logicalNow) + elapsed);
  const real = new Date(Date.parse(lab.realNow) + elapsed);
  const next = new Date(simulated.getFullYear(), simulated.getMonth(), simulated.getDate() + 1);
  const send = (action: LabAction) => { setConfirming(false); change(action); };
  const submit = (event: FormEvent, action: LabAction, clear: () => void) => {
    event.preventDefault();
    clear();
    send(action);
  };

  return <section className="lab" aria-label="Timeline Lab controls">
    <p>Simulated date <strong><time data-testid="simulated-date" dateTime={dateValue(simulated)}>{longDate.format(simulated)}</time></strong></p>
    <p>Real date <time dateTime={dateValue(real)}>{longDate.format(real)}</time>. Web results are always fetched live on the real date.
      Timeline Lab simulates when you asked, not the past internet.</p>
    {lab.sample && <p>This Lab contains <span className="badge">Sample</span> conversations. They are authored demonstration data about fictional
      products, not real AI answers.</p>}
    <div className="lab-controls">
      {lab.empty && <form onSubmit={(event) => submit(event, { action: 'start', date: start }, () => setStart(''))}>
        <label>Start date <input type="date" required min="2000-01-01" max="2100-12-31" value={start} disabled={busy}
          onChange={(event) => setStart(event.target.value)} /></label>
        <button disabled={busy || !start}>Start Lab</button>
      </form>}
      <button type="button" disabled={busy} onClick={() => send({ action: 'advance', days: 1 })}>Advance 1 day</button>
      <button type="button" disabled={busy} onClick={() => send({ action: 'advance', days: 7 })}>Advance 1 week</button>
      <form onSubmit={(event) => submit(event, { action: 'advance', toDate: target }, () => setTarget(''))}>
        <label>Advance to <input type="date" required min={dateValue(next)} max="2100-12-31" value={target} disabled={busy}
          onChange={(event) => setTarget(event.target.value)} /></label>
        <button disabled={busy || !target}>Advance to date</button>
      </form>
      {lab.empty && <button type="button" disabled={busy} onClick={() => send({ action: 'sample' })}>Load sample data</button>}
      {lab.sample && <button type="button" disabled={busy} onClick={demo}>Run sample comparison</button>}
      {confirming ? <span role="group" aria-label="Confirm Lab reset">
        Delete every Lab conversation? Live conversations are not affected.{' '}
        <button type="button" disabled={busy} onClick={() => send({ action: 'reset' })}>Confirm reset</button>{' '}
        <button type="button" onClick={() => setConfirming(false)}>Cancel</button>
      </span> : <button type="button" disabled={busy} onClick={() => setConfirming(true)}>Reset Lab</button>}
    </div>
  </section>;
}
