// Presents saved Live and Timeline Lab conversations, a streaming transcript and the keyboard-first composer.
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import Markdown from 'react-markdown';
import { labDemoQuestion, type ComparisonView } from '../../shared/comparison.ts';
import type { ChatMessage, EvidenceSource, MemoryView, Selection } from '../../shared/events.ts';
import { copies } from '../../shared/copies.ts';
import { webUrl } from '../../shared/url.ts';
import { changeLab, getConversation, getConversations, getHealth, getLab, newConversation, Refused, streamTurn, type LabAction, type LabView, type Workspace } from './api.ts';
import { LabPanel } from './LabPanel.tsx';
import { SourceLink } from './SourceLink.tsx';
import { ThenVsNow } from './ThenVsNow.tsx';

type Conversation = Awaited<ReturnType<typeof getConversations>>[number];
type Health = Awaited<ReturnType<typeof getHealth>>;
type Transient = { question: string; answer: string; sources: EvidenceSource[]; withheld?: number; memory?: MemoryView; comparison?: ComparisonView; searches: Record<string, { query: string; result?: string }> };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Continuum could not complete the request.';

function updateUrl(id: string | null, workspace: Workspace) {
  const url = new URL(window.location.href);
  if (workspace === 'lab') url.searchParams.set('workspace', 'lab');
  else url.searchParams.delete('workspace');
  if (id) url.searchParams.set('conversation', id);
  else url.searchParams.delete('conversation');
  history.replaceState(null, '', url);
}

function statusLabel(message: ChatMessage) {
  if (message.terminalCode === 'INTERRUPTED') return 'Interrupted';
  if (message.terminalCode === 'DEADLINE') return 'Time limit · Partial';
  if (message.status === 'cancelled') return 'Stopped';
  if (message.status === 'partial') return 'Partial';
  if (message.status === 'error') return message.terminalCode ?? 'Error';
  return null;
}

function AssistantText({ content }: { content: string }) {
  return <div className="markdown"><Markdown skipHtml disallowedElements={['img']}
    urlTransform={(value) => webUrl(value) ? value : ''}
    components={{ a: ({ href, children }) => href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span> }}>
    {content}
  </Markdown></div>;
}

function Sources({ sources }: { sources: EvidenceSource[] }) {
  if (!sources.length) return null;
  const repeated = copies(sources);
  return <section className="sources" aria-label="Sources">
    <h3>Sources</h3>
    {sources.map((source) => <details key={source.ref}>
      <summary>{source.ref} · {source.title} <small>{source.domain}</small>{repeated.has(source.ref) && <small> · repeats {repeated.get(source.ref)}, not a separate source</small>}</summary>
      <p>Retrieved <time dateTime={source.retrievedAt}>{dateFormat.format(new Date(source.retrievedAt))}</time>
        {source.domainMatch === 'exact' && ' · Site name matches'}</p>
      <p>{source.publishedAt ? <>Published <time dateTime={source.publishedAt}>{dateFormat.format(new Date(source.publishedAt))}</time></> : 'Publication date unknown'}</p>
      {source.sentences.map((sentence, index) => <p key={index}><strong>{source.ref}.{index + 1}</strong> {sentence}</p>)}
      {source.url && <SourceLink url={source.url}>Open source</SourceLink>}
    </details>)}
  </section>;
}

// Older messages carry this note in their text.
function Withheld({ count, content = '' }: { count?: number; content?: string }) {
  if (!count || content.includes('I left out')) return null;
  return <p className="detail">{count === 1 ? '1 drafted statement was' : count + ' drafted statements were'} left out because the sources did not support {count === 1 ? 'it' : 'them'}.</p>;
}

