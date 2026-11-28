import { useEffect, useRef, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase.js';
import { addMemory, deleteMemory, getFullImage } from '../data.js';
import { compressPhoto } from '../image.js';
import { useDocPath, useLocalState, useNow } from '../hooks.js';
import { israelDateKey, israelWeek, formatDateKey } from '../time.js';
import { PHOTOS_PER_WEEK, MAX_TOTAL_BYTES } from '../limits.js';
import Sheet from './Sheet.jsx';
import { IconGrid, IconPlus, IconTimeline, IconTrash, IconPhoto } from './Icons.jsx';

const PAGE = 12;

function useMemories(cid, count) {
  const [items, setItems] = useState(undefined);
  const [hasMore, setHasMore] = useState(false);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, 'couples', cid, 'memories'), orderBy('sortKey', 'desc'), limit(count + 1)),
        (snap) => {
          const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          setHasMore(all.length > count);
          setItems(all.slice(0, count));
        },
        () => setItems([]),
      ),
    [cid, count],
  );
  return { items, hasMore };
}

function AddMemory({ cid, me, weekLeft, onClose }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [text, setText] = useState('');
  const [date, setDate] = useState(israelDateKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);

  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const save = async () => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const photo = await compressPhoto(file);
      await addMemory(cid, me.uid, { ...photo, text, date });
      onClose();
    } catch (e) {
      if (e.message === 'bad-image') setError('לא הצלחתי לקרוא את התמונה. אפשר לנסות תמונה אחרת.');
      else if (e.code === 'permission-denied') setError('הגעתם למכסת התמונות. אפשר להוסיף שוב בשבוע הבא.');
      else setError('ההעלאה לא הצליחה. כדאי לבדוק את החיבור ולנסות שוב.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="זיכרון חדש" onClose={onClose}>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => e.target.files?.[0] && setFile(e.target.files[0])}
      />
      <button className="photo-pick" onClick={() => input.current?.click()} type="button">
        {preview ? (
          <img src={preview} alt="" />
        ) : (
          <span>
            <IconPhoto size={32} />
            <span>בחירת תמונה</span>
          </span>
        )}
      </button>
      <label className="field">
        <span>כמה מילים</span>
        <textarea
          rows={2}
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="מה קרה פה?"
        />
      </label>
      <label className="field">
        <span>תאריך</span>
        <input type="date" value={date} max={israelDateKey()} onChange={(e) => e.target.value && setDate(e.target.value)} />
      </label>
      <p className="muted small">
        התמונה מכווצת לפני ההעלאה. נשארו השבוע {weekLeft} מתוך {PHOTOS_PER_WEEK}.
      </p>
      {error && <p className="error">{error}</p>}
      <button className="btn primary wide" onClick={save} disabled={!file || busy}>
        {busy ? 'מעלה...' : 'שמירה'}
      </button>
    </Sheet>
  );
}

function Lightbox({ cid, memory, me, partner, onClose }) {
  const [full, setFull] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getFullImage(cid, memory.id)
      .then(setFull)
      .catch(() => {});
  }, [cid, memory.id]);
  const mine = memory.uid === me.uid;
  return (
    <Sheet title={formatDateKey(memory.date)} onClose={onClose}>
      <div className="lightbox-img" style={{ aspectRatio: `${memory.width} / ${memory.height}` }}>
        <img src={full || memory.thumb} alt={memory.text || 'זיכרון'} />
      </div>
      {memory.text && <p className="lightbox-text">{memory.text}</p>}
      <p className="muted small">הועלה על ידי {mine ? me.name : partner.name}</p>
      {mine &&
        (confirm ? (
          <div className="row">
            <button
              className="btn danger"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await deleteMemory(cid, memory);
                  onClose();
                } finally {
                  setBusy(false);
                }
              }}
            >
              כן, למחוק
            </button>
            <button className="btn ghost" onClick={() => setConfirm(false)}>
              ביטול
            </button>
          </div>
        ) : (
          <button className="btn ghost" onClick={() => setConfirm(true)}>
            <IconTrash size={18} />
            <span>מחיקה</span>
          </button>
        ))}
    </Sheet>
  );
}

