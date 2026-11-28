import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase.js';
import { useNow } from '../hooks.js';
import { revealTime, formatDate } from '../time.js';
import { AnswerCard, useRevealedAnswer } from './Today.jsx';

const PAGE = 15;

function ArchiveItem({ cid, round, me, partner }) {
  const mine = useRevealedAnswer(cid, round.n, me.uid, true);
  const theirs = useRevealedAnswer(cid, round.n, partner.uid, true);
  return (
    <article className="card archive-item">
      <div className="row between">
        <span className="muted small">{formatDate(round.completedAt.toDate())}</span>
        <span className="muted small">#{round.n}</span>
      </div>
      <h3 className="question small">{round.question}</h3>
      <div className="answers">
        <AnswerCard name={me.name} answer={mine} mine />
        <AnswerCard name={partner.name} answer={theirs} />
      </div>
    </article>
  );
}

export default function Archive({ cid, me, partner }) {
  const now = useNow(60000);
  const [count, setCount] = useState(PAGE);
  const [rounds, setRounds] = useState(undefined);
  const [hasMore, setHasMore] = useState(false);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, 'couples', cid, 'rounds'), orderBy('n', 'desc'), limit(count + 1)),
        (snap) => {
          const all = snap.docs.map((d) => d.data({ serverTimestamps: 'estimate' }));
          setHasMore(all.length > count);
          setRounds(all.slice(0, count));
        },
        () => setRounds([]),
      ),
    [cid, count],
  );

  if (rounds === undefined) {
    return (
      <div className="center-pad">
        <div className="loader" aria-label="טוען" />
      </div>
    );
  }

  const done = rounds.filter((r) => r.completedAt && now >= revealTime(r.completedAt.toDate()));

  return (
    <div className="stack">
      <h2 className="section-title">כל מה שעניתם</h2>
      {done.length === 0 && (
        <div className="empty">
          <p>עוד אין כאן כלום.</p>
          <p className="muted">אחרי שתענו שניכם על שאלה והתשובות ייפתחו, היא תופיע כאן.</p>
        </div>
      )}
      {done.map((r) => (
        <ArchiveItem key={r.n} cid={cid} round={r} me={me} partner={partner} />
      ))}
      {hasMore && (
        <button className="btn ghost wide" onClick={() => setCount((c) => c + PAGE)}>
          עוד
        </button>
      )}
    </div>
  );
}
