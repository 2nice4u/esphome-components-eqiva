# Eqiva Smart Lock – Anleitung & Hilfe

[English](GUIDE.md) · **Deutsch**

Gilt für Version 3.11.0 (Komponente, Pakete und Web-App mit gleicher Versionsnummer).

Zwei Wege: **fertiges Image** für den ESP32-C3 (ohne ESPHome, alles in der Web-App einstellen) oder **eigener Build** im
ESPHome Builder (Gerätedatei, Pins und Pakete frei wählbar).

**Einrichten und Aktualisieren:** Im ESPHome Builder von Home Assistant reicht eine kurze Gerätedatei
([`examples/eqiva-smart-lock-1.yaml`](../examples/eqiva-smart-lock-1.yaml)). Darin stehen Name, abweichende Pins,
die gewünschten Pakete und die Zugangsdaten aus der `secrets.yaml` (API, OTA, WLAN). Benutzer und Passwort der Web-App
legst du nach dem ersten Start in der Web-App fest (Abschnitt 0). Pakete, Web-App und Komponente lädt ESPHome
selbst von GitHub. Aktualisieren = **Install** drücken (mit `refresh: 1d` höchstens einmal am Tag neu geholt,
für sofort `refresh: 0s`). Auf eine feste Version wechseln: `ref: v3.9.0` statt `ref: main`, ein Pre-Release testen: z. B. `ref: v3.9.0-test1`.
Änderungen: [CHANGELOG.md](../CHANGELOG.md)

### Fertiges Image (ohne ESPHome)

Für einen **ESP32-C3 mit 4 MB Flash**. Im Image steht nichts Persönliches (kein WLAN, kein Passwort, kein Schlüssel) –
alles wird nach dem Flashen in der Web-App eingestellt. Pins fest nach der Standardbelegung (Fingerprint: Abschnitt 7b, Status-LED GPIO8).