function MemoryReferences({ memory, open, busy }: { memory?: MemoryView; open: (id: string) => void; busy: boolean }) {
  // While a choice is open, its own buttons already list the first matches.
  const shown = memory?.state === 'AMBIGUOUS' ? [] : memory?.episodes ?? [];
  const more = memory?.more ?? [];
  if (!memory || !shown.length && !more.length) return null;
  const times = new Intl.DateTimeFormat(undefined, { timeZone: memory.tz, dateStyle: 'medium', timeStyle: 'short' });
  const entry = (episode: MemoryView['episodes'][number]) => <div key={episode.messageId}>
    <button type="button" disabled={busy} onClick={() => open(episode.conversationId)}>Open {episode.title}</button>
    <p><time dateTime={episode.logicalAt}>{times.format(new Date(episode.logicalAt))}</time> · {memory.tz}
      {episode.origin !== 'real' && ' · ' + episode.origin}</p>
    <p>{episode.preview}</p>
    {!!episode.refs.length && <p>{episode.refs.join(', ')}</p>}
  </div>;
  return <section className="sources" aria-label="Past conversations">
    <h3>Past conversations</h3>
    {shown.map(entry)}
    {more.length > 0 && <details><summary>More matching conversations ({more.length})</summary>{more.map(entry)}</details>}
  </section>;
}

