import { useCallback, useEffect, useRef, useState } from 'react';
import { collection, getDocs, limit, onSnapshot, orderBy, query, startAfter, where } from 'firebase/firestore';
import { db } from '../firebase.js';
import { addMemory, deleteMemory, getFullImage } from '../data.js';
import { compressPhoto } from '../image.js';
import { photoTakenDate } from '../exif.js';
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

let nextKey = 0;

// Pick several photos at once. Each gets its own words and a date, which
// defaults to the day the photo was taken (from the photo's EXIF data).
function AddMemory({ cid, me, weekLeft, onClose }) {
  const [items, setItems] = useState([]); // { key, file, url, text, date, fromPhoto }
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const input = useRef(null);
  const today = israelDateKey();

  useEffect(() => () => items.forEach((it) => URL.revokeObjectURL(it.url)), []); // eslint-disable-line

  const addFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/') || !f.type);
    const room = Math.max(0, weekLeft - items.length);
    const accepted = files.slice(0, room);
    setNote(
      files.length > room
        ? `אפשר להעלות השבוע עוד ${weekLeft} ${weekLeft === 1 ? 'תמונה' : 'תמונות'}, אז נכנסו רק ${accepted.length} מתוך ${files.length}.`
        : '',
    );
    const added = await Promise.all(
      accepted.map(async (file) => {
        const taken = await photoTakenDate(file);
        let date = taken;
        // No date inside the photo: use the file date, unless it is just "now".
        if (!date && file.lastModified && Date.now() - file.lastModified > 60 * 60 * 1000) {
          date = israelDateKey(new Date(file.lastModified));
        }
        if (!date || date > today) date = today;
        return { key: ++nextKey, file, url: URL.createObjectURL(file), text: '', date, fromPhoto: !!taken };
      }),
    );
    setItems((prev) => [...prev, ...added]);
  };

  const update = (key, patch) => setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  const remove = (key) =>
    setItems((prev) => {
      const it = prev.find((x) => x.key === key);
      if (it) URL.revokeObjectURL(it.url);
      return prev.filter((x) => x.key !== key);
    });

  const save = async () => {
    setBusy(true);
    setError('');
    setProgress(0);
    let done = 0;
    try {
      for (const it of items) {
        const photo = await compressPhoto(it.file);
        await addMemory(cid, me.uid, { ...photo, text: it.text, date: it.date });
        done++;
        setProgress(done);
        remove(it.key);
      }
      onClose();
    } catch (e) {
      const saved = done ? `${done} ${done === 1 ? 'תמונה נשמרה' : 'תמונות נשמרו'}. ` : '';
      if (e.message === 'bad-image') setError(`${saved}לא הצלחתי לקרוא את אחת התמונות. אפשר להסיר אותה ולנסות שוב.`);
      else if (e.code === 'permission-denied') setError(`${saved}הגעתם למכסת התמונות של השבוע.`);
      else setError(`${saved}ההעלאה נעצרה. כדאי לבדוק את החיבור ולנסות שוב.`);
    } finally {
      setBusy(false);
    }
  };

  const total = items.length + progress;

  return (
    <Sheet title="זיכרונות חדשים" onClose={busy ? () => {} : onClose}>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {items.length === 0 && !busy ? (
        <button className="photo-pick" onClick={() => input.current?.click()} type="button" disabled={weekLeft === 0}>
          <span>
            <IconPhoto size={32} />
            <span>בחירת תמונות</span>
            <span className="muted small">אפשר לבחור כמה ביחד</span>
          </span>
        </button>
      ) : (
        <div className="upload-list">
          {items.map((it) => (
            <div key={it.key} className="upload-item">
              <img src={it.url} alt="" />
              <div className="upload-fields">
                <textarea
                  rows={2}
                  maxLength={500}
                  value={it.text}
                  disabled={busy}
                  onChange={(e) => update(it.key, { text: e.target.value })}
                  placeholder="כמה מילים (לא חובה)"
                />
                <label className="upload-date">
                  <input
                    type="date"
                    value={it.date}
                    max={today}
                    disabled={busy}
                    onChange={(e) => e.target.value && update(it.key, { date: e.target.value, fromPhoto: false })}
                  />
                  {it.fromPhoto && <span className="muted small">לפי יום הצילום</span>}
                </label>
              </div>
              {!busy && (
                <button className="icon-btn small" onClick={() => remove(it.key)} aria-label="הסרה">
                  <IconClose size={18} />
                </button>
              )}
            </div>
          ))}
          {!busy && items.length < weekLeft && (
            <button className="btn ghost wide" onClick={() => input.current?.click()} type="button">
              <IconPlus size={18} />
              <span>עוד תמונות</span>
            </button>
          )}
        </div>
      )}

      {note && <p className="note">{note}</p>}
      <p className="muted small">
        התמונות מכווצות לפני ההעלאה. נשארו השבוע {Math.max(0, weekLeft - progress)} מתוך {PHOTOS_PER_WEEK}.
      </p>
      {error && <p className="error">{error}</p>}
      {busy && (
        <div className="bar">
          <div className="bar-fill" style={{ width: `${total ? (progress / total) * 100 : 0}%` }} />
        </div>
      )}
      <button className="btn primary wide" onClick={save} disabled={!items.length || busy}>
        {busy
          ? `מעלה ${Math.min(progress + 1, total)} מתוך ${total}...`
          : items.length > 1
            ? `שמירת ${items.length} זיכרונות`
            : 'שמירה'}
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
