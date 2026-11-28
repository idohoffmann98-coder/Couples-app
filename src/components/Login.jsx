import { useState } from 'react';
import { signIn } from '../firebase.js';
import { IconGoogle, IconHeart } from './Icons.jsx';

export default function Login() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  let hasInvite = false;
  try {
    hasInvite = !!sessionStorage.getItem('joinCode');
  } catch {
    /* ignore */
  }

  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await signIn();
    } catch {
      setError('ההתחברות לא הצליחה. אפשר לנסות שוב.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-screen login">
      <div className="login-mark">
        <IconHeart size={40} />
      </div>
      <h1 className="brand big">בינינו</h1>
      <p className="lead">שאלה אחת בכל פעם, ויומן של כל הזיכרונות שלנו. גם כשהשבוע ארוך והסופ״ש רחוק.</p>
      {hasInvite && <p className="note">קיבלת הזמנה. אחרי ההתחברות תצטרפו אוטומטית.</p>}
      <button className="btn google" onClick={go} disabled={busy}>
        <IconGoogle />
        <span>התחברות עם Google</span>
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