export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>('live');
  const [lab, setLab] = useState<LabView | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [saved, setSaved] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [transient, setTransient] = useState<Transient | null>(null);
  const [status, setStatus] = useState('');
  const controller = useRef<AbortController | null>(null);
  // A message whose fate is unknown. Sending it again uses the same ID, so the server cannot store it twice.
  const unsent = useRef<{ id: string; text: string; clientTurnId: string } | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const busy = loading || transient !== null;

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const state = await getHealth();
        const query = new URLSearchParams(location.search);
        const initial: Workspace = state.lab.enabled && query.get('workspace') === 'lab' ? 'lab' : 'live';
        const [list, labState] = await Promise.all([getConversations(initial), initial === 'lab' ? getLab() : null]);
        if (!mounted) return;
        setHealth(state);
        setWorkspace(initial);
        setLab(labState);
        setConversations(list);
        const id = query.get('conversation');
        if (id && list.some((item) => item.id === id)) {
          const detail = await getConversation(id);
          if (!mounted) return;
          setSaved(detail.messages);
          setSelected(id);
        } else if (id) {
          updateUrl(null, initial);
        }
      } catch (failure) {
        if (mounted) setError(errorMessage(failure));
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; controller.current?.abort(); };
  }, []);

  useEffect(() => {
    if (transient) end.current?.scrollIntoView({ block: 'nearest' });
  }, [transient]);

  async function open(id: string | null) {
    if (busy || controller.current) return;
    setLoading(true);
    setError('');
    setStatus('');
    try {
      const detail = id ? await getConversation(id) : null;
      setSaved(detail?.messages ?? []);
      setSelected(id);
      updateUrl(id, workspace);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoading(false);
      composer.current?.focus();
    }
  }

  function clearChat(next: Workspace) {
    setSaved([]);
    setSelected(null);
    updateUrl(null, next);
  }

  async function switchTo(next: Workspace) {
    if (busy || controller.current || next === workspace) return;
    setLoading(true);
    setError('');
    setStatus('');
    try {
      const [list, labState] = await Promise.all([getConversations(next), next === 'lab' ? getLab() : null]);
      setConversations(list);
      setLab(labState);
      setWorkspace(next);
      clearChat(next);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally { setLoading(false); }
  }

  async function updateLab(action: LabAction) {
    if (busy || controller.current) return;
    setLoading(true);
    setError('');
    setStatus('');
    try {
      setLab(await changeLab(action));
      if (action.action === 'reset') clearChat('lab');
      setStatus('Timeline Lab updated');
    } catch (failure) {
      setError(errorMessage(failure));
    }
    // Another tab may have changed the Lab, so a rejected action also refreshes what is shown.
    try {
      const [list, labState] = await Promise.all([getConversations('lab'), getLab()]);
      setConversations(list);
      setLab(labState);
      if (selected && !list.some((item) => item.id === selected)) clearChat('lab');
    } catch (failure) {
      setError(errorMessage(failure));
    } finally { setLoading(false); }
  }

  async function submit(event?: FormEvent, selectedOption?: Selection & { label: string }, preset?: string) {
    event?.preventDefault();
    const selection = selectedOption && { clarificationId: selectedOption.clarificationId, optionIndex: selectedOption.optionIndex };
    const question = selectedOption ? 'Selected: ' + selectedOption.label : preset ?? text.trim();
    // A preset question always starts its own chat.
    const target = preset ? null : selected;
    if (busy || controller.current || (readOnly && !preset) || !question) return;
    const abort = new AbortController();
    controller.current = abort;
    setError('');
    if (preset) setSaved([]);
    else setText('');
    setStatus('Waiting for a response');
    setTransient({ question, answer: '', sources: [], searches: {} });
    let id = target;
    let accepted = false;
    let refused = false;
    let clientTurnId: string = crypto.randomUUID();
    try {
      if (!id) {
        id = await newConversation(workspace);
        setSelected(id);
        updateUrl(id, workspace);
      }
      if (unsent.current?.id === id && unsent.current.text === question) clientTurnId = unsent.current.clientTurnId;
      unsent.current = null;
      await streamTurn({ id, text: question, clientTurnId, selection }, abort.signal, (event) => {
        accepted = true;
        const append = (text: string) => setTransient((turn) => turn ? {
          ...turn, answer: turn.answer + (turn.answer ? '\n\n' : '') + text,
        } : turn);
        if (event.type === 'answer.delta') {
          setStatus('Receiving response');
          setTransient((turn) => turn ? { ...turn, answer: turn.answer + event.text } : turn);
        } else if (event.type === 'turn.started') {
          if (event.route === 'reverify') setStatus('Rechecking an earlier answer');
        } else if (event.type === 'comparison') {
          setTransient((turn) => turn ? { ...turn, comparison: event.comparison } : turn);
        } else if (event.type === 'memory') {
          setTransient((turn) => turn ? { ...turn, memory: event } : turn);
        } else if (event.type === 'answer.direct') {
          append(event.text);
        } else if (event.type === 'clarify') {
          append(event.question);
          setStatus('Choose a past conversation');
        } else if (event.type === 'search.started') {
          setStatus('Searching the web');
          setTransient((turn) => turn ? { ...turn, searches: { ...turn.searches, [event.queryId]: { query: event.query } } } : turn);
        } else if (event.type === 'search.finished') {
          setTransient((turn) => {
            const search = turn?.searches[event.queryId];
            return turn && search ? { ...turn, searches: { ...turn.searches, [event.queryId]: {
              ...search, result: event.error ? 'Search unavailable' : event.resultCount + ' results',
            } } } : turn;
          });
        } else if (event.type === 'sources') {
          setTransient((turn) => turn ? { ...turn, sources: event.sources } : turn);
        } else if (event.type === 'answer.sentence') {
          setStatus('Receiving response');
          append(event.text + (event.refs.length ? ' [' + event.refs.join(', ') + ']' : ' (no source)'));
        } else if (event.type === 'answer.withheld') {
          setTransient((turn) => turn ? { ...turn, withheld: event.count } : turn);
        } else if (event.type === 'turn.error') {
          setError(event.code + ' · ' + event.message);
          setStatus('Turn ended');
        } else if (event.type === 'turn.completed') setStatus('Response saved');
      });
    } catch (failure) {
      // A duplicate means that an earlier try did arrive.
      if (failure instanceof Refused) { if (failure.code === 'DUPLICATE_TURN') accepted = true; else refused = true; }
      if (abort.signal.aborted) setStatus('Response stopped');
      else setError(errorMessage(failure));
    } finally {
      let refreshed: ChatMessage[] | undefined;
      if (id) {
        try {
          let detail = await getConversation(id);
          for (let retry = 0; retry < 10 && detail.messages.at(-1)?.status === 'streaming'; retry++) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
            detail = await getConversation(id);
          }
          refreshed = detail.messages;
          // Without a reply, only the stored conversation shows whether the message arrived.
          const before = new Set(saved.map((message) => message.id));
          if (!refused) accepted ||= refreshed.some((message) => message.role === 'user' && message.content === question && !before.has(message.id));
          setConversations(await getConversations(workspace));
          if (workspace === 'lab') setLab(await getLab());
        } catch (failure) {
          setError(errorMessage(failure));
        }
      }
      if (!accepted && !preset && !selection) {
        if (id && !refused) unsent.current = { id, text: question, clientTurnId };
        // Anything typed in the meantime is kept too.
        setText((typed) => typed ? question + '\n\n' + typed : question);
      }
      controller.current = null;
      if (refreshed) setSaved(refreshed);
      setTransient(null);
      composer.current?.focus();
    }
  }

  function handleKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape' && controller.current) {
      event.preventDefault();
      controller.current.abort();
    }
  }

  const active = conversations.find((conversation) => conversation.id === selected);
  const workspaceName = workspace === 'lab' ? 'Timeline Lab' : 'Live';
  const readOnly = active?.origin === 'sample';
  return (
    <div className="app" onKeyDown={handleKeys}>
      <aside className="sidebar" aria-label={workspaceName + ' conversations'}>
        <div className="brand"><span className="mark" aria-hidden="true">C</span><span>Continuum</span></div>
        {health?.lab.enabled && <div className="switch" role="group" aria-label="Workspace">
          <button type="button" aria-pressed={workspace === 'live'} disabled={busy} onClick={() => void switchTo('live')}>Live</button>
          <button type="button" aria-pressed={workspace === 'lab'} disabled={busy} onClick={() => void switchTo('lab')}>Timeline Lab</button>
        </div>}
        <button className="new-chat" disabled={busy} onClick={() => void open(null)}><span aria-hidden="true">＋</span> New chat</button>
        <nav className="history" aria-label="Conversation history">
          <h2>{workspaceName} conversations</h2>
          {conversations.map((item, index) => {
            const day = dayFormat.format(new Date(item.updatedLogicalAt));
            const previous = conversations[index - 1];
            return <div key={item.id}>
              {(!previous || day !== dayFormat.format(new Date(previous.updatedLogicalAt))) && <p className="day">{day}</p>}
              <button disabled={busy} aria-current={selected === item.id ? 'page' : undefined} title={item.title} onClick={() => void open(item.id)}>{item.origin === 'sample' && <span className="badge">Sample</span>} {item.title}</button>
            </div>;
          })}
        </nav>
      </aside>
      <main className="workspace">
        <header className="topbar"><span className="live"><span aria-hidden="true" />{workspaceName}</span><span className="thread-title">{active?.title ?? 'New conversation'}</span></header>
        {workspace === 'lab' && lab && <LabPanel lab={lab} busy={busy} change={(action) => void updateLab(action)} demo={() => void submit(undefined, undefined, labDemoQuestion)} />}
        {health?.fakeMode && <p role="status" className="banner fake">FAKE PROVIDERS: responses are scripted test fixtures</p>}
        {health?.providers.model === 'missing_key' && <p role="status" className="banner">Live AI is unavailable. Set <code>GEMINI_API_KEY</code> in the server’s <code>.env</code> and run provider qualification. You can still open saved chats, use Timeline Lab and ask about past dates.</p>}
        <div className="transcript">
          {saved.length === 0 && !transient ? (
            <div className="empty"><div className="empty-mark" aria-hidden="true">C</div><h1>Start a conversation</h1><p>{workspace === 'lab' ? 'Lab chats use the simulated date and stay separate from Live.' : 'Your chats are saved on this device.'}</p></div>
          ) : (
            <section className="messages" aria-label="Chat messages">
              {saved.map((message) => <article className={'message ' + message.role} key={message.id}>
                <header><strong>{message.role === 'user' ? 'You' : 'Continuum'}</strong><time dateTime={message.logicalAt}>{dateFormat.format(new Date(message.logicalAt))}</time>{workspace === 'lab' && <small>Simulated · recorded <time dateTime={message.recordedAt}>{dateFormat.format(new Date(message.recordedAt))}</time></small>}{message.origin !== 'real' && <span className="badge">{message.origin === 'fake' ? 'Fake' : 'Sample'}</span>}</header>
                {message.content && (message.role === 'assistant' ? <AssistantText content={message.content} /> : <p>{message.content}</p>)}
                <Withheld count={message.stats?.withheld} content={message.content} />
                {message.comparison && <ThenVsNow view={message.comparison} evidence={message.evidence ?? []} open={(id) => void open(id)} busy={busy} simulated={workspace === 'lab'} />}
                <Sources sources={message.evidence ?? []} />
                {message.clarification ? <div className="sources" role="group" aria-label="Clarification choices">
                  {message.clarification.options.map((option) => <div key={option.index}>
                    <button type="button" disabled={busy} onClick={() => void submit(undefined, { label: option.label, optionIndex: option.index,
                      clarificationId: message.clarification!.clarificationId })}>{option.label}</button>
                    <p><time dateTime={option.logicalAt}>{dateFormat.format(new Date(option.logicalAt))}</time> · {option.preview}</p>
                  </div>)}
                </div> : null}
                {!message.comparison && <MemoryReferences memory={message.stats?.memory} open={(id) => void open(id)} busy={busy} />}
                {statusLabel(message) && <span className="badge state">{statusLabel(message)}</span>}
              </article>)}
              {transient && <>
                <article className="message user"><header><strong>You</strong></header><p>{transient.question}</p></article>
                <article className="message assistant">
                  <header><strong>Continuum</strong></header>
                  {Object.keys(transient.searches).length > 0 && <ul className="search-progress" aria-label="Search progress" aria-live="polite">
                    {Object.entries(transient.searches).map(([id, item]) => <li key={id}>{item.result ?? 'Searching'} · {item.query}</li>)}
                  </ul>}
                  <p className="stream-text">{transient.answer || 'Waiting for response…'}</p>
                  <Withheld count={transient.withheld} />
                  {transient.comparison && <ThenVsNow view={transient.comparison} evidence={transient.sources} open={(id) => void open(id)} busy={busy} simulated={workspace === 'lab'} />}
                  <Sources sources={transient.sources} />
                  {!transient.comparison && <MemoryReferences memory={transient.memory} open={(id) => void open(id)} busy={busy} />}
                </article>
              </>}
              <div ref={end} />
            </section>
          )}
        </div>
        <footer className="composer-area">
          <div className="composer-content">
            {error && <p role="alert" className="error">{error}</p>}
            {readOnly && <p>Sample conversations are read-only. Start a new chat to ask about them.</p>}
            <form className="composer" onSubmit={(event) => void submit(event)}>
              <label className="sr-only" htmlFor="message">Message</label>
              <textarea id="message" ref={composer} value={text} maxLength={8000} rows={2} disabled={readOnly} placeholder="Message Continuum…" onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void submit();
                  }
                }} />
              {transient ? <button type="button" className="send" onClick={() => controller.current?.abort()}>Stop</button> : <button className="send" disabled={loading || readOnly || !text.trim()}>Send <span aria-hidden="true">↑</span></button>}
            </form>
            <p className="keyboard">Enter to send · Shift+Enter for a new line</p>
            <span role="status" aria-live="polite" className="sr-only">{status}</span>
          </div>
        </footer>
      </main>
    </div>
  );
}