1. **Datei laden:** im [neuesten Release](https://github.com/2nice4u/esphome-components-eqiva/releases/latest) unter „Assets“
   **`eqiva-smart-lock-c3-v….factory.bin`**.
2. **Flashen per USB:** ESP per USB-Kabel an den PC, in Chrome oder Edge **[web.esphome.io](https://web.esphome.io)** öffnen →
   „Connect“ → Port wählen → „Install“ → die `.factory.bin` wählen. (Bootet der ESP nicht in den Flash-Modus: BOOT-Taste
   gedrückt halten, kurz RESET drücken, BOOT loslassen.) Das WLAN kann man dort gleich mit eintragen – dann weiter bei Schritt 4.
3. **Ersatz-WLAN:** Etwa 30 s nach dem Start öffnet der ESP das offene WLAN **`eqiva-smart-lock-xxxxxx`**. Mit dem Handy
   verbinden und **`http://192.168.4.1/`** öffnen.
4. **Einrichten in der Web-App:**
   - **Zugang:** Benutzername und Passwort festlegen (Pflicht, gleich als Erstes – bis dahin kann jeder in Funkreichweite die Seite öffnen).
   - **Hardware:** „Fingerprint (R503) angeschlossen“ und „Status-LED (WS2812) vorhanden“ nur einschalten, wenn sie dran sind (ab Werk aus).
   - **Home Assistant:** „Home Assistant verwenden“ an (Standard) oder aus, wenn das Schloss ohne HA laufen soll (z. B. nur per Web-App/WireGuard).
   - **WLAN:** Netz aus der Liste antippen (leer? „Netze suchen“ – die Verbindung zum Handy kann dabei ein paar Sekunden hängen),
     Passwort, „Speichern und verbinden“. Der ESP startet neu und verbindet sich.
     Das Handy wieder ins eigene WLAN, dann **`http://eqiva-smart-lock-xxxxxx.local/`** öffnen (oder die IP aus dem Router).
     Falsches Passwort? Nach etwa 30 s ist das Ersatz-WLAN wieder da.
5. **Home Assistant:** Unter Einstellungen → Geräte & Dienste wird das Gerät meist automatisch gefunden („ESPHome“ → Hinzufügen).
   HA übergibt dabei einen eigenen Schlüssel, danach ist die Verbindung verschlüsselt. Das geht in den **ersten 30 Minuten nach dem
   Start** – sonst ESP einmal neu starten (Strom aus/an oder Web-App → Einstellungen → ESP neu starten). Stand: Einstellungen →
   **Home Assistant** („bereit zum Hinzufügen (noch … min)“, „verbunden (verschlüsselt)“, „aus“).
6. **Schloss koppeln:** Abschnitt 2.

**Updates:** im neuesten Release die **`.ota.bin`** laden und in der Web-App unter Einstellungen → Firmware-Update hochladen
(die App verlinkt sie direkt, sobald es eine neue Version gibt). Einstellungen, Kopplung und Finger bleiben. Eine ESPHome-OTA gibt
es im Image nicht – Updates gehen nur über die Web-App, geschützt durch den Web-Zugang.

**Ersatz-WLAN später:** Nach der ersten erfolgreichen WLAN-Verbindung geht es **nie mehr von selbst** an, auch nicht bei einem
WLAN-Ausfall (Schloss, Fingerprint und Zeitplan laufen ohne WLAN weiter). Neues WLAN nötig (z. B. Router getauscht)? **BOOT-Taste
3–8 s drücken** und loslassen: Der ESP **löscht das gespeicherte WLAN** (auch wenn es gerade verbunden ist), startet neu und öffnet das
Ersatz-WLAN mit der Einrichtung (Web-App unter `http://192.168.4.1/`, Zugang wie gewohnt). Kopplung, Finger, Zeitpläne und Einstellungen
bleiben. Das Ersatz-WLAN ist 30 Minuten offen; danach Strom aus und wieder ein (oder erneut BOOT 3–8 s).

> Warum so? Ein offenes Ersatz-WLAN vor der Haustür wäre bei längerem WLAN-Ausfall für jeden erreichbar. Die Web-App ist zwar durch
> den Zugang geschützt – trotzdem bleibt das Ersatz-WLAN nach der Einrichtung aus, und die HA-Schnittstelle nimmt ohne Schlüssel
> keine Verbindung an.

### Offline-Builder (alles lokal)

Für einen ESPHome Builder ohne Zugriff auf GitHub gibt es die Gerätedatei
[`examples/eqiva-smart-lock-1-lokal.yaml`](../examples/eqiva-smart-lock-1-lokal.yaml). Sie lädt nichts aus dem Internet,
sondern bindet Pakete, Web-App und Komponente aus Ordnern neben der Datei ein.

1. Auf einem Rechner mit Internet das gewünschte Release öffnen
   ([Releases](https://github.com/2nice4u/esphome-components-eqiva/releases)) und unter „Assets“ **Source code (zip)** laden, entpacken.
2. In den ESPHome-Ordner von Home Assistant kopieren (meist `/config/esphome/`, z. B. per Samba-Freigabe oder File editor):
   - die Ordner **`packages/`** und **`components/`** komplett
   - `examples/eqiva-smart-lock-1-lokal.yaml` – im ESPHome-Ordner direkt ablegen, nicht in `examples/`, und z. B. in
     `eqiva-smart-lock-1.yaml` umbenennen

   ```
   /config/esphome/eqiva-smart-lock-1.yaml
   /config/esphome/packages/eqiva-smart-lock-core.yaml …
   /config/esphome/components/eqiva_ble/ …
   /config/esphome/components/eqiva_key_ble/ …
   /config/esphome/secrets.yaml
   ```
3. In der Gerätedatei Name, abweichende Pins und die gewünschten Pakete (`packages:`) einstellen, Secrets in der `secrets.yaml`
   anlegen (Vorlage: [`secrets.example.yaml`](../examples/secrets.example.yaml)).
4. **Install.**

**Aktualisieren:** die Ordner `packages/` und `components/` **beide komplett** durch die neue Version ersetzen (alte Ordner vorher
löschen, nie Dateien verschiedener Versionen mischen), die Gerätedatei behalten und **Install**. Neue Einstellungen in der
Gerätedatei stehen im [CHANGELOG](../CHANGELOG.md) unter „Handlungsbedarf“.

> ESPHome selbst braucht beim allerersten Kompilieren einmal Internet für seine Build-Werkzeuge (Compiler, ESP-IDF). Danach
> liegen sie im Cache, und auch ohne Internet läuft jeder weitere Build. Auch der Hinweis auf neue Versionen in der Web-App
> braucht Internet im Browser, nicht am ESP.

## Die Web-App

Unter `http://<IP des ESP>/` öffnet sich die Web-App (nach Benutzername und Passwort, siehe Abschnitt 0).
Sie läuft direkt auf dem ESP, auch ohne Internet, am Handy und am PC.

| Bereich | Inhalt |
|---|---|
| **Schloss** | Bedienfeld mit Neon-Schloss (Zustand, Zu · Auf · Öffnen), Batterie, Empfang, Motorläufe, Verbindungen, Energiemodus, Bluetooth, „Ereignisse und Reaktionszeit“ |
| **Fingerprint** | Personen mit ihren Fingern; Finger antippen = Aktion ändern, neu anlernen, löschen; Stift = Person umbenennen; „+ Anlernen“ = Assistent |
| **Zeitplan** | bis zu 6 Zeitpläne als Liste: antippen = bearbeiten, Schalter Ein/Aus, 🗑 = löschen, + Zeitplan |
| **Einstellungen** | Einrichtung (Pairing, Schlossantrieb, Neustart), Energiemodus, Zustandsfarben, Türgriff, Batterie, Animationen, Fingerprint, Sabotage-Erkennung, Sicherung, Diagnose |

- **Kopfzeile** (auf allen Seiten): links das Schloss-Symbol in der Farbe des Zustands (grün zu, rot auf, blau geöffnet, grau Motor läuft) und der Zustand als Wort, daneben die **Version** (z. B. „v3.5.9 ↗“, öffnet die Release-Übersicht auf GitHub; leuchtet blau und pulsiert, wenn es eine neuere Version gibt); rechts der Umschalter **Automatisch · Hell · Dunkel** (drei runde Knöpfe, der gewählte mit blauem Ring) und darunter die **Uhrzeit des ESP**. Steht dort ein gelbes „⚠ --:--“, kennt der ESP keine Uhrzeit – der Zeitplan pausiert dann.
- **Bedienfeld (Startseite):** ein gläsernes Neon-Schloss auf Leiterbahnen mit Vias, über die Lichtimpulse laufen – grün verriegelt, rot aufgeschlossen/geöffnet, orange Motor läuft, gelb unbekannt. Aufgeschlossen fährt der **Bügel nach oben** (rechts offen), verriegelt sitzt er unten. Im Tagmodus mit farbigen Konturen, im Nachtmodus mit hellen Neon-Konturen; das Schloss hat keinen eigenen Hintergrund. Darunter groß der Zustand und drei Knöpfe **Zu · Auf · Öffnen** mit farbigem Doppelring (der Knopf des aktuellen Zustands ist kräftig gefüllt). Beim Laden der Seite ist das Schloss grau, bis der Zustand vom ESP da ist.
- **Sprache** (Einstellungen → Darstellung auf diesem Gerät): **Deutsch** oder **English**. Ohne Wahl nach der Sprache des Browsers. Gilt nur für den jeweiligen Browser; Home Assistant, das Log und die Namen der Einstellungen in HA bleiben deutsch.
- **Animationen** (Einstellungen → Darstellung auf diesem Gerät): **Automatisch** (normal; wünscht das Gerät „weniger Bewegung“, laufen die Lichtimpulse langsam statt gar nicht) · **An** · **Langsam** (etwa ⅓ Tempo) · **Aus** (keine Impulse, kein Leuchten, der Bügel springt). Die Wahl gilt nur für den jeweiligen Browser.
- **Motorläufe und Verbindungen** (Kacheln auf der Startseite): seit dem letzten Batteriewechsel gezählt – jeder Motorlauf (auch über die Tasten am Schloss) und jeder Verbindungsaufbau. Die Werte bleiben über Neustarts erhalten und sind als Sensoren „Motorläufe“ und „Verbindungsaufbauten“ auch in Home Assistant.
- **Batterie** (Einstellungen): seit wann die Batterien drin sind, Motorläufe, Verbindungen und Tage. **„Batterien gewechselt“** (mit Rückfrage) setzt die Zähler auf 0 und legt den bisherigen Satz in den Verlauf; die **letzten 10 Wechsel** stehen darunter mit Zeitraum, Tagen, Motorläufen und Verbindungen – so lassen sich Batterien und Akkus vergleichen. Zu jedem Satz kannst du eine **Notiz mit Hersteller/Typ** (z. B. „Duracell Plus“, bis 20 Zeichen) eintragen: beim Wechseln für die neuen Batterien, beim aktuellen Satz über „Bearbeiten“. Der Verlauf liegt nur auf dem ESP (Sensoren „Batterie-Verlauf 1/2“, in Home Assistant standardmäßig ausgeblendet).
  - **„Bearbeiten“** (oben rechts): aktuellen Satz nachtragen – **Eingelegt am** (daneben „= vor X Tagen“), **Motorläufe bisher** und optional **Verbindungen bisher** (leer = bleibt). Praktisch, wenn die Batterien schon vor dem Update drin waren; der ESP zählt von dort weiter.
  - **Mülleimer** hinter einem vergangenen Wechsel: löscht ihn nach Rückfrage (springt nach 5 s ohne Antwort zurück). Vergangene Wechsel lassen sich nicht nachtragen oder bearbeiten.
- **Zustandsfarben** (Einstellungen → Schloss): „Verriegelt grün“ (Standard) oder „Verriegelt rot“. Gilt für Schloss, Knöpfe, Kopfzeile, Ereignis-Symbole, Status-LED und die Bestätigung am Fingerprint-Ring. Grün/Rot für gut/schlecht (Reaktionszeit, Bluetooth, ✓/✗, Finger erkannt/abgewiesen) bleibt.
- **Update-Hinweis:** Die Web-App fragt bei jedem Laden der Seite sofort bei GitHub nach der neuesten veröffentlichten Release (das macht der Browser, nicht der ESP – der ESP braucht kein Internet). Ohne Internet bleibt der Versions-Chip einfach beim zuletzt bekannten Stand.
- **Kachel „Bluetooth“** (Startseite): **Verbunden** (grün) · **Verbindungsaufbau** (blau, Symbol pulsiert) · **Idle** (grau; im Sparmodus mit „verbindet bei Bedarf“ – das ist dort der Normalzustand) · **Schloss nicht gefunden** (gelb: ein Befehl kam bis zum Zeitlimit nicht zum Schloss durch) · **Verbindungsfehler** (rot: der Verbindungsaufbau ist gescheitert). Ein Fehler bleibt stehen, bis eine Verbindung klappt oder ein neuer Befehl kommt; läuft schon der nächste Versuch, steht darunter „neuer Versuch …“ (in Home Assistant: „Verbindungsfehler – neuer Versuch …“). In Home Assistant heißt der Sensor „Bluetooth“.
- **„Stand: vor … min“** (Startseite, über dem Schloss): wie alt die letzte Statusmeldung des Schlosses ist („gerade eben“, „vor 6 min“ …), daneben **Aktualisieren** (fragt den Zustand sofort ab). Gelb, wenn keine Verbindung besteht und der Stand älter als 5 Minuten ist – der Zustand könnte dann veraltet sein (z. B. von Hand aufgeschlossen). Grundlage: Sensor „Letzte Statusmeldung“, Knopf „Status abfragen“.
- **Beim Laden:** Die Web-App zeigt sofort den zuletzt gesehenen Stand (im Browser gemerkt), abgedunkelt mit „Stand von vorhin ·
  aktualisiere …“ – die Knöpfe gehen erst, wenn nach 1–2 s die echten Werte vom ESP da sind. Ohne gemerkten Stand (erster Aufruf,
  anderer Browser) erscheint kurz „Verbinde mit dem ESP …“.
- **Auf dem Handy wie eine App:** in Chrome die Seite öffnen, Menü ⋮ → „Zum Startbildschirm hinzufügen“.
- **Einrichtung** (Einstellungen): Schloss koppeln (Pairing-Assistent), Kopplung entfernen, Schlossantrieb einstellen, ESP neu starten.
- **Expertenansicht** (Einstellungen, ganz unten): die bisherige ESPHome-Tabelle mit allen Entitäten –
  für BLE-Einstellungen von Hand und die Log-Stufe.
  Sie wird erst beim Öffnen aus dem Internet geladen (ohne Internet erscheint ein Hinweis). Zurück mit „← Zur App“.
- Die Bezeichnungen in dieser Anleitung („BLE Pair Card Key“, „Anlern-Scans“ …) sind die Namen der
  Entitäten in der Expertenansicht und in Home Assistant.

## 0. Zugang, WLAN und Update

### Web-Zugang (Pflicht)

Beim ersten Öffnen zeigt die Web-App nur **„Zugang einrichten“**: Benutzername (Vorschlag `admin`) und Passwort (8–64 Zeichen,
ohne Umlaute, Anführungszeichen und Backslash) festlegen. Die Seite lädt danach neu, der Browser fragt nach der Anmeldung.
Vorher geht nichts anderes – auch kein Pairing (Einrichtungsstatus/Ereignis „✗ Pairing gesperrt – zuerst Web-Zugang einrichten“).

- **Ändern:** Einstellungen → **Zugang und WLAN** → „Benutzer/Passwort ändern“.
- **Passwort vergessen?** In Home Assistant **„Web-Zugangsschutz zurücksetzen“** drücken oder am ESP die **BOOT-Taste 10 s halten**
  (3–8 s drücken und loslassen = WLAN neu einrichten, siehe „Fertiges Image“).
  Danach zeigt die Web-App wieder „Zugang einrichten“. Kopplung und Einstellungen bleiben. Ohne HA und ohne Zugang zur Taste: per USB neu flashen.
- **Zugang fest in der YAML:** Steht in der Gerätedatei `web_server: auth:` mit eigenem Passwort (so war es bis 3.7.0), gilt weiter die YAML.
  Die Web-App zeigt dann „aus der Gerätedatei (YAML)“, Ändern und Zurücksetzen gehen nur dort.
- Die Web-App läuft über HTTP: Die Anmeldung selbst ist geschützt (Digest), ein neues Passwort geht beim Setzen aber unverschlüsselt durchs
  Heimnetz. Deshalb nur im eigenen Netz einrichten.

### WLAN wechseln

Einstellungen → **Zugang und WLAN** → „WLAN wechseln“: Netz aus der Liste antippen oder den WLAN-Namen eintragen (z. B. für ein
verstecktes Netz), Passwort eingeben, „Verbinden“. Die Liste zeigt die Netze, die der ESP beim letzten Start gefunden hat – ohne Neustart
wird nicht neu gesucht. Mit `wifi: fast_connect: true` sucht der ESP beim Start nicht, dann bleibt die Liste leer. Die Web-App verliert dabei die
Verbindung; im neuen WLAN bekommt der ESP meist eine andere IP-Adresse (siehe Router bzw. Home Assistant). Klappt die Verbindung nicht
binnen 30 s, geht der ESP von selbst zurück ins bisherige WLAN (Ereignis „📶 WLAN-Wechsel fehlgeschlagen: … nicht erreichbar – altes WLAN“).
Im Ersatz-WLAN ohne gespeichertes WLAN (Ersteinrichtung) speichert „Speichern und verbinden“ das WLAN und startet neu.

> Bei eigenen Builds mit WLAN in der YAML gilt das neue WLAN nur bis zum nächsten **Install mit geänderter Konfiguration** – dann
> nimmt der ESP wieder das WLAN aus der YAML. Dauerhaft also in der `secrets.yaml` ändern. Findet der ESP kein WLAN, öffnet er
> sein Ersatz-WLAN (Hotspot aus der Gerätedatei), die Web-App ist dann unter `http://192.168.4.1/` erreichbar.

### Hardware und Home Assistant

- **Hardware** (Einstellungen): „Fingerprint (R503) angeschlossen“ und „Status-LED (WS2812) vorhanden“. Aus = der Sensor wird nicht
  abgefragt bzw. am LED-Pin kommt nichts an; der Bereich Fingerprint ist dann ausgeblendet. Im fertigen Image ab Werk aus, bei eigenen
  Builds mit den Paketen an. War der Sensor beim Start nicht angeschlossen, startet der ESP beim Einschalten neu (der Sensor wird nur
  beim Start eingerichtet). Ohne Sensor steht beim Start einmal „fingerprint_grow … failed“ im Log – das ist dann normal.
- **Home Assistant** (Einstellungen): Zustand der Verbindung. Im fertigen Image dazu der Schalter **„Home Assistant verwenden“**:
  - **aus:** War HA schon hinzugefügt, fragt die App nach („Kopplung mit Home Assistant löschen?“). Der ESP löscht den Schlüssel von HA
    und startet neu. Danach nimmt die HA-Schnittstelle keine Verbindung mehr an (sinnvoll ohne HA, z. B. nur Web-App per WireGuard);
    in HA erscheint das Gerät als „nicht verfügbar“ und kann dort gelöscht werden.
  - **wieder an:** Neustart, danach 30 min zum erneuten Hinzufügen in HA (das alte Gerät in HA vorher löschen).

### Firmware-Update in der Web-App

Einstellungen → **Firmware-Update** zeigt die installierte und die neueste Version. Bei eigenen Builds aktualisiert man wie gewohnt im
ESPHome Builder („Install“). Mit dem fertigen Image (Datei **`.ota.bin`** aus dem Release):
„Datei wählen“ → „Hochladen und installieren“. Der ESP startet danach neu, Einstellungen, Kopplung und Finger bleiben.
Gibt es im neuesten Release eine `.ota.bin`, verlinkt die Web-App sie direkt – aber nur beim fertigen Image; bei eigenen Builds nie die `.ota.bin` aus dem Release hochladen (sie würde den eigenen Build durch das Image ersetzen). Ab 3.9.2 erkennt die App die Release-Datei am Namen `eqiva-smart-lock-c3-….ota.bin` und lädt sie bei eigenen Builds nicht hoch. Die App prüft, dass es eine ESP32-Firmware ist,
und lehnt die `.factory.bin` (nur für das erste Flashen per USB) ab. Das Hochladen ist durch den Web-Zugang geschützt.

## 1. Werksreset (optional)

> Nötig, wenn das Schloss neu eingerichtet werden soll. Alle Benutzer und Einstellungen gehen verloren.

1. Batteriedeckel abziehen und **eine** Batterie herausnehmen.
2. Taste **Verriegeln** gedrückt halten und dabei die Batterie wieder einsetzen. Halten, bis die LED **schnell orange blinkt** (ca. 4 s), dann loslassen.
3. **Verriegeln** erneut ca. 4 s halten, bis die LED **grün** leuchtet.
4. Das Schloss fährt einmal auf „offen“ und startet neu.

## 2. Pairing (Schloss mit dem ESP koppeln)

**In der Web-App:** Einstellungen → Einrichtung → **„Schloss koppeln (Pairing)“**. Zuerst die Auswahl:

- **„Schloss behalten (ohne Reset)“** – der übliche Weg. Der ESP wird als weiterer Benutzer angelernt, alles andere im Schloss bleibt
  (Einstellungen, Eqiva-App, andere Benutzer). Das Schloss vergibt selbst den nächsten freien Platz (8 Plätze, User 0–7); der bisherige
  Platz des ESP bleibt belegt, bis er in der Eqiva-App (Benutzerverwaltung) gelöscht wird. Die Komponente kann keine Benutzer löschen.
- **„Schloss zurücksetzen (Werksreset)“** – für ein gebrauchtes Schloss, wenn alle Plätze belegt sind oder es sich falsch verhält. Der
  Assistent zeigt die Schritte (wie Abschnitt 1). Alle Benutzer im Schloss werden gelöscht, auch die Eqiva-App muss neu gekoppelt werden.
  Nach dem Pairing „Schlossantrieb einstellen“ und einmal über die Tasten zu- und aufschließen (Abschnitt 3).

Danach QR-Code der Keycard mit der Handy-Kamera oder Google Lens scannen, den Text kopieren und einfügen; der Assistent führt durch die
Schritte. Pairing geht erst, wenn der Web-Zugang eingerichtet ist (Abschnitt 0).

**In der Expertenansicht:**

1. QR-Code der **Keycard** mit einer beliebigen QR-App scannen.
2. Den **kompletten Text** (beginnt mit `M001A…`) bei **BLE Pair Card Key** (Expertenansicht) einfügen und mit Enter bestätigen. Die MAC-Adresse wird daraus automatisch übernommen.
3. Am Schloss die Taste **Öffnen** ca. 5 s halten, bis die LED **schnell orange blinkt**.
4. Sofort **BLE Pair _Start_** drücken.
5. Fertig, wenn der **Einrichtungsstatus** ✅ zeigt („✅ Gekoppelt – Zustand wird abgefragt …“). Das Schloss trennt nach dem Pairing kurz die Verbindung; danach fragt der ESP den Zustand selbst ab.

> Ein neu gekoppeltes (oder zurückgesetztes) Schloss meldet **„unbekannt“**, bis es sich einmal bewegt hat. Dann einmal **Zu** oder **Auf** drücken.

**Pairing abbrechen:** Im Assistenten „Pairing abbrechen“ (Expertenansicht: Button „Pairing abbrechen“). Ein abgebrochenes
oder nicht bestätigtes Pairing ändert nichts: MAC-Adresse, Schlüssel und User-ID bleiben, auch nach einem Neustart.

**Schloss tauschen / Kopplung entfernen:** Einstellungen → Einrichtung → **„Kopplung entfernen“** (zweimal bestätigen).
Der ESP vergisst MAC-Adresse und Schlüssel und verbindet sich nicht mehr. Danach das neue Schloss wie oben koppeln.
Der ESP bleibt im alten Schloss als Benutzer angelernt – dort per Eqiva-App (Benutzerverwaltung) oder Werksreset austragen.

## 3. Nach einem Werksreset: Schloss einstellen

In der Web-App: Einstellungen → **„Schlossantrieb einstellen“**, dann „Am Schloss übernehmen“. In der Expertenansicht:

Unter **Schloss Einstellungen** Schließrichtung, Schlüsselposition und Umdrehungen wählen, dann **Lock Settings _Apply_** drücken.

Bestätigt das Schloss die Einstellung, steht in den Ereignissen **„⚙️ Schlossantrieb übernommen“**.

Die drei Werte werden immer zusammen geschickt:
- **Schließrichtung:** Richtung, in die der Knauf zum Zuschließen gedreht wird (von innen gesehen).
- **Schlüsselposition:** Stellung des Schlüssels, in der er sich abziehen lässt.
- **Umdrehungen:** volle Umdrehungen von ganz auf bis ganz zu.

> **Danach kalibrieren:** Im eingebauten Zustand einmal über die **Tasten am Schloss** zu- und wieder aufschließen – erst dann kennt das Schloss seine Endpunkte. Falsche Werte oder mehrfaches Übernehmen hintereinander bringen das Schloss durcheinander: „Auf“ reagiert nicht oder verzögert, der Motor läuft sehr lange. Dann Werte prüfen, **einmal** übernehmen und kalibrieren. Läuft der Motor länger als 10 s (Öffnen 15 s), steht in den Ereignissen „⚠️ Motor lief … s – Schlossantrieb prüfen/kalibrieren“.

## 4. Bedienung: Zuschließen, Aufschließen, Öffnen

| Button | Was passiert |
|---|---|
| **Zuschließen** | Riegel wird zugeschlossen |
| **Aufschließen** | Riegel wird aufgeschlossen, die Tür bleibt zu (Klinke drücken zum Öffnen) |
| **Öffnen** | aufschließen und **Tür komplett öffnen** (Schloss zieht die Falle kurz zurück) – Tür lässt sich auch mit Knauf aufziehen |

**Schon im Zielzustand:** Zu und Auf fahren nicht, wenn das Schloss schon so steht (spart Motorlauf und Batterie). Der ESP schaut dafür
vorher auf den Zustand: bei bestehender Verbindung sofort, sonst fragt er ihn erst ab (kostet etwa 0,1–0,3 s). Im Ereignisprotokoll steht
dann z. B. „🔓 Zeitplan 4 – war schon auf“. Kommt kein Zustand, wird der Befehl wie früher trotzdem gesendet. **Öffnen** wird immer ausgeführt.

Was „Öffnen“ macht, hängt von der Auswahl **„Türgriff außen“** (Schloss Einstellungen) ab:

| Türgriff außen | „Öffnen“ bewirkt |
|---|---|
| **Knauf** (Standard) | Tür wird **komplett geöffnet** und lässt sich von außen aufziehen |
| **Türklinke** | wie „Aufschließen“ – die Klinke drückt man selbst. Ist das Schloss schon auf, passiert nichts. |

> Gilt für alle Wege: Web-GUI, Home Assistant (`lock.open`) und Fingerprint mit Aktion „Öffnen“ oder „Umschalten“. Bei „Knauf“ zeigt die Startseite das als gelben Hinweis unter den Knöpfen, die Einstellungen erklären es unter der Auswahl. Beim kompletten Öffnen meldet „Lock Status“ kurz **OPENED**, beim reinen Aufschließen nicht.

> **Am Tisch (ohne Tür und Zylinder)** findet das Schloss beim Öffnen keinen Anschlag: Der Motor dreht dann lange (ca. 25 s) und meldet danach nur „auf“. Die Ereignisse zeigen trotzdem „🚪 …“, sobald 10 s nach „auf“ kein OPENED kommt. Zum Testen am Tisch „Türgriff außen“ auf **Türklinke** stellen.

**Bei Fehlversuch wiederholen** (Schloss Einstellungen, ab 3.11.0): Endet ein Fahrversuch bei „Zu“ oder „Auf“ mit dem Zustand „unbekannt“ (typisch bei schwachen Batterien: der Motor fährt los, kommt aber nicht ans Ziel), sendet der ESP den Befehl nach der eingestellten **Pause** (2–20 s, Standard 5 s) noch einmal – je nach Auswahl 1 Mal oder 2 Mal. Standard ist **Aus**. Wiederholt wird nur nach einem echten Fahrversuch, nie bei „Öffnen“, nicht wenn das Schloss gar nicht erreichbar war und nicht, wenn zwischendurch ein anderer Zustand gemeldet wird (z. B. von Hand bedient). Im Ereignisprotokoll steht „↻ Auf wiederholt (1/1)“. Jeder Versuch kostet Batterie – bei Dauerproblemen die Batterien wechseln und die Wiederholung wieder auf „Aus“ stellen.

**Ereignisse** zeigt die letzten 10 Ereignisse, neueste zuerst, z. B. `18:42 🔓 Max R-Daumen (1,6 s) · 18:05 🔒 Zeitplan 1 (2,4 s) · 17:30 🖐 🔓 von Hand · 06.11. 22:10 🔔 unbekannter Finger`. **HA/Web** = Home Assistant oder die Web-GUI · **🖐 von Hand** = Schlüssel, Drehknauf oder Taste am Schloss · **✗** = Befehl nicht ausgeführt (Grund in Klammern) · ⛔ abgewiesen · ❓ unbekannter Finger · ⚠️ Sabotage. Ältere Einträge fallen weg, wenn die 255 Zeichen von Home Assistant voll sind; alle stehen im Log. „Von Hand“ erkennt der ESP, sobald das Schloss den neuen Zustand meldet – auch direkt nach einem Befehl (z. B. zugeschlossen und gleich wieder von Hand aufgedreht). Nur 10 s nach „Öffnen“ (Falle springt zurück) und nach einem nicht ausgeführten Befehl zählt eine Drehung nicht. Im Energiemodus „Sparsam“ meldet das Schloss nur, solange die Verbindung besteht (nach einem Befehl standardmäßig 30 s); sonst sieht der ESP die Handbedienung erst beim nächsten Verbinden und nur den Endzustand. Die Liste bleibt über einen Neustart erhalten.

**Doppelte Befehle:** Kommt derselbe Befehl innerhalb von 3 s noch einmal, während der erste noch läuft (Doppelklick, zwei Automationen gleichzeitig), wird der zweite ignoriert und nur im Log vermerkt. Sonst würde z. B. „Öffnen“ die Falle zweimal ziehen. Ein anderer Befehl (z. B. erst „Zu“, dann „Auf“) geht immer durch.

## 5. Eqiva-App zusätzlich nutzen

Das Schloss erlaubt nur **eine** Bluetooth-Verbindung gleichzeitig. Vor der App **BLE Settings _Disconnect_** drücken, danach **BLE Settings _Save_**.

## 6. Energiemodus (Batterie im Schloss)

- **Schnell**: Dauerverbindung, Tür öffnet am schnellsten, höchster Batterieverbrauch.
- **Ausgewogen**: Dauerverbindung mit längerem Verbindungsabstand (Standard 100 ms). Spart Batterie, Befehle brauchen etwas länger.
- **Sparsam**: Verbindet nur bei Bedarf und trennt nach Leerlauf (Standard 30 s). Der erste Befehl dauert ca. 3–5 s. Mit Fingerprint baut der ESP die Verbindung schon beim Auflegen auf („Bei Berührung vorab verbinden“, Fingerprint Einstellungen, Standard an, höchstens einmal pro Minute) – der Befehl geht dann schneller raus. Der Status wird periodisch abgefragt (Standard alle 30 min). Wird das Schloss von Hand bedient, sieht Home Assistant das erst bei der nächsten Abfrage.

> Umschalten wirkt sofort, ohne neu zu flashen. In der Web-App steht unter der Auswahl eine kurze Erklärung zum gewählten Modus.

## 7. Bluetooth-Empfang („Schloss Signal“)

| Wert | Bewertung | Erwartung |
|---|---|---|
| -70 dBm und besser | 🟢 gut | zuverlässig, schnelle Verbindung |
| -70 bis -85 dBm | 🟡 mittel | funktioniert, gelegentlich längere Verbindungszeiten |
| schlechter als -85 dBm | 🔴 schlecht | Fehlversuche und lange Wartezeiten wahrscheinlich |

> Je näher an 0, desto besser (-60 ist besser als -80). Der Wert wird während einer Verbindung alle 15 s gemessen; im Sparmodus bleibt nach dem Trennen der letzte Wert stehen.

## 7a. Reaktionszeit

Gemessen wird die Zeit vom **Auslöser** bis das Schloss meldet, dass der Motor läuft: bei App/HA der Klick, beim Zeitplan die Auslösezeit, beim Fingerprint „Umschalten“ schon die **Berührung** (Finger aufgelegt) – unabhängig davon, ob der Finger erkannt wird. Bei erkanntem Finger bleibt die Berührung bis 35 s der Startpunkt, auch wenn der Verbindungsaufbau lange dauert. Bleibt ein Finger unbekannt oder führt er zu keinem Schließbefehl, gibt es dafür keine Messung.

Die Zeit teilt sich in drei Anteile, die auch mitgezählt werden, wenn der Verbindungsaufbau schon vor dem eigentlichen Schließbefehl läuft (z. B. während der Statusabfrage bei Fingerprint „Umschalten“):

- **Verbindung** (violett): echter BLE-Verbindungsaufbau, bis die gesicherte Session steht. Bei bestehender Verbindung praktisch 0.
- **Fingerprint** (grau): Finger lesen und Statusabfrage, nur ab 0,1 s angezeigt. Gibt es nur, wenn die Messung mit einer Berührung begann; bei App/HA und Zeitplan zählt die kurze Vorlaufzeit bis zum Verbindungsaufbau zur Verbindung. Die Anteile ergeben zusammen genau die Gesamtzeit.
- **Motor** (grün): Befehl gesendet, bis der Motor dreht.

- **Startseite → Ereignisse und Reaktionszeit:** oben drei Kacheln **Ø gesamt · Ø Verbindung · Max gesamt** der letzten 10 Bedienungen (Ø gesamt und Max in Ampelfarbe). „Ø Verbindung“ mittelt nur Bedienungen mit echtem Verbindungsaufbau („aus 2 von 4“), ohne Verbindungsaufbau steht „–“ / „immer verbunden“. Unter „Max gesamt“ steht, wann und wodurch die längste Messung war (z. B. „Do 19:52 · Zeitplan 1“, älter als eine Woche mit Datum; Messungen von vor 3.6.1 nur mit Quelle).
- Liegt „Ø Verbindung“ über 6 s (mind. 2 Messungen), zeigt die Kachel **Bluetooth** „Verbindung langsam – Batterie oder Empfang prüfen“.
- Darunter alle Ereignisse mit Uhrzeit und Piktogramm (zu = ausgefülltes Schloss, auf = offenes Schloss, öffnen = Tür; auch Klingel, Abweisungen, Fehler). Jede Bedienung mit Messung hat Kapseln mit Lücke für Verbindung, Fingerprint und Motor, darunter die Anteile in Sekunden („· war verbunden“, wenn keine Verbindung aufgebaut werden musste), rechts die Gesamtzeit. Handbedienung steht als ✋ „von Hand“ dazwischen – die Liste ist zugleich das Diagramm.
- Solange der Motor läuft, laufen die Lichtimpulse auf den Leiterbahnen des Schlosses schneller.
- Der Sensor „Reaktionszeit“ (Sekunden, Gesamtwert) ist in Home Assistant mit Verlauf verfügbar. Die Liste „Reaktionszeiten“ enthält die letzten 10 Bedienungen mit Aktion, Gesamt-, Verbindungs- und Motoranteil sowie Quelle und Zeitpunkt (Fingerprint = Rest). Die Ereignisse enthalten weiterhin die Gesamt-Reaktionszeit im Text, z. B. „18:05 🔒 Zeitplan 1 (2,4 s)“. Beide Listen werden im Flash gespeichert und sind nach einem Neustart oder Flashen wieder da (der allerletzte Eintrag kann bei Stromausfall innerhalb einer Minute fehlen).
- Keine Messung gibt es, wenn das Schloss den Befehl ohne Motorlauf beantwortet (z. B. schon im Zielzustand), innerhalb von 15 s nach dem Senden kein Motorlauf kommt oder zwischendurch eine Handbedienung erkannt wird – so landen keine falschen Werte (z. B. 65 s) in der Statistik.

Der Motorlauf bis zum Endzustand (ca. 3–4 s) ist Mechanik und nicht enthalten.

## 7b. Fingerprint-Sensor anschließen (R503)

Die Standardbelegung gilt für den ESP32-C3 und ist im fertigen Image fest eingestellt. Bei eigenen Builds lassen sich die Pins in der Gerätedatei unter `substitutions` ändern (`fp_tx_pin`, `fp_rx_pin`, `fp_sensing_pin`, `fp_power_pin`).

**Stecker des Sensors (Pin 1 bis 6):**

| Pin | Farbe | Anschluss |
|---|---|---|
| 1 | rot (VCC) | Kollektor (C) des PNP-Transistors (siehe unten) |
| 2 | schwarz (GND) | Masse (GND) des ESP |
| 3 | gelb (TXD) | **GPIO21** (RX des ESP) |
| 4 | grün bzw. braun (RXD) | **GPIO20** (TX des ESP) |
| 5 | blau (WAKEUP) | **GPIO7** (meldet die Berührung) |
| 6 | weiß (3.3VT, Touch-Versorgung) | dauerhaft 3,3 V |

Die Datenleitungen sind gekreuzt: TX des ESP geht an RXD des Sensors, RX des ESP an TXD des Sensors. Die Kabelfarben können je nach Hersteller abweichen, maßgeblich ist die Beschriftung der Pins.

**Stromschaltung (empfohlen):** Der Sensor nimmt im Leerlauf etwa 20 mA auf. Damit er nur bei Bedarf Strom zieht, schaltet der ESP seine Versorgung (VCC) über einen **PNP-Transistor** (z. B. BC327 oder BC559C) und einen **10-kΩ-Widerstand**:

- **Emitter (E)** an 3,3 V
- **Basis (B)** über den 10-kΩ-Widerstand an **GPIO6**
- **Kollektor (C)** an VCC (rot) des Sensors

Der ESP legt GPIO6 auf LOW, um den Sensor einzuschalten (im Paket `inverted: true`). Die Beinfolge des Transistors von der runden Rückseite gesehen, Anschlüsse nach unten, ist E · B · C (BC327, BC559C); im Zweifel im Datenblatt prüfen. Der Sensor schläft einige Sekunden nach der letzten Benutzung ein und wacht bei Berührung über WAKEUP wieder auf.

**Ohne Transistor:** VCC (rot) direkt an 3,3 V. Dann in einer eigenen Kopie des Pakets `sensor_power_pin` und `idle_period_to_sleep` entfernen; der Sensor läuft dann dauerhaft mit rund 20 mA.

Die Belegung folgt der [ESPHome-Dokumentation zum Fingerprint-Sensor](https://esphome.io/components/fingerprint_grow/) (Abschnitt „Sleep Mode“, dort auch ein Verdrahtungsbild). Hinweis zur sicheren Montage: Abschnitt 11, „Montage“.

## 8. Fingerprint (nur mit R503)

> Ab 3.9.0 ist die **größere Speicheraufteilung** Pflicht (Paket `eqiva-smart-lock-large-flash.yaml`, im fertigen Image schon drin). Ein älteres Gerät mit Standard-Aufteilung einmal per USB umstellen, danach neu pairen – vorher die Sicherung exportieren: Schritt für Schritt in Abschnitt 12a.

**In der Web-App:** Fingerprint → **„+ Anlernen“** führt Schritt für Schritt (Person, Finger, Aktion, dann Auflegen mit Fortschrittsanzeige).

**Anlernen in der Expertenansicht / Home Assistant** (Gruppe „Fingerprint Anlernen“):

1. **Person** eintragen, **Hand** und **Finger** wählen.
2. **Aktion dieses Fingers** wählen (siehe Tabelle).
3. **Finger anlernen** drücken. Ring **blau atmend**: Finger **einmal zur Prüfung** auflegen. Ist er schon gespeichert (auch unter anderem Namen), wird abgebrochen und „Letzte Aktion“ zeigt, als wer („schon angelernt als Max R-Daumen (#3)“). Wird er nicht erkannt, kommt „Nicht erkannt – noch einmal auflegen“: ein zweites Mal auflegen (ein schief aufgelegter Finger wird sonst für neu gehalten). Ist er neu (oder genau dieser Finger soll neu angelernt werden), geht es weiter. Liegt noch kein Finger im Sensor, entfällt die Prüfung.
4. Den Finger so oft auflegen, wie „Anlern-Scans“ angibt. Ring **lila atmend** = Finger auflegen · **2× grün** = Bild ok, abheben und erneut auflegen · **2× gelb** = schief aufgelegt, nochmal · **grün atmend** = fertig. „Letzte Aktion“ zeigt „Bild 2 von 5 ok“. Danach vergleicht der Sensor das fertige Muster mit allen anderen Plätzen: Ist der Finger dort schon gespeichert, wird er **nicht** übernommen („Doppelt: dieser Finger ist schon …“).

Die Übersicht **„Angelernte Finger“** zeigt alle Finger, z. B. `#0 St R-Daumen ⇄ · #1 St L-Daumen ⇄ · #8 ohne Zuordnung` (# = Speicherplatz im Sensor). Passt nicht alles hinein, endet sie mit „+N weitere (siehe Log)“. Kurze Namen (z. B. „St“) zeigen mehr Finger.

- **Finger wird schlecht erkannt:** dieselbe Person/Hand/Finger wählen und erneut **Finger anlernen** – der alte Abdruck wird überschrieben.
- **Person umbenennen** (z. B. „Maximilian“ → „Max“): bei **Person** den alten, bei **Neuer Name** den neuen Namen eintragen, **Person umbenennen** drücken. Finger, Plätze und Aktionen bleiben, nichts neu anlernen. Gibt es den neuen Namen schon, fragt der ESP nach: innerhalb von 10 s erneut drücken führt beide Personen zusammen. Haben beide denselben Finger (z. B. beide R-Daumen), wird abgelehnt – erst einen davon löschen.
- **Aktion ändern:** Finger auswählen, neue Aktion wählen, **Aktion übernehmen**.
- **Entfernen:** Finger auswählen, **Finger löschen**. Einzelnen Platz per Nummer (auch ohne Zuordnung): **Speicherplatz (Nr.)** eintragen, **Speicherplatz löschen**. **Alle Finger löschen**: innerhalb von 10 s zweimal drücken.
- **Schon früher angelernte Finger** (Anzahl: „Fingerabdrücke gespeichert“): **Fingerprint aktiv** ausschalten, Finger auflegen – „Letzte Aktion“ zeigt „Platz X (ohne Zuordnung)“. Dann Person/Hand/Finger/Aktion wählen und **Letzten Finger zuordnen** drücken. Danach **Fingerprint aktiv** wieder einschalten.

| Aktion | Was passiert |
|---|---|
| ⇄ **Umschalten** | Schloss zu → öffnen (wie Button „Öffnen“, beachtet „Türgriff außen“); Schloss offen → zuschließen. Ohne Verbindung wird zuerst der aktuelle Status geholt. |
| 🔓 **Aufschließen** | nur aufschließen |
| 🔒 **Zuschließen** | nur zuschließen |
| 🚪 **Öffnen** | wie Button „Öffnen“ |
| 🔔 **Nur Klingel** | keine Schlossaktion, löst die Klingel aus (siehe unten) |
| ⛔ **Gesperrt** | Finger vorübergehend deaktiviert, ohne ihn zu löschen |
| **Standard** | nutzt „Standard-Aktion“ (Fingerprint Einstellungen) |

**Ring-Farben:**

| Ring | Bedeutung |
|---|---|
| 🔵 blau | Finger wird gelesen |
| 🟢 2× kurz grün | Finger erkannt (kommt sofort, auch wenn erst noch verbunden wird) |
| 🟢 grün atmend | Aktion läuft. Finger darf weg. |
| 🟢 grün, 2 s an | bestätigt: **verriegelt** (bei Zustandsfarben „Verriegelt rot“: rot) |
| 🔴 rot, 2 s an | bestätigt: **aufgeschlossen / geöffnet** (bei „Verriegelt rot“: grün) |
| 🔴 rot atmend | Finger nicht erkannt |
| 🔴 rot blinkend | Fehler: Schloss nicht erreicht oder Status unbekannt · beim Anlernen: Finger schon angelernt · schnell (6×): Sabotage-Alarm |
| 🔵 blau atmend | Anlernen: Finger einmal zur Prüfung auflegen |
| 🩵 türkis atmend | verbinde mit dem Schloss (Sparmodus, „Umschalten“ holt zuerst den Zustand) – Finger darf weg |
| 🟣 lila blinkend | abgewiesen (Fingerprint aus, Sperre nach Fehlversuchen, Übereinstimmung zu gering, Finger gesperrt, Sabotage-Alarm) |
| 🟡 gelb blinkend | Finger schlecht aufgelegt – nochmal versuchen |
| 🌈 Regenbogen (Standard) | Klingel – Muster wählbar unter „Klingel-Anzeige“: Regenbogen, Weiß atmen, Blau blinken, Rot/Blau, Gelb/Grün oder Aus |
| 🟣 lila atmend | Anlernen: Finger auflegen (nach 2× grün: abheben und erneut auflegen) |
| 🟢 / 🔴 / 🔵 atmend (2×) | Schloss wurde **ohne Finger** bedient (HA, Web-GUI, Zeitplan, Schlüssel): grün = zugeschlossen, rot = aufgeschlossen, blau = geöffnet. Abschaltbar: „Ring-Anzeige bei Bedienung ohne Finger“. |

**Status-LED am ESP** (WS2812): 🟢 grün = verriegelt · 🔴 rot = aufgeschlossen (bei Zustandsfarben „Verriegelt rot“ umgekehrt) · 🔵 blau = geöffnet · 🟠 orange pulsierend = Motor läuft · 🟣 lila blinkend = unbekannt.

**Klingel:** Mit **„Klingel bei unbekanntem Finger“** (Fingerprint Einstellungen) klingelt ein nicht erkannter Finger, ebenso Finger mit der Aktion „Nur Klingel“. In Home Assistant erscheint das als Entität **„Klingel“** (für Automationen, z. B. Push-Nachricht). Damit es nicht klingelt, wenn der eigene Finger einmal schlecht gelesen wird, wartet der ESP die **„Klingel-Verzögerung“** (Standard 5 s): Wird in dieser Zeit ein bekannter Finger erkannt, klingelt es nicht. Danach folgt die einstellbare **„Klingel-Pause“** (Standard 30 s). Auch ein schlecht aufgelegter Finger (gelb) löst die Klingel nach der Verzögerung aus.

**Zuordnung sichern / umziehen:** Die Abdrücke liegen im R503, die Zuordnung (Person, Hand, Finger, Aktion) auf dem ESP **und zusätzlich im Notizspeicher des R503** (wird nach jeder Änderung automatisch gesichert). Kommt der Sensor an einen neuen ESP ohne Zuordnung, übernimmt dieser sie beim Start von selbst. Von Hand: **Zuordnung aus Sensor laden**. Die vollständige Liste mit Speicherplätzen steht nach jedem Start und jeder Änderung im Log.

„Angelernte Finger“ zeigt auch Plätze, die im Sensor belegt sind, aber keine Zuordnung haben (*ohne Zuordnung: #3*) – zuordnen mit „Letzten Finger zuordnen“ oder löschen mit „Speicherplatz löschen“.

**Grenzen:** max. **16 Personen**, Plätze 0–199. Wie viele Finger zugeordnet werden können, bestimmt die Sicherung im Sensor (512 Byte): ca. **55 Finger** bei kurzen Namen, mit langen etwas weniger. Passt eine neue Zuordnung nicht mehr hinein, wird das Anlernen **abgelehnt**. Wird eine Grenze knapp (unter 10 %), steht ⚠️ in „Letzte Aktion“ und „⚠️ fast voll“ am Ende der Übersicht. Gedacht für Haushalte, nicht als Zutrittskontrolle für Firmen.

> Den Finger nach dem Erkennen einfach abnehmen. Solange eine Aktion läuft und noch „Scan-Pause nach Aktion“ (Standard 3 s) danach, werden weitere Scans ignoriert – so schaltet „Umschalten“ nie zweimal. Was zuletzt passiert ist, steht in **„Fingerprint: Letzte Aktion“**.

## 9. Zeitplan

Bis zu **6 Zeitpläne**, z. B. „täglich 22:00 zuschließen“, „Mo–Fr 07:45 zuschließen“, „Sa+So 09:00 aufschließen“.

**In der Web-App** (Reiter Zeitplan): jede Zeile zeigt Aktion (🔒 grün = zuschließen, 🔓 rot = aufschließen), Uhrzeit und Wochentage, rechts der Schalter Ein/Aus und der rote **Mülleimer** zum Löschen (die Zeile fragt „Wirklich löschen?“, ohne Antwort springt sie nach 5 s zurück). Zeile antippen = bearbeiten (Uhrzeit, Aktion, Wochentage oder Schnellwahl Mo–Fr / Sa+So / Täglich, zufällige Abweichung, Löschen). **+ Zeitplan** legt einen neuen an.

**Zufällige Abweichung:** damit nicht jeden Tag auf die Minute genau geschlossen wird. Im Bearbeitungsfenster **Genau · Früher · Später · Beides** wählen und die Minuten (1–60) mit − / + oder per Eingabe einstellen. Darunter steht der Zeitraum im Klartext, z. B. „Zuschließen zufällig zwischen 21:50 und 22:10 Uhr“. Die Zeit wird für jeden Zeitplan einmal am Tag neu ausgewürfelt; in der Liste steht die Abweichung unter der Uhrzeit (z. B. „±10 min“). Für „auf“ empfiehlt sich **Später**, dann öffnet das Schloss nie vor der eingestellten Zeit.

**Von Hand** (Expertenansicht, Home Assistant): jeder Zeitplan ist ein Textfeld **„Zeitplan 1“ … „Zeitplan 6“**:

| Text | Bedeutung |
|---|---|
| `an 22:00 Mo-So zu` | täglich 22:00 zuschließen |
| `an 07:45 Mo-Fr zu` | werktags 07:45 zuschließen |
| `aus 09:00 Sa,So auf` | ausgeschaltet (bleibt gespeichert) |
| `an 22:00 Mo-So zu ±10` | täglich zufällig zwischen 21:50 und 22:10 zuschließen (`+-10` geht auch) |
| `an 06:30 Mo-Fr auf +15` | werktags zufällig zwischen 06:30 und 06:45 aufschließen (nie früher) |
| `an 07:45 Mo-Fr zu -5` | werktags zufällig zwischen 07:40 und 07:45 zuschließen (nie später) |
| *(leer)* | nicht belegt |

`an`/`aus` (ohne Angabe: an) · Uhrzeit `HH:MM` · Wochentage · `zu`/`auf` (ohne Angabe: zu) · optional Zufall `+N` / `-N` / `±N` (N = 1–60 Minuten). Ein Zeitraum über Mitternacht wird bei 00:00 bzw. 23:59 gekappt. Reihenfolge und Groß-/Kleinschreibung egal. Ist ein Text nicht lesbar, steht in „Zeitplan“ **„Zeitplan N ungültig!“** und die App zeigt die Zeile gelb.

| Wochentage | Bedeutung |
|---|---|
| `Mo-So` oder `täglich` (oder weglassen) | jeden Tag |
| `Mo-Fr` | Montag bis Freitag |
| `Sa,So` | Wochenende |
| `Mo-Do,So` | Montag bis Donnerstag und Sonntag |
| `Fr-Mo` | Freitag bis Montag (über das Wochenende) |

Fallen zwei Zeitpläne auf dieselbe Minute, gilt der mit der kleineren Nummer. Beim Update von einer Version vor 3.4.0 übernimmt der ESP die bisherigen Zeitpläne 1 und 2 beim ersten Start automatisch.

Die Anzeige **„Zeitplan“** zeigt den nächsten Termin (mit Zufall: die heute ausgewürfelte Zeit, z. B. „Fr 22:07 zuschließen (22:00 ±10)“) und das letzte Ergebnis (✓ bestätigt, ✗ Schloss hat nicht reagiert). Ohne Bestätigung wird bis zu 3× im Minutenabstand wiederholt.

> Die Uhrzeit kommt per SNTP aus dem Internet, ersatzweise von Home Assistant – der Zeitplan läuft also auch ohne HA. Ohne gültige Uhrzeit pausiert er (Meldung in „Zeitplan“).

## 10. Testmodus (ohne Schloss)

Zum Testen von Fingerprint, LEDs und Zeitplan, ohne das Schloss zu belasten: in der Gerätedatei unter `substitutions` `use_simulation: "true"` setzen, unter `files:` das Paket `packages/eqiva-smart-lock-simulation.yaml` einkommentieren und flashen. Das Schloss wird nachgebildet, „Einrichtungsstatus“ zeigt 🧪 TESTMODUS.

- **Simulation: Fahrzeit** – wie lange der „Motor“ läuft (MOVING).
- **Simulation: Schloss erreichbar** – aus = Schloss nicht erreichbar, Befehle verfallen (testet die rote Fehleranzeige).
- **Simulation: von Hand drehen** – als würde jemand den Schlüssel drehen („🖐 von Hand“ in „Ereignisse“).
- Energiemodus „Sparsam“ simuliert auch den Verbindungsaufbau (ca. 2 s).

> Für den Betrieb am Schloss wieder `use_simulation: "false"` setzen und das Simulations-Paket auskommentieren. Angelernte Finger und Einstellungen bleiben erhalten.

## 11. Sicherheit

**Schlüssel zum Schloss:** Der User Key (entsteht beim Pairing) liegt nur im Flash des ESP. Er erscheint nicht in Home Assistant und
lässt sich nicht über die Web-Oberfläche abrufen, auch nicht mit dem Web-Passwort. Wer ihn hätte, könnte mit einem eigenen Gerät
per Bluetooth öffnen, ohne über Ihren ESP zu gehen. Den Card Key (QR-Text der Keycard) behält der ESP nur bis zum bestätigten
Pairing im Arbeitsspeicher. Einen Schlüssel von Hand übernehmen (z. B. aus keyble): bei **BLE Settings User Key eingeben**
(Expertenansicht) die 32 Hex-Zeichen eintragen, dann **BLE Settings _Save_**. Das Feld zeigt den Schlüssel nie an.

**Fertiges Image:** Kein WLAN, Passwort oder Schlüssel im Image. Offen ist es nur bis zur Einrichtung: Den Web-Zugang gleich nach
dem Flashen setzen, das Gerät zeitnah in Home Assistant hinzufügen (oder „Home Assistant verwenden“ aus). Danach: Ersatz-WLAN nur
noch per BOOT-Taste am Gerät, HA-Schnittstelle nur verschlüsselt mit dem Schlüssel von HA, keine ESPHome-OTA, Update per Datei nur
mit Web-Zugang. Ein Sensor-Passwort (unten) lässt sich im Image nicht setzen – dafür braucht es einen eigenen Build.

**Speicheraufteilung:** Unter Einstellungen → Diagnose steht, welche Aufteilung tatsächlich auf dem ESP liegt: „groß (1984 KB)“
oder „Standard (1792 KB)“. Steht dahinter „für große Aufteilung gebaut: einmal per USB flashen“, ist das Paket
`eqiva-smart-lock-large-flash.yaml` eingebunden, die neue Aufteilung aber noch nicht per USB geschrieben.

**ESPHome-Version:** Die Firmware wurde mit der Version gebaut, die unter Einstellungen → Diagnose steht. Mit welcher Version
es zuletzt sicher lief, steht oben im Kernpaket `packages/eqiva-smart-lock-core.yaml` und im Changelog. Mit `ref: v…` in der Gerätedatei lässt sich auch eine ältere Version der Pakete wieder einspielen. Klappt es nach einem ESPHome-Update nicht mehr,
mit dieser Version kompilieren.

**Montage:** Nur der Sensor gehört nach außen. ESP, Transistor und das Kabel zum Sensor bleiben innen und dürfen von außen nicht erreichbar sein – wer an das Kabel kommt, kann dem ESP einen „erkannten Finger“ vorspielen. Den Sensor von innen verschrauben bzw. verkleben, sodass er sich von außen nicht herausziehen lässt.

**Sensor-Passwort** (empfohlen): Ohne Passwort kann jeder, der den Sensor abschraubt, ihn an einem eigenen Gerät auslesen oder Finger hinzufügen. So setzen Sie eines (8 Hex-Ziffern, z. B. `0x1A2B3C4D`):

1. In der Gerätedatei (nicht im Paket) ergänzen und flashen – der ESP schreibt das Passwort einmalig in den Sensor:
   ```yaml
   fingerprint_grow:
     new_password: 0x1A2B3C4D
   ```
2. Danach `new_password` durch `password: 0x1A2B3C4D` (derselbe Wert) ersetzen und erneut flashen.
3. Prüfen: Finger auflegen muss weiter funktionieren. Das Passwort sicher aufbewahren (Passwortmanager) – ohne es lässt sich der Sensor an einem anderen ESP nicht mehr verwenden.

**Namen im Sensor:** Die Zuordnung (Personennamen, Hand, Finger) liegt zusätzlich im Notizspeicher des Sensors und ist damit mit dem Sensor auslesbar. Kürzel statt voller Namen verwenden (z. B. „St“, „Kind1“); mit Sensor-Passwort ist das Auslesen deutlich erschwert.

**Sabotage-Erkennung** (Gruppe „Sabotage-Erkennung“, jede einzeln abschaltbar):

| Erkennung | Löst aus, wenn … |
|---|---|
| Sensor antwortet nicht | der Sensor bei der regelmäßigen Prüfung zweimal nicht antwortet (Kabel getrennt, Sensor entfernt) |
| Belegung verändert | im Sensor ein Abdruck dazugekommen oder verschwunden ist, ohne dass er über die Web-GUI angelernt oder gelöscht wurde |
| Fremder Sensor | der Notizspeicher nicht mehr die gesicherte Zuordnung enthält (Sensor getauscht) – wird auch nach einem Neustart erkannt |
| Unmöglicher Treffer | ein „erkannter Finger“ auf einem Platz gemeldet wird, der im Sensor leer ist. Es wird nichts ausgeführt. |
| Berührungsleitung dauerhaft | der Sensor länger als „Max. Berührungsdauer“ (Standard 60 s) Berührung meldet (Kurzschluss, blockierter Sensor) |
| Alarm bei Fehlversuch-Sperre | „Max. Fehlversuche“ erreicht wurde (Standard **aus**, da das auch bei Besuchern oder Kindern passiert) |

Bei einem Alarm: **„Fingerprint Sabotage“** wird „an“ (in Home Assistant als Manipulationssensor für Automationen, z. B. Push-Nachricht), in der Web-App erscheint oben ein rotes Band **Sabotage-Alarm** (mit „Quittieren“), der Grund steht in „Letzte Aktion“ und „Ereignisse“, und – solange **„Bei Sabotage Fingerprint sperren“** an ist – öffnet kein Finger mehr. Der Alarm bleibt auch nach einem Neustart, bis Sie den Sensor geprüft und **„Sabotage quittieren“** gedrückt haben (unabhängig von „Fingerprint Sperre aufheben“). Was dabei im Sensor vorgefunden wurde, gilt danach als richtig. Wurde der Sensor bewusst getauscht: quittieren, dann „Alle Finger löschen“ und neu anlernen.

> Die Prüfung läuft alle „Sabotage-Prüfintervall“ Minuten (Standard 10) und nur, wenn am Sensor gerade nichts passiert. Der Sensor wird dafür kurz eingeschaltet (Ring geht dabei kurz aus).

## 12. Sicherung der Einstellungen

Einstellungen → **Sicherung**:

- **Exportieren** lädt eine Datei (`…-einstellungen-JJJJ-MM-TT.json`) herunter: Energiemodus, Zustandsfarben, Türgriff, Schlossantrieb, alle Fingerprint- und Sabotage-Einstellungen, die Zeitpläne und die Batterie-Daten (aktueller Satz und Verlauf).
- **Nicht** in der Datei: User Key, Card Key, User-ID und MAC-Adresse. Mit der Datei lässt sich also keine Tür öffnen. Die Finger selbst liegen im Sensor und brauchen keine Sicherung.
- **Einspielen**: Datei wählen, die App zeigt jede Änderung (alter → neuer Wert) und ob die Batterie-Daten übernommen werden sollen (abschaltbar). Erst mit **„Einspielen“** wird etwas geändert, und nur die Werte, die sich unterscheiden. Einträge, die es auf dem Gerät nicht gibt (z. B. Paket nicht aktiv), werden übersprungen.
- Gedacht für: ESP getauscht, neu geflasht, Speicher neu aufgeteilt oder ein zweites Schloss gleich einrichten. Danach das Schloss bei Bedarf neu pairen (Abschnitt 2).

> ⚠️ **Wann alles weg ist:** Wird der Speicher des ESP gelöscht, sind **Kopplung und alle Einstellungen weg** – beim Wechsel der
> Speicheraufteilung, beim USB-Flash mit „Gerät löschen“ (Erase) und bei einem neuen ESP. Dann **vorher die Sicherung exportieren**
> und danach das Schloss **neu pairen**. Ein normales Update per OTA oder USB ohne Löschen behält alles.

## 12a. Auf die große Speicheraufteilung umstellen (USB)

Das Paket `eqiva-smart-lock-large-flash.yaml` gibt der Firmware 192 KB mehr Platz. **Ab v3.9.0 ist es Pflicht** (bis dahin nötig
für Fingerprint + Status-LED). Läuft ein Gerät noch mit der Standard-Aufteilung, weist die Web-App oben darauf hin. Die neue Aufteilung lässt sich **nur per USB** schreiben, und dabei wird der Speicher gelöscht:
**Danach muss das Schloss neu gepairt werden – vorher die Sicherung exportieren!**

1. **Sicherung exportieren** (Einstellungen → Sicherung → Exportieren).
2. In der Gerätedatei unter `files:` die Zeile `- packages/eqiva-smart-lock-large-flash.yaml` einkommentieren (bei Bedarf auch
   Fingerprint und Status-LED).
3. ESP per USB anschließen, im ESPHome Builder **Install** und dann **„Plug into this computer“** (ESP am eigenen Rechner, im
   Browser Chrome/Edge) oder **„Plug into the computer running ESPHome Device Builder“** (ESP am Home-Assistant-Rechner).
4. Web-App öffnen (Benutzername/Passwort wie bisher), unter Einstellungen → **Diagnose** muss **„Speicheraufteilung: groß (1984 KB)“**
   stehen.
5. **Sicherung einspielen.** Dabei geht nichts ans Schloss, es werden nur die Werte auf dem ESP gesetzt. Energiemodus, Türgriff,
   Zeitpläne und Batterie-Daten sind dann schon richtig, wenn das Schloss gleich verbunden wird.
6. **Schloss neu pairen** (Abschnitt 2) – ein Werksreset des Schlosses ist nicht nötig. Das Schloss vergibt dabei den nächsten
   freien Benutzerplatz (es hat 8, User 0–7).
7. **„Schlossantrieb übernehmen“ nicht drücken:** Das Schloss selbst wurde nicht zurückgesetzt und kennt seine Einstellungen noch.
8. Optional: den alten Benutzerplatz des ESP in der Eqiva-App (Benutzerverwaltung) löschen. Die Komponente selbst kann keine
   Benutzer löschen.

Die Finger im R503 bleiben erhalten, die Zuordnung (Person, Finger, Aktion) holt sich der ESP beim Start aus dem Sensor zurück.
Alle weiteren Updates laufen wieder per OTA – das Paket muss dafür in der Gerätedatei eingebunden bleiben.

## Wenn es nicht klappt

- **„⚠️ Schloss nicht erreichbar seit …“** (Einrichtungsstatus, App, „Ereignisse“): zwei Verbindungsversuche hintereinander
  gescheitert. Batterien des Schlosses und Abstand zum ESP prüfen. Sobald eine Verbindung wieder klappt, steht dort
  „✓ Schloss wieder erreichbar“. Ein Verbindungsversuch dauert höchstens `ble_connect_timeout` (Standard 12 s).
  Der Fingerprint („Umschalten“ im Sparmodus) wartet bis zu 30 s auf die Verbindung, auch über gescheiterte Versuche (z. B. GATT-Fehler 133 bei schwachem Empfang) hinweg; der Ring atmet dabei türkis. Kommt bis dahin keine Verbindung zustande, wird nichts ausgeführt – auch nicht später.

- **Zustand „unbekannt“:** Kurze „unbekannt“-Meldungen übernimmt der ESP erst nach 3 s und fragt dann einmal nach. Bleibt es dabei, steht das Schloss wirklich zwischen zwei Positionen (halbe Drehung, Riegel klemmt) oder ist frisch gekoppelt – einmal **Zu** oder **Auf** drücken.

- **„Versionskonflikt …“ beim Kompilieren** oder **„Firmware v… – App v…: Dateien passen nicht zusammen“** in der Web-App: Dateien unterschiedlicher Versionen gemischt. Mit der Gerätedatei, die alles von GitHub lädt, passiert das nicht. In der Variante „alles lokal“ den ganzen Ordner `packages/` aus derselben Version verwenden. Steht `refresh: 1d`, kann es nach einem neuen Release bis zu einem Tag dauern, bis ESPHome es holt – dann einmal `refresh: 0s` setzen. Für Tests: `version_check: "false"`.
- **Sabotage-Alarm ohne Grund** (z. B. „Sensor antwortet nicht“ bei Wackelkontakt): Kabel prüfen, quittieren. Tritt er wiederholt auf, die betreffende Erkennung in „Sabotage-Erkennung“ abschalten und im Log (`[fp]`) nachsehen.
- **Anlernen klappt nicht** (z. B. bei Kinderfingern): „Anlern-Scans“ auf 4 stellen, Finger mittig und flach mit der Kuppe auflegen und zwischen den Bildern nur leicht versetzen. Trockene Haut kurz anhauchen.
- **„nicht im Pairing-Modus“** im Log: Öffnen-Taste länger halten, bis die LED orange blinkt.
- **„Card key fehlt oder ungültig“**: Nicht der komplette QR-Text eingefügt. Das Feld ist nach jedem Neustart leer.
- **„nicht (mehr) angelernt“**: Neu pairen (Schritt 2).
- **Einrichtungsstatus ⚠️ „User ID … eingestellt, gekoppelt wurde User …“**: Bei **BLE Settings User ID** die Nummer aus **Pairing-Info** eintragen und **BLE Settings _Save_** drücken.
- **Schloss Signal unter -85 dBm**: ESP näher ans Schloss, Antenne ausrichten oder bessere Antenne.

> Keycard bzw. QR-Text sicher aufbewahren (z. B. Passwortmanager). Ohne ihn ist nach einem Reset kein Pairing möglich.
