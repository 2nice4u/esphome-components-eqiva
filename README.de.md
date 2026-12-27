# esphome-components-eqiva (Fork mit Stabilitäts-, Sicherheits- und Komfort-Patches)

[🇬🇧 English](README.md) · 🇩🇪 Deutsch

Fork von [digaus/esphome-components-eqiva](https://github.com/digaus/esphome-components-eqiva).
Protokoll und Verschlüsselung sind unverändert. Die wichtigsten Änderungen:

- **Sicherheit:** User Key beim Pairing aus dem Hardware-Zufallsgenerator (vorher per `rand()` erratbar), keine Schlüssel im Log, in Home Assistant oder in der Web-API, Längenprüfung aller Schloss-Antworten
- **Zuverlässigkeit:** Watchdog für verlorene Antworten, Befehle verfallen statt verspätet ausgeführt zu werden, Speicherfehler und Abstürze behoben
- **Energiemodi:** Schnell / Ausgewogen / Sparsam, live umschaltbar
- **Web-App direkt auf dem ESP:** Bedienung, Zugang (Benutzer/Passwort) und WLAN zur Laufzeit, Firmware-Update per Datei, Pairing per QR-Text (mit oder ohne Werksreset), Schlossantrieb einstellen, Kopplung entfernen (Schloss tauschen), Sicherung der Einstellungen als Datei (ohne Schlüssel)
- **Ereignisprotokoll:** wer wann auf- oder zugeschlossen hat, von Hand, Klingel, Sabotage (letzte 10 Ereignisse)
- **Ereignisse und Reaktionszeit:** alle Ereignisse mit Uhrzeit auf der Startseite, dazu die Zeit vom Befehl bis der Motor dreht, mit Ø, max und Ampel
- **Pairing abgesichert:** bei Fehlschlag oder Abbruch bleibt die bisherige Kopplung, Hinweis „Schloss nicht erreichbar“
- **Neu in der Komponente:** RSSI-Sensor der Verbindung, `on_paired`-Auslöser, klare Meldungen bei fehlendem Pairing oder Pairing-Modus
- **Eine kurze Gerätedatei** im ESPHome Builder, Pakete in [`packages/`](packages/) werden direkt von GitHub geladen: Energiemodi, Testmodus ohne Schloss und optionale Pakete für R503-Fingerprint, Status-LED und bis zu 6 Zeitpläne; Zähler für Motorläufe und Verbindungen mit Batteriewechsel-Verlauf (letzte 10 Sätze, mit Notiz zu Hersteller/Typ) (optional mit zufälliger Abweichung, offline per SNTP)

**Zuletzt im Betrieb mit ESPHome 2026.11.2** (je Version im [CHANGELOG](CHANGELOG.md); die laufende Version zeigt die Web-App unter Diagnose).

**Sprache:** Die Web-App gibt es ab 3.9.0 auf Deutsch und Englisch (Einstellungen → Darstellung auf diesem Gerät → Sprache,
ohne Wahl nach der Browsersprache). Namen in Home Assistant, Log und Anleitung bleiben deutsch.

Alle Details: [FORK-CHANGES.md](FORK-CHANGES.md)
Versionen und Änderungen: [CHANGELOG.md](CHANGELOG.md)

## Web-App

Die Bedienung läuft über eine eigene Web-App direkt auf dem ESP – am Handy und am PC, hell oder dunkel,
auch ohne Home Assistant und ohne Internet. Die ESPHome-Tabelle bleibt als „Expertenansicht“ erreichbar.

**▶ [Live-Demo ausprobieren](https://2nice4u.github.io/esphome-components-eqiva/)** – die echte Web-App mit einem simulierten Schloss, direkt im Browser (Schloss bedienen, Personen und Fingerprint, Zugangszeiten, Zeitplan, Einstellungen). Daneben ein deutlich markierter Simulationsbereich mit virtuellem R503-Fingerprint-Sensor (Finger wählen und antippen, Anlernen Bild für Bild) und einem Uhrzeit-Regler, um Zugangszeiten und Zeitpläne auszuprobieren. Es wird nichts an ein Gerät gesendet. Deutsch oder Englisch wie die App.

| Schloss (hell) | Zeitplan | Ereignisse und Reaktionszeit |
|---|---|---|
| ![Schloss](docs/img/gh-schloss-hell.png) | ![Zeitplan](docs/img/gh-zeitplan-hell.png) | ![Ereignisse und Reaktionszeit](docs/img/gh-reaktionszeit-hell.png) |

| Zeitplan bearbeiten | Schloss (dunkel) | Fingerprint (dunkel) |
|---|---|---|
| ![Zeitplan bearbeiten](docs/img/gh-zeitplan-bearbeiten.png) | ![Schloss dunkel](docs/img/gh-schloss-dunkel.png) | ![Fingerprint dunkel](docs/img/gh-fingerprint-dunkel.png) |

![PC-Ansicht (dunkel)](docs/img/gh-pc-dunkel.png)

Die Bilder zeigen Testdaten, keine echten Personen oder Bedienungen.

## Fertiges Image (ESP32-C3, ohne ESPHome)

Der einfachste Weg: Im [neuesten Release](https://github.com/2nice4u/esphome-components-eqiva/releases/latest) die
**`eqiva-smart-lock-c3-v….factory.bin`** laden und per USB über [web.esphome.io](https://web.esphome.io) flashen. Danach ins offene
WLAN **`eqiva-smart-lock-xxxxxx`**, `http://192.168.4.1/` öffnen, Zugang festlegen, Hardware (Fingerprint, Status-LED) und
Home Assistant einstellen, WLAN wählen. Updates: die `.ota.bin` aus dem Release in der Web-App hochladen.
Im Image steht nichts Persönliches (kein WLAN, Passwort oder Schlüssel), HA übergibt seinen Schlüssel beim Hinzufügen.
Pins fest nach Standardbelegung ([Fingerprint anschließen](docs/ANLEITUNG.md#7b-fingerprint-sensor-anschließen-r503)). Schritt für Schritt: [Anleitung, „Fertiges Image“](docs/ANLEITUNG.md#fertiges-image-ohne-esphome).

## Installation (ESPHome Builder in Home Assistant)

Im Builder steht nur eine kurze Gerätedatei, alles andere lädt ESPHome direkt von GitHub.
**Aktualisieren = „Install“ drücken.**

1. Im ESPHome Builder ein Gerät anlegen (oder ein bestehendes öffnen) → **Edit** → den Inhalt durch
   [`examples/eqiva-smart-lock-1.yaml`](examples/eqiva-smart-lock-1.yaml) ersetzen:

   ```yaml
   substitutions:
     name: eqiva-smart-lock-1
     friendly_name: Eqiva Smart Lock 1

   packages:
     eqiva:
       url: https://github.com/2nice4u/esphome-components-eqiva
       ref: main          # oder fest, z. B. v3.9.0
       refresh: 1d        # höchstens einmal am Tag neu holen (0s = bei jedem Install)
       files:
         - packages/eqiva-smart-lock-core.yaml
         - packages/eqiva-smart-lock-fingerprint.yaml   # R503 Fingerprint
         - packages/eqiva-smart-lock-status-led.yaml    # WS2812 Status-LED
         - packages/eqiva-smart-lock-schedule.yaml      # Zeitplan
         - packages/eqiva-smart-lock-large-flash.yaml   # größere Speicheraufteilung (ab 3.9.0 Pflicht, siehe unten)
   # dazu api/ota/wifi mit deinen Secrets – siehe Beispieldatei
   ```

2. Die Secrets aus [`secrets.example.yaml`](examples/secrets.example.yaml) in der `secrets.yaml` des Builders anlegen.
   Ein bestehendes Gerät: den bisherigen `name` und die bisherigen Secrets behalten, dann bleiben Einstellungen,
   Kopplung und Home-Assistant-Entitäten erhalten.
3. Abweichende Pins unter `substitutions` eintragen (Standardbelegung: siehe [Anleitung, Abschnitt 7b](docs/ANLEITUNG.md#7b-fingerprint-sensor-anschließen-r503)).
4. **Install** – beim ersten Mal per USB, danach übers WLAN. Dann `http://<IP des ESP>/` öffnen, zuerst **Benutzer und
   Passwort festlegen** (Pflicht) und der [Anleitung](docs/ANLEITUNG.md) folgen (MAC-Adresse und Schlüssel werden in der
   Web-App eingetragen, nicht in der YAML). Passwort vergessen: in HA „Web-Zugangsschutz zurücksetzen“ oder BOOT-Taste 10 s.

**BOOT-Taste am ESP** (die Taste, die beim Flashen für den Flash-Modus gebraucht wird):
- **3–8 s** halten und loslassen: **neues WLAN einrichten.** Fertiges Image: Das gespeicherte WLAN wird gelöscht (auch wenn es gerade
  verbunden ist), der ESP startet neu ins Ersatz-WLAN `http://192.168.4.1/` und zeigt die Einrichtung (30 Minuten offen, danach Strom
  aus/ein). Kopplung, Finger, Zeitpläne und Einstellungen bleiben. Eigener Build: nur ohne WLAN-Verbindung, Ersatz-WLAN für 10 Minuten. Weil das WLAN dort in der YAML steht,
  versucht der ESP es weiter, und das Ersatz-WLAN kann dabei immer wieder abbrechen. Das WLAN änderst du bei eigenen Builds über
  `secrets.yaml` und neues Flashen.
- **10 s** halten: Web-Zugangsschutz zurücksetzen (Benutzer und Passwort). Kopplung und Einstellungen bleiben.
- Andere Dauern haben keine Wirkung.

**Größere Speicheraufteilung** (Paket `eqiva-smart-lock-large-flash.yaml`): +192 KB Platz für die Firmware,
**ab 3.9.0 Pflicht** (ohne das Paket bricht das Kompilieren mit einem Hinweis ab). Ein bestehendes Gerät muss dafür **einmal per USB**
geflasht und danach **neu gepairt** werden – **vorher die Sicherung exportieren**. Danach geht wieder alles per OTA.
Schritt für Schritt: [Anleitung, Abschnitt 12a](docs/ANLEITUNG.md).

**Version wechseln:** statt `ref: main` einen Tag eintragen, z. B. `ref: v3.9.0`, und **Install**. Genauso lässt sich ein
Pre-Release testen (z. B. `ref: v3.9.0-test1`) – Pakete und Komponente kommen immer aus demselben Stand.
**Ohne Laden von GitHub (Offline-Builder):** [`examples/eqiva-smart-lock-1-lokal.yaml`](examples/eqiva-smart-lock-1-lokal.yaml) und die
Ordner [`packages/`](packages/) und [`components/`](components/) in den ESPHome-Ordner kopieren – Schritt für Schritt in der
[Anleitung](docs/ANLEITUNG.md#offline-builder-alles-lokal).

## Anleitung & Hilfe

Die vollständige Anleitung (Werksreset, Pairing, Bedienung, Ereignisse, Energiemodi, Reaktionszeit, Fingerprint,
Zeitplan, Testmodus, Sicherheit und Fehlersuche): **[docs/ANLEITUNG.md](docs/ANLEITUNG.md)**.
Die Web-App verlinkt sie unter Einstellungen → „Anleitung“.


## Einsatzbereich und Grenzen

Gedacht für **private Haushalte und kleine Gruppen**, nicht als Zutrittskontrolle für Firmen.

| Was | Grenze |
|---|---|
| Personen (Fingerprint) | 16, Name max. 15 Zeichen |
| Finger mit Zuordnung (Person/Hand/Finger/Aktion) | ca. 55 (begrenzt durch die Sicherung im Notizspeicher des R503, 512 Byte; abhängig von der Namenslänge) – darüber wird das Anlernen abgelehnt |
| Abdrücke im R503 | 200 (Plätze 0–199) |
| Übersicht „Angelernte Finger“ | ca. 10–13 Finger, danach „+N weitere“ (Home Assistant: max. 255 Zeichen); vollständige Liste im Log |
| Zeitpläne | 6 |
| Ereignisprotokoll | letzte 10 Ereignisse (bleiben über Neustarts erhalten; Home Assistant speichert den Verlauf) |
| Schloss pro ESP | 1 (für jedes Schloss ein eigener ESP) |

Außerdem fehlen für einen Firmeneinsatz: ein dauerhaftes Protokoll auf dem ESP (nur die letzten 10 Ereignisse),
Benutzerverwaltung mit Rollen, Ablaufdatum für Zugänge und eine Notfall-Freigabe über eine zentrale Stelle.
Der Fingerprint-Sensor ist außerdem kein zertifiziertes Sicherheitsprodukt.

## Original-Dokumentation

Die Beschreibung der ursprünglichen Komponente (Konfigurationsoptionen, Beispiel ohne die Pakete dieses Forks)
steht in der README des Originals:
[github.com/digaus/esphome-components-eqiva](https://github.com/digaus/esphome-components-eqiva#readme)

## Lizenz

Wie das Original unter der ESPHome-Lizenz (MIT und GPL), siehe [LICENSE](LICENSE).
