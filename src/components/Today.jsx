import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from '../firebase.js';
import {
  openRound,
  submitAnswer,
  getAnswer,
  previousRoundWithQuestion,
  addCustomQuestion,
  deleteCustomQuestion,
} from '../data.js';
import { useDocPath, useNow } from '../hooks.js';
import { revealTime, nextRoundTime, formatWhen, formatDate, daysToWeekend } from '../time.js';
import Sheet from './Sheet.jsx';
import { IconClock, IconEdit, IconLock, IconPlus, IconTrash } from './Icons.jsx';

function useLatestRound(cid) {
  const [round, setRound] = useState(undefined);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, 'couples', cid, 'rounds'), orderBy('n', 'desc'), limit(1)),
        (snap) => {
          const d = snap.docs[0];
          setRound(d ? d.data({ serverTimestamps: 'estimate' }) : null);
        },
        () => setRound(null),
      ),
    [cid],
  );
  return round;
}

// Loads an answer that is allowed only after the reveal time. The phone clock
// may be a little ahead of the server, so a refusal is retried.
export function useRevealedAnswer(cid, n, uid, enabled) {
  const [answer, setAnswer] = useState(undefined);
  useEffect(() => {
    setAnswer(undefined);
    if (!enabled) return undefined;
    let cancelled = false;
    let timer;
    const load = (tries) =>
      getAnswer(cid, n, uid)
        .then((a) => !cancelled && setAnswer(a))
        .catch(() => {
          if (!cancelled && tries < 10) timer = setTimeout(() => load(tries + 1), 10000);
        });
    load(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cid, n, uid, enabled]);
  return answer;
}

export function AnswerCard({ name, answer, mine }) {
  return (
    <div className={mine ? 'answer mine' : 'answer'}>
      <div className="answer-name">{name}</div>
      <p className="answer-text">{answer ? answer.text : '...'}</p>
    </div>
  );
}

function WeekendChip({ now }) {
  const d = daysToWeekend(now);
  const label = d === 0 ? 'סופ״ש' : d === 1 ? 'מחר סופ״ש' : `עוד ${d} ימים לסופ״ש`;
  return <div className="chip">{label}</div>;
}

function AnswerForm({ initial = '', onSubmit, onCancel, submitLabel }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="answer-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setBusy(true);
        setError('');
        try {
          await onSubmit(text);
        } catch {
          setError('השמירה לא הצליחה. כדאי לבדוק את החיבור ולנסות שוב.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="התשובה שלך..."
        rows={4}
        maxLength={2000}
        aria-label="התשובה שלך"
      />
      {error && <p className="error">{error}</p>}
      <div className="row end">
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            ביטול
          </button>
        )}
        <button className="btn primary" disabled={busy || !text.trim()}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

function PastAnswers({ cid, round, me, partner }) {
  const [prev, setPrev] = useState(null);
  useEffect(() => {
    previousRoundWithQuestion(cid, round)
      .then(setPrev)
      .catch(() => {});
  }, [cid, round]);
  const mine = useRevealedAnswer(cid, prev?.n, me.uid, !!prev);
  const theirs = useRevealedAnswer(cid, prev?.n, partner.uid, !!prev);
  if (!prev) return null;
  return (
    <section className="card past">
      <h3>בפעם הקודמת ששאלנו את זה</h3>
      <p className="muted small">{formatDate(prev.completedAt.toDate())}</p>
      <div className="answers">
        <AnswerCard name={me.name} answer={mine} mine />
        <AnswerCard name={partner.name} answer={theirs} />
      </div>
    </section>
  );
}

function CustomQuestions({ cid, me, partner, onClose }) {
  const [items, setItems] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(
    () =>
      onSnapshot(query(collection(db, 'couples', cid, 'custom'), where('usedIn', '==', null)), (snap) =>
        setItems(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      ),
    [cid],
  );
  const mine = items.filter((q) => q.uid === me.uid);
  const theirs = items.length - mine.length;
  return (
    <Sheet title="שאלה משלך" onClose={onClose}>
      <p className="muted">
        השאלות שמוסיפים נכנסות לתור ומקבלות עדיפות על פני המאגר. הן נשארות הפתעה עד שמגיע תורן.
      </p>
      <form
        className="answer-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await addCustomQuestion(cid, me.uid, text);
            setText('');
          } finally {
            setBusy(false);
          }
        }}
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          maxLength={300}
          placeholder="מה היית רוצה לשאול?"
          aria-label="שאלה חדשה"
        />
        <div className="row end">
          <button className="btn primary" disabled={busy || text.trim().length < 3}>
            הוספה לתור
          </button>
        </div>
      </form>
      {mine.length > 0 && (
        <ul className="custom-list">
          {mine.map((q) => (
            <li key={q.id}>
              <span>{q.text}</span>
              <button className="icon-btn" aria-label="מחיקה" onClick={() => deleteCustomQuestion(cid, q.id)}>
                <IconTrash size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {theirs > 0 && (
        <p className="note">
          יש בתור עוד {theirs === 1 ? 'שאלה אחת' : `${theirs} שאלות`} של {partner.name}. הפתעה.
        </p>
      )}
    </Sheet>
  );
}

export default function Today({ cid, me, partner }) {
  const now = useNow(20000);
  const round = useLatestRound(cid);
  const [editing, setEditing] = useState(false);
  const [showCustom, setShowCustom] = useState(false);

  const completedAt = round?.completedAt?.toDate?.() ?? null;
  const nextAt = completedAt ? nextRoundTime(completedAt) : null;
  const needsOpen = round === null || (!!nextAt && now >= nextAt);

  // Open the first round, or the next one once its time has come.
  useEffect(() => {
    if (!needsOpen) return undefined;
    let cancelled = false;
    let timer;
    const attempt = (tries) =>
      openRound(cid, round).catch(() => {
        if (!cancelled && tries < 8) timer = setTimeout(() => attempt(tries + 1), 15000);
      });
    attempt(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsOpen, cid, round?.n]);

  const n = round?.n;
  const myAnswer = useDocPath(n ? `couples/${cid}/rounds/${n}/answers/${me.uid}` : null);
  const answered = round?.answered || [];
  const iAnswered = answered.includes(me.uid);
  const theyAnswered = answered.includes(partner.uid);
  const complete = answered.length === 2 && !!completedAt;
  const revealAt = complete ? revealTime(completedAt) : null;
  const revealed = complete && now >= revealAt;
  const partnerAnswer = useRevealedAnswer(cid, n, partner.uid, revealed);

  useEffect(() => setEditing(false), [n]);

  if (!round) {
    return (
      <div className="center-pad">
        <div className="loader" aria-label="טוען" />
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="row between">
        <WeekendChip now={now} />
        <span className="muted small">שאלה מספר {round.n}</span>
      </div>

      <section className="card question-card">
        {round.source === 'custom' && <div className="tag">שאלה מהתור שלכם</div>}
        <h2 className="question">{round.question}</h2>

        {!iAnswered && (
          <>
            <p className="status">
              {theyAnswered
                ? `התשובה של ${partner.name} כבר כאן, נעולה. היא תיפתח אחרי שגם התשובה שלך תיכנס.`
                : 'אף אחד עוד לא ענה. אפשר להתחיל.'}
            </p>
            <AnswerForm submitLabel="שליחת תשובה" onSubmit={(t) => submitAnswer(cid, round.n, me.uid, t)} />
          </>
        )}

        {iAnswered && !complete && (
          <>
            {editing ? (
              <AnswerForm
                initial={myAnswer?.text || ''}
                submitLabel="שמירה"
                onCancel={() => setEditing(false)}
                onSubmit={async (t) => {
                  await submitAnswer(cid, round.n, me.uid, t);
                  setEditing(false);
                }}
              />
            ) : (
              <div className="answers">
                <div className="answer mine">
                  <div className="answer-name row between">
                    <span>{me.name}</span>
                    <button className="icon-btn small" onClick={() => setEditing(true)} aria-label="עריכת התשובה">
                      <IconEdit size={18} />
                    </button>
                  </div>
                  <p className="answer-text">{myAnswer?.text ?? '...'}</p>
                </div>
                <div className="answer locked">
                  <IconLock size={20} />
                  <span>מחכים לתשובה של {partner.name}</span>
                </div>
              </div>
            )}
            <p className="muted small">אפשר לערוך את התשובה עד שמגיעה התשובה של {partner.name}.</p>
          </>
        )}

        {complete && !revealed && (
          <>
            <div className="answers">
              <AnswerCard name={me.name} answer={myAnswer} mine />
              <div className="answer locked">
                <IconClock size={20} />
                <span>התשובות ייפתחו {formatWhen(revealAt, now)}</span>
              </div>
            </div>
          </>
        )}

        {revealed && (
          <div className="answers">
            <AnswerCard name={me.name} answer={myAnswer} mine />
            <AnswerCard name={partner.name} answer={partnerAnswer} />
          </div>
        )}
      </section>

      {complete && (
        <p className="next-note">
          <IconClock size={18} />
          <span>השאלה הבאה תיפתח {formatWhen(nextAt, now)}</span>
        </p>
      )}

      {revealed && <PastAnswers cid={cid} round={round} me={me} partner={partner} />}

      <button className="btn ghost wide" onClick={() => setShowCustom(true)}>
        <IconPlus size={20} />
        <span>הוספת שאלה משלך</span>
      </button>

      {showCustom && <CustomQuestions cid={cid} me={me} partner={partner} onClose={() => setShowCustom(false)} />}
    </div>
  );
}
