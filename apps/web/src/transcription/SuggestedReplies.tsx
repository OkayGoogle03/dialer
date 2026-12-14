import type { Suggestion } from './suggest';

/** Answers to read out or put in your own words. Nothing is sent or spoken to the customer by the system. */
export function SuggestedReplies({ suggestion, name }: { suggestion: Suggestion; name: string }) {
  return (
    <section className="replies" aria-label="Suggested replies" aria-live="polite">
      <p className="replies-said">{name} said: <q lang="mul">{suggestion.said}</q></p>
      {suggestion.topics.map((t) => (
        <div key={t.id}>
          <h4>{t.topic}</h4>
          <ul>{t.replies.map((r, i) => <li key={i} lang="mul">{r}</li>)}</ul>
        </div>
      ))}
    </section>
  );
}
