import { useEffect, useState } from 'react';
import { signOut } from '../firebase.js';
import { setPillReminder } from '../data.js';
import { enablePush, permission, pushAvailability, isIOS } from '../push.js';
import Sheet from './Sheet.jsx';
import { IconBell, IconPill } from './Icons.jsx';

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

export default function Settings({ user, profile, me, onClose }) {
  const [availability, setAvailability] = useState('');
  const [perm, setPerm] = useState(permission());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    pushAvailability().then(setAvailability);
  }, []);

  const pushOn = perm === 'granted' && (profile?.fcmTokens?.length ?? 0) > 0;

  const turnOnPush = async () => {
    setBusy(true);
    try {
      await enablePush(user.uid);
    } catch {
      /* permission denied or token error */
    } finally {
      setPerm(permission());
      setBusy(false);
    }
  };

  return (
    <Sheet title="הגדרות" onClose={onClose}>
      <section className="settings-group">
        <div className="setting">
          <IconBell />
          <div className="setting-text">
            <strong>התראות</strong>
            <span className="muted small">בכל ערב ב-20:00: כשהתשובות נפתחות, או כשהשאלה עוד מחכה לך.</span>
          </div>
          {availability === 'ok' && (
            <Toggle
              label="התראות"
              checked={pushOn}
              disabled={busy || pushOn || perm === 'denied'}
              onChange={turnOnPush}
            />
          )}
        </div>
        {availability === 'needs-install' && (
          <p className="note">
            באייפון, התראות עובדות רק מהאפליקציה שעל המסך הראשי: בספארי לוחצים על כפתור השיתוף, ואז ״הוספה
            למסך הבית״. אחר כך פותחים משם ומפעילים כאן.
          </p>
        )}
        {availability === 'not-configured' && (
          <p className="note">ההתראות עוד לא הוגדרו בפרויקט (חסר מפתח VAPID). ההוראות נמצאות ב-README.</p>
        )}
        {availability === 'unsupported' && <p className="note">הדפדפן הזה לא תומך בהתראות.</p>}
        {perm === 'denied' && availability === 'ok' && (
          <p className="note">ההתראות חסומות בדפדפן. אפשר לאפשר אותן בהגדרות האתר ואז לחזור לכאן.</p>
        )}

        <div className="setting">
          <IconPill />
          <div className="setting-text">
            <strong>תזכורת לגלולה</strong>
            <span className="muted small">התראה אישית כל יום ב-20:00, רק במכשירים שלך.</span>
          </div>
          <Toggle
            label="תזכורת לגלולה"
            checked={!!profile?.pillReminder}
            onChange={(v) => setPillReminder(user.uid, v)}
          />
        </div>
        {profile?.pillReminder && !pushOn && (
          <p className="note">כדי שהתזכורת תגיע, צריך להפעיל גם התראות במכשיר הזה.</p>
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
