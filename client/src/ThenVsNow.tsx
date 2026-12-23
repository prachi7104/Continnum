// Shows a stored comparison: what was said then, what sources say now, and the verdict that code assigned.
import { verdictLabel, type ComparisonRow, type ComparisonView, type Observation } from '../../shared/comparison.ts';
import type { EvidenceSource } from '../../shared/events.ts';
import { SourceLink } from './SourceLink.tsx';

const standings: Record<string, string> = { statement: 'said without a stored source', evidence_backed: 'said with a stored source, but a detail is missing',
  comparable_observation: 'said with a stored source', incomplete: 'unclear what it was about' };
const reasons: Record<string, string> = {
  search_failed: 'The search for this failed.', not_configured: 'Live AI is not configured.', model_unavailable: 'The AI model stopped before checking this.', time_limit: 'Time ran out before this was checked.',
  output_invalid: "The model's comparison could not be read.", output_truncated: "The model's comparison ended before this fact.", sample_not_searched: 'No authored current data exists for this sample.',
  no_current_source: 'No current source was found that states this.', not_returned_by_model: 'The model did not check this fact.', no_earlier_value: 'There is no supported earlier value.',
  citation_not_allowed: 'A citation pointed to the wrong place and was ignored.', value_not_in_source: 'The cited source does not state the proposed value.', entity_not_in_source: 'The cited source does not name this subject.',
  entity_value_mismatch: 'The cited value belongs to another subject.', attribute_value_mismatch: 'The cited value describes something else.', attribute_not_in_source: 'The cited source does not mention this attribute.',
  instruction_in_source: 'The cited text tells the reader what to say, so it was not used as a fact.', ambiguous_earlier_value: 'It is unclear which earlier value this belongs to.',
  copied_sources: 'Some of these pages repeat the same text, so they count as one source.',
  more_sources_read: 'Includes other pages that I retrieved and the model did not cite.', published_long_ago: 'A cited page was published more than a year before it was fetched.',
  negated: 'The cited source denies it.', not_current: 'The cited source describes a past or future value.', recency_not_stated: 'The source does not say this is the latest.',
  relation_unconfirmed: 'The relationship could not be confirmed from the wording.', ambiguous_list: 'The source lists values without making clear which is which.',
  value_kind_mismatch: 'The two values measure different things.', text_not_equivalent: 'The wording is too different to compare.', precision_mismatch: 'The values are given at different precision.',
  bound_not_exact: 'One side is only a limit, such as “from”.', other_offers_ignored: 'Other plans or offers were also found and left out.', currency_symbol_assumed: '“$” was read as US dollars.',
  numeric_claim_mismatch: "The model misread the number, so the source's own number was used.", retrieval_times_out_of_order: 'The retrieval times are out of order.',
};
const gaps = { not_extracted: 'Not checked.', partly_extracted: 'Only the values in the rows above were checked.', too_long: 'Too long to check.' };
const keys: Record<string, string> = { currency: 'currency', period: 'billing period', variant: 'plan', offer: 'commitment or offer', unit: 'unit', region: 'region', conditions: 'conditions', bound: 'exact amount' };
function explain(reason: string) {
  const [kind, key] = reason.split(':');
  const name = keys[key] ?? key;
  if (kind === 'qualifier_mismatch') return 'The ' + name + ' differs.';
  if (kind === 'qualifier_unknown') return 'The ' + name + ' is stated on one side only or not at all.';
  if (kind === 'qualifier_unconfirmed') return 'The ' + name + ' is stated on one side only.';
  return reasons[reason];
}

type Formats = { conversation: (iso: string) => string; real: (iso: string) => string };
const qualifiers = (item: Observation) => [item.variant && item.variant + ' plan', item.value.currency && item.value.currency !== '$' && item.value.currency, item.unit && item.value.kind === 'money' && 'per ' + item.unit,
  item.period && (['month', 'year'].includes(item.period) ? 'per ' + item.period : item.period.replace('_', ' ')), ...item.offers.map((offer) => offer.replace('_', ' ')), item.region, ...item.conditions].filter(Boolean).join(' · ');

function Current({ item, evidence, view, formats }: { item: Observation; evidence: EvidenceSource[]; view: ComparisonView; formats: Formats }) {
  return <li><strong>{item.value.raw}</strong>{qualifiers(item) && <span> ({qualifiers(item)})</span>}
    {item.refs.map((ref) => {
      const name = ref.split('.')[0];
      const source = evidence.find((entry) => entry.ref === name);
      const sample = view.sampleSources.find((entry) => entry.ref === name);
      return <span className="then-now-source" key={ref}>{ref} · {source ? <SourceLink url={source.url}>{source.title}</SourceLink> : sample ? sample.title + ' (not a web page)' : 'source'}</span>;
    })}
    <span className="detail">“{item.sourceText}” {item.retrievedAt ? 'Fetched ' + formats.real(item.retrievedAt) : 'Authored sample, never retrieved'}{item.publishedAt ? ' · published ' + formats.real(item.publishedAt) : item.retrievedAt && ' · publication date unknown'}
      {item.retrievedAt && item.applicable.freshness === 'undated' && '. The page does not say when this was true.'}</span>
  </li>;
}

