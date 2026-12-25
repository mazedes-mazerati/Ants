# Spotwerk

Musikstudio im Browser für Werbespots und House-Tracks. Aufgebaut wie Ableton Live (Session mit Clips und Szenen, Arrangement auf der Zeitachse), aber auf Werbung zugeschnitten: Video laden, Schnitte erkennen, Musik darauf ausrichten, in Sendelautheit exportieren.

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
2. **Spot-Assistent** öffnen, Stil und Energie wählen. Es entsteht ein komplettes Arrangement, jede Note ist bearbeitbar. Für hochwertige Marken gibt es drei durchkomponierte Stile: **Signature** (Filz-Klavier, Streicher), **Keynote** (Marimba, Pizzicato, tiefe Kick) und **Couture** (tiefe Streicher, Sub, Uhrwerk). Für den Club gibt es **House**, **Deep House**, **Tech House** und **Afro House**, auf Wunsch als ganzer Track mit Intro, Break und Höhepunkt bis sieben Minuten.
3. Klänge tauschen, Noten ändern, Sprecher und Effekte dazulegen. Die Zeile ganz unten erklärt immer das Element unter der Maus.
4. **Export**: fertiges Video, WAV, Einzelspuren oder Rechtenachweis.

## Was drin ist

| Bereich | Funktionen |
| --- | --- |
| Arrangement | Clips verschieben, kürzen, teilen, kopieren, Filterfahrten, Lautstärke-Verläufe, Loop, Marker, Videospur mit Vorschaubildern |
| Session | 8 Szenen, Clips im Takt starten, Live-Aufnahme ins Arrangement, Mixer |
| Groove | 16 große Schritte wie an einer Groovebox, Feinschliff je Schritt (Wirbel, Chance, Runde, Versatz), acht Griffe zum Halten, Szenen im Takt wechseln, Idee festhalten |
| Synths | zwei analoge Pulte mit allen Reglern und Kabeln, siehe unten |
| Echte Instrumente | 20 aufgenommene Instrumente (Flügel, Filz-Flügel, Streicher, Hörner, Harfe, Marimba …), 3 aufgenommene Kits, 3 Räume |
| Glas | 8 weitere Klänge und ein Drumkit aus echtem Glas: angeschlagen, gerieben, tief wie eine Schale, als Fläche, Glitzern und Sog, siehe unten |
| Synthesizer & Samples | 27 weitere Synthesizer-Klänge, 4 House-Kits, 6 elektronische Drumkits, Sampler, 74 gemeinfreie Samples, eigener Sample-Ordner |
| Bearbeiten | Schritt-Raster für Drums, Noten-Editor mit Tonleiter-Hilfe, Audio mit Tempo- und Tonhöhen-Anpassung |
| Werbung | Schnitterkennung, Tempovorschläge, Logo-Marke, automatische Absenkung unter Sprache, Spotlängen ab 6 Sekunden |
| Export | EBU R128 (−23 LUFS), ATSC A/85 (−24), Web (−14, −16), True-Peak-Begrenzer, Video ohne Neukodierung des Bildes, Einzelspuren als ZIP, Rechtenachweis |

Projekte werden im Browser automatisch gesichert und lassen sich als `.spotwerk`-Datei speichern. Das Video ist in der Datei nicht enthalten.

## Fertige Stücke öffnen

Liegt neben der Seite ein Ordner `stuecke/`, erscheinen die Stücke darin im Projektmenü, und ein Link wie `…#kellerstrom` öffnet eins davon direkt. `index.json` listet sie auf (`id`, `name` und `asset`, die Kennung eines Samples, das nur in diesem Stück steckt), dazu kommt je Stück eine Projektdatei `<id>.json`. Im Repo ist die Liste leer, weil die Dateien groß sind. Die Stücke selbst liegen nur in der Web-Version: Beim nächsten Hochladen `stuecke/index.json` dort nicht überschreiben.

## Die beiden Pulte

Zwei Synthesizer, deren Schaltung Spotwerk in Echtzeit nachrechnet, ohne Samples:

| Pult | Vorbild | Aufbau |
| --- | --- | --- |
| **Pult 26** | ARP 2600 | 3 Oszillatoren mit Sync, 24-dB-Filter in zwei Fassungen, Ringmodulator, Rauschen, Sample & Hold, Federhall, 33 Eingänge und 22 Ausgänge |
| **Pult 20** | Korg MS-20 | 2 Oszillatoren, Hochpass und Tiefpass mit Eigenschwingung in zwei Fassungen, 2 Hüllkurven, Steckfeld mit Rückkopplung |

