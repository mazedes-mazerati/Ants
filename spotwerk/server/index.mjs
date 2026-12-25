/** Startet Spotwerk als lokale App: `npm start` */
import { connected } from './fernsteuerung.mjs';
import { PORT, built, serve } from './web.mjs';

if (!built()) { console.error('Bitte zuerst bauen: npm run build'); process.exit(1); }
serve().then(() => console.log(`\n  Spotwerk läuft: http://localhost:${PORT}\n`), (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} ist schon belegt. Vermutlich läuft Spotwerk bereits: http://localhost:${PORT}` : e.message); process.exit(1); });
// Von der MCP-Steuerung gestartet: ohne offenes Fenster nach zehn Minuten von selbst beenden
if (process.env.SPOTWERK_SELBSTENDE) { let idle = 0; setInterval(() => { idle = connected() ? 0 : idle + 1; if (idle >= 10) process.exit(0); }, 60000); }