function Polaroids({ items, onOpen }) {
  return (
    <div className="polaroids">
      {items.map((m, i) => (
        <button key={m.id} className={`polaroid tilt-${i % 4}`} onClick={() => onOpen(m)}>
          <img src={m.thumb} alt={m.text || 'זיכרון'} loading="lazy" />
          <span className="polaroid-caption">{m.text}</span>
          <span className="polaroid-date">{formatDateKey(m.date)}</span>
        </button>
      ))}
    </div>
  );
}

function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

function Timeline({ items, onOpen }) {
  const groups = [];
  for (const m of items) {
    const key = m.date.slice(0, 7);
    if (!groups.length || groups[groups.length - 1].key !== key) groups.push({ key, items: [] });
    groups[groups.length - 1].items.push(m);
  }
  return (
    <div className="timeline">
      {groups.map((g) => (
        <section key={g.key}>
          <h3 className="timeline-month">{monthLabel(g.key)}</h3>
          {g.items.map((m) => (
            <button key={m.id} className="timeline-item" onClick={() => onOpen(m)}>
              <span className="timeline-dot" />
              <img src={m.thumb} alt="" loading="lazy" />
              <span className="timeline-body">
                <span className="timeline-date">{formatDateKey(m.date)}</span>
                <span className="timeline-text">{m.text || ' '}</span>
              </span>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

export default function Memories({ cid, me, partner }) {
  const now = useNow(60000);
  const [view, setView] = useLocalState('memoriesView', 'polaroid');
  const [count, setCount] = useState(PAGE);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const { items, hasMore } = useMemories(cid, count);
  const total = useDocPath(`couples/${cid}/usage/total`);
  const week = useDocPath(`couples/${cid}/usage/${israelWeek(now)}`);

  const weekUsed = week?.count || 0;
  const weekLeft = Math.max(0, PHOTOS_PER_WEEK - weekUsed);
  const usedBytes = total?.bytes || 0;
  const storageFull = usedBytes >= MAX_TOTAL_BYTES - 500000;
  const canAdd = weekLeft > 0 && !storageFull;
  const percent = Math.min(100, Math.round((usedBytes / MAX_TOTAL_BYTES) * 100));

  return (
    <div className="stack">
      <div className="row between">
        <h2 className="section-title">הזיכרונות שלנו</h2>
        <div className="segmented" role="group" aria-label="תצוגה">
          <button
            className={view === 'polaroid' ? 'active' : ''}
            onClick={() => setView('polaroid')}
            aria-label="גלריה"
          >
            <IconGrid size={18} />
          </button>
          <button
            className={view === 'timeline' ? 'active' : ''}
            onClick={() => setView('timeline')}
            aria-label="ציר זמן"
          >
            <IconTimeline size={18} />
          </button>
        </div>
      </div>

      <div className="quota">
        <div className="quota-line">
          <span>השבוע: {weekUsed} מתוך {PHOTOS_PER_WEEK} תמונות</span>
          <span className="muted">נפח: {percent}%</span>
        </div>
        <div className="bar">
          <div className="bar-fill" style={{ width: `${(weekUsed / PHOTOS_PER_WEEK) * 100}%` }} />
        </div>
        {!canAdd && (
          <p className="muted small">
            {storageFull
              ? 'הנפח החינמי כמעט מלא. אפשר למחוק זיכרונות ישנים כדי לפנות מקום.'
              : 'המכסה של השבוע נגמרה. היא מתאפסת ביום ראשון.'}
          </p>
        )}
      </div>

      {items === undefined ? (
        <div className="center-pad">
          <div className="loader" aria-label="טוען" />
        </div>
      ) : items.length === 0 ? (
        <div className="empty">
          <p>עוד אין זיכרונות.</p>
          <p className="muted">התמונה הראשונה מהסופ״ש הבא תתחיל את היומן.</p>
        </div>
      ) : view === 'polaroid' ? (
        <Polaroids items={items} onOpen={setOpen} />
      ) : (
        <Timeline items={items} onOpen={setOpen} />
      )}

      {hasMore && (
        <button className="btn ghost wide" onClick={() => setCount((c) => c + PAGE)}>
          עוד זיכרונות
        </button>
      )}

      <button className="fab" onClick={() => setAdding(true)} disabled={!canAdd} aria-label="הוספת זיכרון">
        <IconPlus size={26} />
      </button>

      {adding && <AddMemory cid={cid} me={me} weekLeft={weekLeft} onClose={() => setAdding(false)} />}
      {open && <Lightbox cid={cid} memory={open} me={me} partner={partner} onClose={() => setOpen(null)} />}
    </div>
  );
}