- Ansicht **Synths** öffnen, Pult wählen, auf der Klaviatur oder mit A bis K spielen. 27 fertige Klänge zum Anfangen.
- **Kabel:** von einem Ausgang auf einen Eingang ziehen oder beide nacheinander antippen. Ein Kabel ersetzt die Verbindung, die sonst schon verdrahtet ist. Antippen am Eingang zieht es heraus.
- **Würfeln** variiert den Klang, **Klang zurücksetzen** holt ihn zurück. Jede Einstellung steckt im Projekt und klingt im Export genauso.
- Beide sind wie die Vorbilder einstimmig. Für Akkorde mehrere Spuren nehmen.

Die Pulte folgen dem Aufbau der Vorbilder. Mit echten Geräten verglichen wurden sie nicht. ARP und Korg haben mit Spotwerk nichts zu tun.

## Claude steuert Spotwerk (MCP)

Spotwerk bringt einen MCP-Server mit. Claude kann damit Spots und House-Tracks komponieren, Noten und Muster schreiben, Klänge tauschen, die Pulte bis zum letzten Kabel einstellen, dein Video laden, den Mix messen und exportieren. Du siehst jeden Schritt live im Fenster und kannst ihn mit Strg+Z zurücknehmen.

Einmal einrichten: `npm install && npm run build`. Dann je nach Programm:

- **Claude Code im Projektordner:** Ordner `Ants` öffnen und `claude` starten. Die Datei `.mcp.json` ist schon da, du musst den Server nur einmal erlauben.
- **Claude Code überall:** `claude mcp add --scope user spotwerk -- node /voller/pfad/Ants/spotwerk/server/mcp.mjs`
- **Claude Desktop:** Einstellungen, Entwickler, Konfiguration bearbeiten:

```json
{
  "mcpServers": {
    "spotwerk": { "command": "node", "args": ["/voller/pfad/Ants/spotwerk/server/mcp.mjs"] }
  }
}
```

Danach reicht ein Satz wie: „Bau mir einen 30-Sekünder im Stil Signature zu `/Users/ich/spot.mp4`, Klavier etwas dunkler, und exportiere für Web.“ Claude startet Spotwerk selbst und öffnet das Fenster. Exporte liegen in `spotwerk/exports`.

| Einstellung | Wirkung |
| --- | --- |
| `SPOTWERK_FENSTER=unsichtbar` | arbeitet ohne sichtbares Fenster |
| `SPOTWERK_CHROME=/pfad` | welcher Chrome dafür benutzt wird |
| `SPOTWERK_EXPORTS=/pfad` | anderer Ordner für Exporte |
| `PORT=4500` | anderer Port |

Der Server ist nur auf deinem Rechner erreichbar. API-Schlüssel gibt er nie an Claude weiter. Claude kann mit `ki_erzeugen` aber Guthaben deines ElevenLabs-Kontos verbrauchen.

## ElevenLabs

Unter „Einstellungen“ den API-Schlüssel eintragen (oder `ELEVENLABS_API_KEY` in `.env`, Vorlage: `.env.example`). Er liegt nur in `.spotwerk/config.json` auf deinem Rechner und wird nie an den Browser zurückgegeben. Danach gehen Musik, einzelne Bausteine passend zu Tonart und Tempo (z. B. ein Cello-Solo über deinem Arrangement), Effekte, Sprecher, Musik passend zum Video und das Zerlegen fertiger Titel in Einzelspuren.

