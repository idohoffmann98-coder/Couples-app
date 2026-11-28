import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase.js';
import { ensureUser, firstName } from './data.js';
import { useDocPath, useLocalState } from './hooks.js';
import { registerToken } from './push.js';
import Login from './components/Login.jsx';
import Setup from './components/Setup.jsx';
import Today from './components/Today.jsx';
import Archive from './components/Archive.jsx';
import Memories from './components/Memories.jsx';
import Settings from './components/Settings.jsx';
import { IconBook, IconPhoto, IconQuestion, IconSettings } from './components/Icons.jsx';

// Keep an invite code from a shared link (?join=CODE) across the sign-in.
function captureJoinCode() {
  const code = new URLSearchParams(location.search).get('join');
  if (code) {
    try {
      sessionStorage.setItem('joinCode', code);
    } catch {
      /* ignore */
    }
    history.replaceState(null, '', '/');
  }
}
captureJoinCode();

function Splash() {
  return (
    <div className="center-screen">
      <div className="loader" aria-label="טוען" />
    </div>
  );
}

const TABS = [
  { id: 'today', label: 'השאלה', Icon: IconQuestion },
  { id: 'archive', label: 'ארכיון', Icon: IconBook },
  { id: 'memories', label: 'זיכרונות', Icon: IconPhoto },
];

export default function App() {
  const [user, setUser] = useState(undefined);
  const [tab, setTab] = useLocalState('tab', 'today');
  const [showSettings, setShowSettings] = useState(false);

  useEffect(
    () =>
      onAuthStateChanged(auth, async (u) => {
        if (u) await ensureUser(u).catch(() => {});
        setUser(u);
      }),
    [],
  );

  const profile = useDocPath(user ? `users/${user.uid}` : null);
  const couple = useDocPath(profile?.coupleId ? `couples/${profile.coupleId}` : null);

  // Refresh this device's push token on every start.
  useEffect(() => {
    if (user) registerToken(user.uid).catch(() => {});
  }, [user]);

  if (user === undefined) return <Splash />;
  if (!user) return <Login />;
  if (profile === undefined || (profile?.coupleId && couple === undefined)) return <Splash />;
  if (!profile?.coupleId || !couple || couple.members.length < 2) {
    return <Setup user={user} couple={couple} />;
  }

  const partnerUid = couple.members.find((m) => m !== user.uid);
  const me = { uid: user.uid, name: couple.names?.[user.uid] || firstName(user.displayName) };
  const partner = { uid: partnerUid, name: couple.names?.[partnerUid] || 'בן או בת הזוג' };
  const cid = couple.id;

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1 className="brand">בינינו</h1>
          <div className="subtitle">
            {me.name} ו{partner.name}
          </div>
        </div>
        <button className="icon-btn" onClick={() => setShowSettings(true)} aria-label="הגדרות">
          <IconSettings />
        </button>
      </header>

      <main className="content">
        {tab === 'today' && <Today cid={cid} me={me} partner={partner} />}
        {tab === 'archive' && <Archive cid={cid} me={me} partner={partner} />}
        {tab === 'memories' && <Memories cid={cid} me={me} partner={partner} />}
      </main>

      <nav className="tabbar">
        {TABS.map(({ id, label, Icon }) => (
          <button key={id} className={tab === id ? 'tab active' : 'tab'} onClick={() => setTab(id)}>
            <Icon size={22} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {showSettings && (
        <Settings user={user} profile={profile} cid={cid} me={me} onClose={() => setShowSettings(false)} />
      )}
    </div>
  );
}
