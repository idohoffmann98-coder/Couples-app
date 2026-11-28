import { useEffect, useRef, useState } from 'react';
import { createCouple, joinCouple, inviteLink, normalizeCode } from '../data.js';
import { signOut } from '../firebase.js';
import { IconCopy, IconHeart, IconShare } from './Icons.jsx';

const ERRORS = {
  'bad-code': 'הקוד צריך להיות באורך 6 תווים.',
  'no-invite': 'לא מצאתי הזמנה עם הקוד הזה. כדאי לבדוק שהוא נכון.',
  'own-invite': 'זה הקוד שלך. צריך את הקוד שנוצר אצל בן או בת הזוג.',
  'couple-full': 'הזוג הזה כבר מלא.',
};

function takeStoredCode() {
  try {
    const c = sessionStorage.getItem('joinCode');
    sessionStorage.removeItem('joinCode');
    return c;
  } catch {
    return null;
  }
}

export default function Setup({ user, couple }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const tried = useRef(false);

  const join = async (value) => {
    setBusy(true);
    setError('');
    try {
      await joinCouple(user, value);
    } catch (e) {
      setError(ERRORS[e.message] || 'משהו השתבש. אפשר לנסות שוב.');
    } finally {
      setBusy(false);
    }
  };

  // Joined through a shared link: join right away.
  useEffect(() => {
    if (tried.current) return;
    tried.current = true;
    const stored = takeStoredCode();
    if (stored) {
      setCode(normalizeCode(stored));
      join(stored);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      await createCouple(user);
    } catch {
      setError('לא הצלחתי ליצור זוג. אפשר לנסות שוב.');
    } finally {
      setBusy(false);
    }
  };

  const waiting = couple && couple.members.length === 1;
  const link = waiting ? inviteLink(couple.inviteCode) : '';

  const share = async () => {
    const text = `הזמנה לבינינו, האפליקציה שלנו. הקוד: ${couple.inviteCode}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'בינינו', text, url: link });
        return;
      } catch {
        /* fall back to copy */
      }
    }
    copy();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="center-screen setup">
      <div className="login-mark">
        <IconHeart size={34} />
      </div>
      <h1 className="brand big">בינינו</h1>

      {waiting ? (
        <div className="card narrow">
          <h2>מחכים לבן או בת הזוג</h2>
          <p>אפשר לשלוח את הלינק, או להקריא את הקוד:</p>
          <div className="invite-code" dir="ltr">
            {couple.inviteCode}
          </div>
          <div className="row">
            <button className="btn primary" onClick={share}>
              <IconShare size={20} />
              <span>שליחת הזמנה</span>
            </button>
            <button className="btn ghost" onClick={copy}>
              <IconCopy size={20} />
              <span>{copied ? 'הועתק' : 'העתקת לינק'}</span>
            </button>
          </div>
          <p className="muted small">ברגע שיצטרפו, המסך יתעדכן לבד.</p>
        </div>
      ) : (
        <div className="card narrow">
          <h2>יצירת זוג חדש</h2>
          <p>יוצרים זוג ומקבלים קוד הזמנה לשלוח.</p>
          <button className="btn primary wide" onClick={create} disabled={busy}>
            יצירת זוג
          </button>
        </div>
      )}

      <div className="card narrow">
        <h2>{waiting ? 'או: יש לך קוד מהצד השני?' : 'קיבלת קוד הזמנה?'}</h2>
        <form
          className="join-form"
          onSubmit={(e) => {
            e.preventDefault();
            join(code);
          }}
        >
          <input
            dir="ltr"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            placeholder="ABC123"
            value={code}
            onChange={(e) => setCode(normalizeCode(e.target.value))}
            aria-label="קוד הזמנה"
          />
          <button className="btn primary" disabled={busy || code.length !== 6}>
            הצטרפות
          </button>
        </form>
      </div>

      {error && <p className="error">{error}</p>}

      <button className="link-btn" onClick={signOut}>
        התנתקות ({user.email})
      </button>
    </div>
  );
}