**Lizenz:** Musik aus den Selbstbedienungs-Tarifen darf laut [ElevenLabs Music Terms](https://elevenlabs.io/music-terms) nicht in Film, TV, Radio und Studio-Games laufen. Dafür braucht es einen Enterprise-Vertrag. Spotwerk warnt beim TV-Export.

## Artlist

- **Mit normalem Konto:** Tab „Artlist“, „Mit Artlist verbinden“. Suche und Vorhören laufen über den [offiziellen MCP-Zugang](https://artlist.io/mcp). Herunterladen geht darüber nicht: Titel auf artlist.io laden und in Spotwerk ablegen.
- **Mit Enterprise-API:** Client-ID und Secret unter „Einstellungen“ eintragen, dann lädt Spotwerk Titel direkt.

**Lizenz:** Für Kundenarbeit und Werbung ist eine Pro-Lizenz nötig.

## Stand der Prüfung

| Befehl | prüft |
| --- | --- |
| `npm test` | Signalverarbeitung, die beiden Pulte (Stimmung, Kabel, Stabilität), Generator, Dienste, Eingaben der Fernsteuerung |
| `npm run e2e` | bedient die App in Chromium und misst die Exporte mit ffmpeg nach (braucht ffmpeg, zip, Playwright) |
| `npm run mcp:test` | steuert Spotwerk über MCP, vom leeren Projekt bis zum fertigen Video |
| `node test/balance.mjs --mix` | Lautheit, Klangbalance und Knackser aller Stile |
| `node test/klang.mjs` | Stimmung, Pegel und Einsatz jedes Instruments, Ton für Ton |
| `node test/export-gleich.mjs` | derselbe Spot klingt bei jedem Export gleich |

Noch nicht geprüft: ElevenLabs und Artlist mit echten Konten (nur gegen Nachbauten der Schnittstellen), MP4-Export mit H.264 und AAC (der Testbrowser kann nur WebM), Safari und Firefox. Wie etwas klingt, beurteilt kein Test, das entscheiden deine Ohren.

## Grenzen

- VST- und AU-Plugins laufen nicht im Browser. Dafür gibt es die Einzelspuren für Ableton, Logic oder das Mischstudio.
- Keine freien Automationskurven, nur Filterfahrt und Lautstärke-Verlauf je Clip.
- Keine Audioaufnahme über Mikrofon.

## Ausblick

1. **ACE-Step auf dem eigenen PC:** [ACE-Step 1.5](https://github.com/ACE-Step/ACE-Step-1.5) (MIT-Lizenz) bringt einen lokalen API-Server mit (`uv run acestep-api`, Port 8001). Er passt als weiterer Anbieter in `server/api.mjs`, neben ElevenLabs.
2. **Kurzfassungen auf Knopfdruck:** aus dem 30-Sekünder automatisch 20, 15, 10 und 6 Sekunden, jeweils mit Logo-Akzent am Ende.
3. **Desktop-App** mit direktem Dateizugriff und Plugin-Unterstützung.

## Glas

Im Klangbrowser ganz oben. Alles beruht auf echten Glasaufnahmen; wo gerechnet wird, steht es dabei.

| Klang | Wofür | Woraus |
| --- | --- | --- |
| **Gläser** | Melodien, Muster | angeschlagene Wassergläser, drei Anschlagstärken, oben und unten umgestimmt |
| **Kristallglas** | Logo, einzelne kostbare Töne | echter Anschlag; der lange Ausklang ist aus den gemessenen Teiltönen berechnet |
| **Glasharmonika** | gehaltene Töne, Melodien | mit nassem Finger geriebene Weingläser |
| **Glasschale** | ruhige, tiefe Töne | dieselben Gläser, rund zwei Oktaven tiefer |
| **Glasbass** | Fundament | berechneter Bass mit echtem Glas als Anschlag |
| **Klares Glas** | Fläche | angeschlagenes und geriebenes Glas, eingefroren |
| **Glasregen** | Glitzern, Übergänge | hunderte einzelne Glasschläge |
| **Rückwärts-Glas** | Sog in einen Schnitt | Kristallglas rückwärts, endet genau auf dem Notenende |
| **Glas Kit** | Rhythmus | jedes Pad aus Glas, nur Kick und Schlag haben einen berechneten tiefen Körper |

Die Fläche **Glas & Licht** (Vibraphon, Weingläser, Handchimes, Geigen) gehört ebenfalls dazu. Neu bauen: `python3 tools/glas.py <VCSL> <VSCO-2-CE> <freepats-glass>`.

## Lizenzen der mitgelieferten Klänge

Alles ist CC0 und damit frei für kommerzielle Produktionen, ohne Nennung:

- Aufgenommene Instrumente aus VCSL, VSCO 2 CE und freepats/glass: [`public/instruments/LIZENZEN.md`](public/instruments/LIZENZEN.md)
- Samples aus Sonic Pi: [`public/sounds/LIZENZEN.md`](public/sounds/LIZENZEN.md)
