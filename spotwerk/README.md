# Spotwerk

Musikstudio im Browser für Werbespots. Aufgebaut wie Ableton Live (Session mit Clips und Szenen, Arrangement auf der Zeitachse), aber auf Werbung zugeschnitten: Video laden, Schnitte erkennen, Musik darauf ausrichten, in Sendelautheit exportieren.

## Starten

Du brauchst [Node.js](https://nodejs.org) ab Version 20.12 und Chrome oder Edge.

```bash
cd spotwerk
npm install
npm run build
npm start          # http://localhost:4400
```

Zum Weiterentwickeln: `npm run dev`.

## In vier Schritten zum Spot

1. Werbeclip ins Fenster ziehen. Harte Schnitte werden erkannt, die Spotlänge passt sich an.
2. **Spot-Assistent** öffnen, Stil und Energie wählen. Es entsteht ein komplettes Arrangement aus Drums, Percussion, Bass, Akkorden, Fläche, Melodie und Übergängen. Jede Note ist bearbeitbar.
3. Klänge tauschen, Noten ändern, Sprecher und Effekte dazulegen. Die Zeile ganz unten erklärt immer das Element unter der Maus.
4. **Export**: fertiges Video, WAV, Einzelspuren oder Rechtenachweis.

## Was drin ist

| Bereich | Funktionen |
| --- | --- |
| Arrangement | Clips verschieben, kürzen, teilen, kopieren, Filterfahrten, Lautstärke-Verläufe, Loop, Marker, Videospur mit Vorschaubildern |
| Session | 8 Szenen, Clips im Takt starten, Live-Aufnahme ins Arrangement, Mixer |
| Klänge | 23 Synthesizer-Presets, 6 Drumkits, Sampler, 74 gemeinfreie Samples, eigener Sample-Ordner |
| Bearbeiten | Schritt-Raster für Drums, Noten-Editor mit Tonleiter-Hilfe, Audio mit Tempo- und Tonhöhen-Anpassung |
| Werbung | Schnitterkennung, Tempovorschläge, Logo-Marke, automatische Absenkung unter Sprache, Spotlängen von 6 bis 90 Sekunden |
| Export | EBU R128 (−23 LUFS), ATSC A/85 (−24), Web (−14, −16), True-Peak-Begrenzer, Video ohne Neukodierung des Bildes, Einzelspuren als ZIP, Rechtenachweis |

Projekte werden im Browser automatisch gesichert und lassen sich als `.spotwerk`-Datei speichern. Das Video ist in der Datei nicht enthalten.

## ElevenLabs

Unter „Einstellungen“ den API-Schlüssel eintragen (oder `ELEVENLABS_API_KEY` in `.env`, Vorlage: `.env.example`). Er liegt nur in `.spotwerk/config.json` auf deinem Rechner und wird nie an den Browser zurückgegeben. Danach gehen Musik, Effekte, Sprecher, Musik passend zum Video und das Zerlegen fertiger Titel in Einzelspuren.

**Lizenz:** Musik aus den Selbstbedienungs-Tarifen darf laut [ElevenLabs Music Terms](https://elevenlabs.io/music-terms) nicht in Film, TV, Radio und Studio-Games laufen. Dafür braucht es einen Enterprise-Vertrag. Spotwerk warnt beim TV-Export.

## Artlist

- **Mit normalem Konto:** Tab „Artlist“, „Mit Artlist verbinden“. Suche und Vorhören laufen über den [offiziellen MCP-Zugang](https://artlist.io/mcp). Herunterladen geht darüber nicht: Titel auf artlist.io laden und in Spotwerk ablegen.
- **Mit Enterprise-API:** Client-ID und Secret unter „Einstellungen“ eintragen, dann lädt Spotwerk Titel direkt.

**Lizenz:** Für Kundenarbeit und Werbung ist eine Pro-Lizenz nötig.

## Stand der Prüfung

`npm test` prüft Signalverarbeitung, Generator und Dienste. `npm run e2e` bedient die App in Chromium und misst die exportierten Dateien mit ffmpeg nach (braucht ffmpeg, zip und Playwright). `node test/balance.mjs --mix` misst die Klangbalance aller Stile.

Noch nicht geprüft: ElevenLabs und Artlist mit echten Konten (nur gegen Nachbauten der Schnittstellen), MP4-Export mit H.264 und AAC (der Testbrowser kann nur WebM), Safari und Firefox.

## Grenzen

- VST- und AU-Plugins laufen nicht im Browser. Dafür gibt es die Einzelspuren für Ableton, Logic oder das Mischstudio.
- Keine freien Automationskurven, nur Filterfahrt und Lautstärke-Verlauf je Clip.
- Keine Audioaufnahme über Mikrofon.

## Ausblick

1. **ACE-Step auf dem eigenen PC:** [ACE-Step 1.5](https://github.com/ACE-Step/ACE-Step-1.5) (MIT-Lizenz) bringt einen lokalen API-Server mit (`uv run acestep-api`, Port 8001). Er passt als weiterer Anbieter in `server/api.mjs`, neben ElevenLabs.
2. **Kurzfassungen auf Knopfdruck:** aus dem 30-Sekünder automatisch 20, 15, 10 und 6 Sekunden, jeweils mit Logo-Akzent am Ende.
3. **Claude als Co-Produzent:** Spotwerk als MCP-Server, damit sich ein Spot im Gespräch umbauen lässt („Refrain später, Bass wärmer“).
4. **Desktop-App** mit direktem Dateizugriff und Plugin-Unterstützung.

## Lizenzen der mitgelieferten Klänge

Alle Samples in `public/sounds` stammen aus Sonic Pi und sind CC0. Herkunft je Datei: [`public/sounds/LIZENZEN.md`](public/sounds/LIZENZEN.md).
