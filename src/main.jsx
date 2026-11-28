import { createRoot } from 'react-dom/client';
import { initFirebase } from './firebase.js';
import '@fontsource/rubik/hebrew-400.css';
import '@fontsource/rubik/hebrew-500.css';
import '@fontsource/rubik/hebrew-600.css';
import '@fontsource/rubik/hebrew-700.css';
import '@fontsource/rubik/latin-400.css';
import '@fontsource/rubik/latin-600.css';
import '@fontsource/bellefair/hebrew-400.css';
import '@fontsource/bellefair/latin-400.css';
import '@fontsource/amatic-sc/hebrew-700.css';
import '@fontsource/amatic-sc/latin-700.css';
import './styles.css';

const root = createRoot(document.getElementById('root'));

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

initFirebase()
  .then(async () => {
    const { default: App } = await import('./App.jsx');
    root.render(<App />);
  })
  .catch(() => {
    root.render(
      <div className="center-screen">
        <div className="card narrow">
          <h1 className="brand">בינינו</h1>
          <p>לא הצלחתי לטעון את הגדרות Firebase. האפליקציה צריכה לרוץ מ-Firebase Hosting, או עם קובץ ‎.env.local בפיתוח.</p>
        </div>
      </div>,
    );
  });
