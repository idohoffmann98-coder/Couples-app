import { useCallback, useEffect, useRef, useState } from 'react';
import { collection, getDocs, limit, onSnapshot, orderBy, query, startAfter, where } from 'firebase/firestore';
import { db } from '../firebase.js';
import { addMemory, deleteMemory, getFullImage } from '../data.js';
import { compressPhoto } from '../image.js';
import { useDocPath, useLocalState, useNow } from '../hooks.js';
import { israelDateKey, israelWeek, formatDateKey } from '../time.js';
import { PHOTOS_PER_WEEK, MAX_TOTAL_BYTES } from '../limits.js';
import Sheet from './Sheet.jsx';
import { IconCalendar, IconClose, IconGrid, IconPlus, IconTimeline, IconTrash, IconPhoto } from './Icons.jsx';

const PAGE = 12;

// Memories from `anchor` (a 'YYYY-MM' month) and older, or the newest ones.
function memoriesQuery(cid, anchor, ...extra) {
  const parts = [];
  if (anchor) parts.push(where('sortKey', '<', `${anchor}-99`));
  return query(collection(db, 'couples', cid, 'memories'), ...parts, orderBy('sortKey', 'desc'), ...extra);
}

// The first page is live (new memories appear right away). Older pages are
// loaded once each, as the list is scrolled, so nothing is downloaded twice.
function useMemories(cid, anchor) {
  const [state, setState] = useState({ key: null, byId: new Map(), cursor: null, done: false, ready: false });
  const loading = useRef(false);
  const key = `${cid}|${anchor || ''}`;

  useEffect(() => {
    setState({ key, byId: new Map(), cursor: null, done: false, ready: false });
    return onSnapshot(
      memoriesQuery(cid, anchor, limit(PAGE)),
      (snap) =>
        setState((prev) => {
          const byId = new Map(prev.key === key ? prev.byId : []);
          snap.docs.forEach((d) => byId.set(d.id, { id: d.id, ...d.data() }));
          const cursor = prev.key === key && prev.cursor ? prev.cursor : snap.docs[snap.docs.length - 1] || null;
          const done = prev.key === key && prev.cursor ? prev.done : snap.docs.length < PAGE;
          return { key, byId, cursor, done, ready: true };
        }),
      () => setState({ key, byId: new Map(), cursor: null, done: true, ready: true }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, anchor]);

  const current = state.key === key ? state : null;

  const loadMore = useCallback(async () => {
    if (!current || !current.ready || current.done || !current.cursor || loading.current) return;
    loading.current = true;
    try {
      const snap = await getDocs(memoriesQuery(cid, anchor, startAfter(current.cursor), limit(PAGE)));
      setState((prev) => {
        if (prev.key !== key) return prev;
        const byId = new Map(prev.byId);
        snap.docs.forEach((d) => byId.set(d.id, { id: d.id, ...d.data() }));
        return {
          ...prev,
          byId,
          cursor: snap.docs[snap.docs.length - 1] || prev.cursor,
          done: snap.docs.length < PAGE,
        };
      });
    } finally {
      loading.current = false;
    }
  }, [cid, anchor, key, current]);

  const removeLocal = useCallback(
    (id) =>
      setState((prev) => {
        const byId = new Map(prev.byId);
        byId.delete(id);
        return { ...prev, byId };
      }),
    [],
  );

  const items = current?.ready
    ? Array.from(current.byId.values()).sort((a, b) => (a.sortKey < b.sortKey ? 1 : -1))
    : undefined;
  return { items, hasMore: !!current && current.ready && !current.done, loadMore, removeLocal };
}

// Calls `onVisible` when the element scrolls near the screen.
function useInfiniteScroll(onVisible, enabled) {
  const ref = useRef(null);
  useEffect(() => {
    if (!enabled || !ref.current) return undefined;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && onVisible(), {
      rootMargin: '700px 0px',
    });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [onVisible, enabled]);
  return ref;
}

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

function MonthPicker({ cid, anchor, onPick, onClose }) {
  const [oldest, setOldest] = useState(undefined);
  useEffect(() => {
    getDocs(query(collection(db, 'couples', cid, 'memories'), orderBy('sortKey', 'asc'), limit(1)))
      .then((snap) => setOldest(snap.docs[0]?.data().date.slice(0, 7) || null))
      .catch(() => setOldest(null));
  }, [cid]);

  const nowKey = israelDateKey().slice(0, 7);
  const first = oldest || nowKey;
  const years = [];
  for (let y = Number(nowKey.slice(0, 4)); y >= Number(first.slice(0, 4)); y--) years.push(y);

  return (
    <Sheet title="מעבר לחודש" onClose={onClose}>
      <button className={anchor ? 'btn ghost wide' : 'btn primary wide'} onClick={() => onPick(null)}>
        הכי חדשים
      </button>
      {oldest === undefined ? (
        <div className="center-pad">
          <div className="loader" aria-label="טוען" />
        </div>
      ) : (
        years.map((y) => (
          <section key={y} className="month-year">
            <h3>{y}</h3>
            <div className="month-grid">
              {MONTHS.map((name, i) => {
                const k = `${y}-${String(i + 1).padStart(2, '0')}`;
                const inRange = k >= first && k <= nowKey;
                return (
                  <button
                    key={k}
                    className={k === anchor ? 'month active' : 'month'}
                    disabled={!inRange}
                    onClick={() => onPick(k)}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          </section>
        ))
      )}
    </Sheet>
  );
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

function Lightbox({ cid, memory, me, partner, onDeleted, onClose }) {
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
                  onDeleted();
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
  const [anchor, setAnchor] = useState(null);
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const { items, hasMore, loadMore, removeLocal } = useMemories(cid, anchor);
  const sentinel = useInfiniteScroll(loadMore, hasMore);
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

      <div className="row between">
        <button className="chip-btn" onClick={() => setPicking(true)}>
          <IconCalendar size={18} />
          <span>{anchor ? `${MONTHS[Number(anchor.slice(5)) - 1]} ${anchor.slice(0, 4)} ואחורה` : 'מעבר לחודש'}</span>
        </button>
        {anchor && (
          <button className="chip-btn subtle" onClick={() => setAnchor(null)}>
            <IconClose size={16} />
            <span>הכי חדשים</span>
          </button>
        )}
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
          {anchor ? (
            <p>אין זיכרונות מהחודש הזה ולפניו.</p>
          ) : (
            <>
              <p>עוד אין זיכרונות.</p>
              <p className="muted">התמונה הראשונה מהסופ״ש הבא תתחיל את היומן.</p>
            </>
          )}
        </div>
      ) : view === 'polaroid' ? (
        <Polaroids items={items} onOpen={setOpen} />
      ) : (
        <Timeline items={items} onOpen={setOpen} />
      )}

      {hasMore && (
        <div ref={sentinel} className="center-pad small-pad">
          <div className="loader" aria-label="טוען עוד" />
        </div>
      )}

      <button className="fab" onClick={() => setAdding(true)} disabled={!canAdd} aria-label="הוספת זיכרון">
        <IconPlus size={26} />
      </button>

      {adding && <AddMemory cid={cid} me={me} weekLeft={weekLeft} onClose={() => setAdding(false)} />}
      {open && (
        <Lightbox
          cid={cid}
          memory={open}
          me={me}
          partner={partner}
          onDeleted={() => removeLocal(open.id)}
          onClose={() => setOpen(null)}
        />
      )}
      {picking && (
        <MonthPicker
          cid={cid}
          anchor={anchor}
          onPick={(k) => {
            setAnchor(k);
            setPicking(false);
            window.scrollTo({ top: 0 });
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
