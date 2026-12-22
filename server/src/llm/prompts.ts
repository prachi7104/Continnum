// Supplies the model with the conversation date and time zone.
export function systemPrompt(logicalNow: Date, tz: string, research = false, liveNow?: Date): string {
  const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: tz }).format(logicalNow);
  return 'You are Continuum, a helpful chat assistant. The conversation date is ' + date +
    ' in ' + tz + '. Be concise. ' +
    (liveNow ? 'This date is simulated. Web evidence is fetched live on ' + liveNow.toISOString().slice(0, 10) +
      ' and describes the real present, so never present it as evidence from the simulated date. ' : '') + (research ? 'Use the supplied research tools and evidence when appropriate.'
      : 'You have no live web access in this chat.');
}
