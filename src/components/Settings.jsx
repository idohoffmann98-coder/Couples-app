import { useEffect, useState } from 'react';
import { signOut } from '../firebase.js';
import { setPillReminder, setQuestionReminders } from '../data.js';
import { enablePush, disablePush, registerToken, permission, pushAvailability, isIOS } from '../push.js';
import Sheet from './Sheet.jsx';
import { IconBell, IconPill, IconQuestion } from './Icons.jsx';

function Toggle({ checked, onChange, disabled, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={checked ? 'switch on' : 'switch'}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  );
}

const PUSH_ERRORS = {
  'permission-denied': 'ההתראות נחסמו. באייפון: הגדרות ← התראות ← בינינו ← לאפשר התראות. אחר כך לחזור לכאן.',
  'permission-dismissed': 'לא אושרו התראות. אפשר לנסות שוב.',
};

export default function Settings({ user, profile, me, onClose }) {
  const [availability, setAvailability] = useState('');
  // undefined = checking, true/false = notifications on this device
  const [deviceOn, setDeviceOn] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    pushAvailability().then(async (a) => {
      setAvailability(a);
      if (a !== 'ok') return setDeviceOn(false);
      const token = await registerToken(user.uid).catch(() => null);
      setDeviceOn(!!token);
    });
  }, [user.uid]);

  const toggleDevice = async (on) => {
    setBusy(true);
    setError('');
    try {
      if (on) {
        await enablePush(user.uid);
        setDeviceOn(true);
      } else {
        await disablePush(user.uid);
        setDeviceOn(false);
      }
    } catch (e) {
      const code = e?.code || e?.message || 'unknown';
      setError(PUSH_ERRORS[code] || `ההפעלה לא הצליחה (${code}). אפשר לשלוח לי צילום מסך של ההודעה הזאת.`);
      setDeviceOn(false);
    } finally {
      setBusy(false);
    }
  };

  const questionOn = profile?.questionReminders !== false;

  return (
    <Sheet title="הגדרות" onClose={onClose}>
      <section className="settings-group">
        <div className="setting">
          <IconBell />
          <div className="setting-text">
            <strong>התראות במכשיר הזה</strong>
            <span className="muted small">המתג הראשי. כשהוא כבוי, לא מגיעה לכאן אף התראה.</span>
          </div>
          {availability === 'ok' && (
            <Toggle
              label="התראות במכשיר הזה"
              checked={!!deviceOn}
              disabled={busy || deviceOn === undefined}
              onChange={toggleDevice}
            />
          )}
        </div>
        {availability === 'needs-install' && (
          <p className="note">
            באייפון, התראות עובדות רק מהאפליקציה שעל המסך הראשי: בספארי לוחצים על כפתור השיתוף, ואז ״הוספה
            למסך הבית״. אחר כך פותחים משם ומפעילים כאן.
          </p>
        )}
        {availability === 'not-configured' && <p className="note">ההתראות עוד לא הוגדרו בפרויקט.</p>}
        {availability === 'unsupported' && <p className="note">הדפדפן הזה לא תומך בהתראות.</p>}
        {availability === 'ok' && permission() === 'denied' && !error && <p className="note">{PUSH_ERRORS['permission-denied']}</p>}
        {error && <p className="note error-note">{error}</p>}

        <div className="setting">
          <IconQuestion />
          <div className="setting-text">
            <strong>התראות על השאלה</strong>
            <span className="muted small">ב-20:00: כשהתשובות נפתחות, או כשהשאלה עוד מחכה לך.</span>
          </div>
          <Toggle label="התראות על השאלה" checked={questionOn} onChange={(v) => setQuestionReminders(user.uid, v)} />
        </div>

        <div className="setting">
          <IconPill />
          <div className="setting-text">
            <strong>תזכורת לגלולה</strong>
            <span className="muted small">כל יום ב-20:00, רק אצלך.</span>
          </div>
          <Toggle
            label="תזכורת לגלולה"
            checked={!!profile?.pillReminder}
            onChange={(v) => setPillReminder(user.uid, v)}
          />
        </div>
        {(questionOn || profile?.pillReminder) && deviceOn === false && availability === 'ok' && (
          <p className="muted small">כדי שההתראות יגיעו לטלפון הזה, צריך להדליק גם את המתג הראשי.</p>
        )}
      </section>

      {!isIOS() && availability !== 'needs-install' && (
        <p className="muted small">
          טיפ: אפשר להוסיף את האפליקציה למסך הבית מתפריט הדפדפן, ואז היא נפתחת כמו אפליקציה רגילה.
        </p>
      )}

      <div className="settings-footer">
        <span className="muted small">
          {me.name} · {user.email}
        </span>
        <button className="btn ghost" onClick={signOut}>
          התנתקות
        </button>
      </div>
    </Sheet>
  );
}