function Row({ row, view, evidence, formats }: { row: ComparisonRow; view: ComparisonView; evidence: EvidenceSource[]; formats: Formats }) {
  const claim = view.claims.find(({ id }) => id === row.claimId);
  const baseline = view.baselines.find(({ messageId }) => messageId === claim?.messageId);
  const earlier = claim ? baseline?.sources.filter(({ ref }) => claim.evidenceRefs.some((used) => used.split('.')[0] === ref)) ?? [] : [];
  const notes = row.reasons.map(explain).filter(Boolean);
  const label = [row.entity || 'Earlier fact', row.attribute].filter(Boolean).join(' · ');
  return <li className="then-now-row">
    <h4>{label} <span className="badge" data-verdict={row.verdict}>{verdictLabel(row)}</span></h4>
    <p>{row.statement}</p>
    <dl>
      <dt>Then</dt>
      <dd>{claim ? <>“{claim.text}”{row.then && qualifiers(row.then) && <span> ({qualifiers(row.then)})</span>}
        <span className="detail">{baseline?.origin === 'sample' ? 'Authored sample answer' : 'My earlier answer, ' + standings[claim.standing]} · conversation date {formats.conversation(claim.statedAtLogical)}</span>
        {earlier.map((source) => <span className="then-now-source" key={source.ref}>Earlier source: <SourceLink url={source.url}>{source.title || source.domain}</SourceLink>, fetched {formats.real(source.retrievedAt)}</span>)}
      </> : 'Nothing earlier on record.'}</dd>
      <dt>Now</dt>
      <dd>{row.now.length ? <ul>{row.now.map((item) => <Current key={item.refs.join() + item.value.raw} item={item} evidence={evidence} view={view} formats={formats} />)}</ul> : 'No supported current value.'}</dd>
      {row.basis && <><dt>Based on</dt><dd>{row.basis === 'evidence' ? 'Stored earlier sources and current sources' : 'What the earlier answer said, not a stored source for it'}</dd></>}
    </dl>
    {notes.length > 0 && <ul className="detail" aria-label="Why">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
  </li>;
}

export function ThenVsNow({ view, evidence, open, busy, simulated }: { view: ComparisonView; evidence: EvidenceSource[]; open: (id: string) => void; busy: boolean; simulated: boolean }) {
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const formats: Formats = { conversation: (iso) => date.format(new Date(iso)) + (simulated ? ' (simulated)' : ''), real: (iso) => time.format(new Date(iso)) };
  const { requested, validated, comparable, conflicting, unsupported, missing, extracted } = view.coverage;
  return <section className="sources then-now" aria-label="Then vs Now">
    <h3>Then vs Now {view.source === 'sample' && <span className="badge">Sample</span>}</h3>
    {view.source === 'sample' && <p>Demonstration with authored, fictional data on both sides. The verdicts are computed, but nothing was searched.</p>}
    <p><strong>{view.headline}</strong></p>
    <p className="detail">Coverage: {extracted !== undefined && extracted + ' values found in the earlier answer · '}{requested} facts to check · {validated} with a current value · {comparable} comparable · {conflicting} conflicting · {unsupported} unsupported · {missing} not checked</p>
    <ol>{view.rows.map((row, index) => <Row key={index} row={row} view={view} evidence={evidence} formats={formats} />)}</ol>
    {view.unchecked.length > 0 && <details><summary>Earlier statements not fully checked ({view.unchecked.length})</summary>
      <p className="detail">I can only pick out facts written in forms I recognise, so other facts may be missing from this list too.</p>
      <ul>{view.unchecked.map((item, index) => <li key={index}>“{item.text}” {gaps[item.reason]}</li>)}</ul></details>}
    {view.unrequested.length > 0 && <details><summary>Also found, not counted ({view.unrequested.length})</summary>
      <ul>{view.unrequested.map((row, index) => <li key={index}>{row.entity}: {verdictLabel(row)}. {row.statement}</li>)}</ul></details>}
    <p>Compared with: {view.baselines.map((item) => <span key={item.messageId}><button type="button" disabled={busy} onClick={() => open(item.conversationId)}>Open {item.title || 'earlier conversation'}</button> {formats.conversation(item.logicalAt)} </span>)}</p>
  </section>;
}
