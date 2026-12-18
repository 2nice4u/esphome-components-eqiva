# Eqiva Smart Lock – Guide & Help

**English** · [Deutsch](ANLEITUNG.md)

Applies to version 3.11.0 (component, packages and web app share the same version number).

Two ways: a **ready-made image** for the ESP32-C3 (no ESPHome needed, everything is set up in the web app) or **your own build**
in the ESPHome Builder (device file, pins and packages freely selectable).

**Setting up and updating:** In the ESPHome Builder of Home Assistant a short device file is enough
([`examples/eqiva-smart-lock-1.yaml`](../examples/eqiva-smart-lock-1.yaml)). It contains the name, any pins that differ,
the packages you want and the credentials from `secrets.yaml` (API, OTA, WiFi). You set the web app user name and password
after the first start in the web app (section 0). ESPHome fetches packages, web app and component from GitHub by itself.
Updating = press **Install** (with `refresh: 1d` it fetches anew at most once a day,
use `refresh: 0s` for immediately). To switch to a fixed version use `ref: v3.9.0` instead of `ref: main`; to test a pre-release e.g. `ref: v3.9.0-test1`.
Changes: [CHANGELOG.md](../CHANGELOG.md)

### Ready-made image (without ESPHome)

For an **ESP32-C3 with 4 MB flash**. The image contains nothing personal (no WiFi, no password, no key) –
everything is set up in the web app after flashing. Pins are fixed to the default assignment (fingerprint: section 7b, status LED GPIO8).

1. **Get the file:** in the [latest release](https://github.com/2nice4u/esphome-components-eqiva/releases/latest) under “Assets”
   take **`eqiva-smart-lock-c3-v….factory.bin`**.
2. **Flash via USB:** connect the ESP to the PC with a USB cable, open **[web.esphome.io](https://web.esphome.io)** in Chrome or Edge →
   “Connect” → choose the port → “Install” → choose the `.factory.bin`. (If the ESP does not enter flash mode: hold the BOOT button,
   press RESET briefly, release BOOT.) You can enter the WiFi right there – then continue with step 4.
3. **Fallback WiFi:** About 30 s after start the ESP opens the open WiFi **`eqiva-smart-lock-xxxxxx`**. Connect with your phone
   and open **`http://192.168.4.1/`**.
4. **Set up in the web app:**
   - **Access:** set a user name and password (mandatory, do it first – until then anyone within radio range can open the page).
   - **Hardware:** switch on “Fingerprint (R503) connected” and “Status LED (WS2812) present” only if they are connected (off by default).
   - **Home Assistant:** “Use Home Assistant” on (default) or off if the lock should run without HA (e.g. web app/WireGuard only).
   - **WiFi:** tap a network from the list (empty? “Scan networks” – the connection to your phone may hang for a few seconds),
     password, “Save and connect”. The ESP restarts and connects.
     Put the phone back on your own WiFi, then open **`http://eqiva-smart-lock-xxxxxx.local/`** (or the IP from the router).
     Wrong password? After about 30 s the fallback WiFi is back.
5. **Home Assistant:** Under Settings → Devices & services the device is usually discovered automatically (“ESPHome” → Add).
   HA hands over its own key, after that the connection is encrypted. This works in the **first 30 minutes after
   start** – otherwise restart the ESP once (power off/on or web app → Settings → Restart ESP). Status: Settings →
   **Home Assistant** (“ready to add (… min left)”, “connected (encrypted)”, “off”).
6. **Pair the lock:** section 2.

**Updates:** download the **`.ota.bin`** from the latest release and upload it in the web app under Settings → Firmware update
(the app links it directly as soon as there is a new version). Settings, pairing and fingers are kept. The image has no ESPHome OTA –
updates only work through the web app, protected by the web access.

**Fallback WiFi later:** After the first successful WiFi connection it **never starts on its own again**, not even during a
WiFi outage (lock, fingerprint and schedule keep running without WiFi). Need a new WiFi (e.g. router replaced)? **Press the BOOT button
for 3–8 s** and release: the ESP **deletes the stored WiFi** (even if it is connected right now), restarts and opens the
fallback WiFi with the setup (web app at `http://192.168.4.1/`, access as usual). Pairing, fingers, schedules and settings
are kept. The fallback WiFi stays open for 30 minutes; after that power off and on again (or press BOOT 3–8 s again).

> Why this way? An open fallback WiFi in front of the door would be reachable by anyone during a longer WiFi outage. The web app is protected
> by the access setup, but the fallback WiFi still stays off after setup, and the HA interface accepts
> no connection without a key.

### Offline builder (everything local)

For an ESPHome Builder without access to GitHub there is the device file
[`examples/eqiva-smart-lock-1-lokal.yaml`](../examples/eqiva-smart-lock-1-lokal.yaml). It loads nothing from the internet
but includes packages, web app and component from folders next to the file.

1. On a computer with internet open the release you want
   ([Releases](https://github.com/2nice4u/esphome-components-eqiva/releases)), download **Source code (zip)** under “Assets” and unpack it.
2. Copy to the ESPHome folder of Home Assistant (usually `/config/esphome/`, e.g. via Samba share or File editor):
   - the folders **`packages/`** and **`components/`** completely
   - `examples/eqiva-smart-lock-1-lokal.yaml` – place it directly in the ESPHome folder, not in `examples/`, and e.g. rename it to
     `eqiva-smart-lock-1.yaml`

   ```
   /config/esphome/eqiva-smart-lock-1.yaml
   /config/esphome/packages/eqiva-smart-lock-core.yaml …
   /config/esphome/components/eqiva_ble/ …
   /config/esphome/components/eqiva_key_ble/ …
   /config/esphome/secrets.yaml
   ```
3. In the device file set the name, any pins that differ and the packages you want (`packages:`), create the secrets in `secrets.yaml`
   (template: [`secrets.example.yaml`](../examples/secrets.example.yaml)).
4. **Install.**

**Updating:** replace the folders `packages/` and `components/` **both completely** with the new version (delete the old folders first,
never mix files of different versions), keep the device file and press **Install**. New settings for the
device file are listed in the [CHANGELOG](../CHANGELOG.md) under “Handlungsbedarf” (action required).

> ESPHome itself needs internet once for its build tools (compiler, ESP-IDF) the very first time you compile. After that
> they are cached, and every further build also works without internet. The notice about new versions in the web app
> also needs internet in the browser, not on the ESP.

## The web app

The web app opens at `http://<IP of the ESP>/` (after user name and password, see section 0).
It runs directly on the ESP, also without internet, on phone and PC.

| Section | Content |
|---|---|
| **Lock** | Control panel with neon lock (state, Lock · Unlock · Open), battery, reception, motor runs, connections, power mode, Bluetooth, “Events and response time” |
| **Fingerprint** | People with their fingers; tap a finger = change action, re-enroll, delete; pencil = rename person; “+ Enroll” = wizard |
| **Schedule** | up to 6 schedules as a list: tap = edit, On/Off switch, 🗑 = delete, + Schedule |
| **Settings** | Setup (pairing, lock drive, restart), power mode, state colours, door handle, battery, animations, fingerprint, tamper detection, backup, diagnostics |

- **Header** (on all pages): on the left the lock symbol in the colour of the state (green locked, red unlocked, blue opened, grey motor running) and the state as a word, next to it the **version** (e.g. “v3.5.9 ↗”, opens the release overview on GitHub; glows blue and pulses when a newer version exists); on the right the **Automatic · Light · Dark** switch (three round buttons, the chosen one with a blue ring) and below it the **ESP time**. If a yellow “⚠ --:--” appears there, the ESP does not know the time – the schedule pauses then.
- **Control panel (home page):** a glassy neon lock on circuit traces with vias, along which light pulses run – green locked, red unlocked/opened, orange motor running, yellow unknown. When unlocked the **shackle moves up** (open on the right), when locked it sits at the bottom. In day mode with coloured outlines, in night mode with bright neon outlines; the lock has no background of its own. Below it the state in large type and three buttons **Lock · Unlock · Open** with a coloured double ring (the button of the current state is filled strongly). While the page loads the lock is grey until the state has arrived from the ESP.
- **Language** (Settings → Display on this device): **Deutsch** or **English**. Without a choice it follows the browser language. Applies only to the respective browser; Home Assistant, the log and the names of the settings in HA stay German.
- **Animations** (Settings → Display on this device): **Automatic** (normal; if the device asks for “reduced motion” the light pulses run slowly instead of not at all) · **On** · **Slow** (about ⅓ speed) · **Off** (no pulses, no glow, the shackle jumps). The choice applies only to the respective browser.
- **Motor runs and connections** (tiles on the home page): counted since the last battery change – every motor run (also via the buttons on the lock) and every connection setup. The values survive restarts and are also available as sensors “Motorläufe” and “Verbindungsaufbauten” in Home Assistant.
- **Battery** (Settings): since when the batteries have been in, motor runs, connections and days. **“Change batteries”** (with confirmation) sets the counters to 0 and puts the previous set into the history; the **last 10 changes** are shown below with period, days, motor runs and connections – so batteries and rechargeables can be compared. Each set can carry a **note with brand/type** (e.g. “Duracell Plus”, up to 20 characters): enter it for the new batteries when changing, or for the current set via “Edit”. The history is kept on the ESP only (sensors “Batterie-Verlauf 1/2”, hidden in Home Assistant by default).
  - **“Edit”** (next to “Change batteries”): enter the current set afterwards – **Inserted on** (next to it “= X days ago”), **Motor runs so far** and optionally **Connections so far** (empty = stays). Handy if the batteries were already in before the update; the ESP counts on from there.
  - **Trash can** next to a past change: deletes it after confirmation (jumps back after 5 s without an answer). Past changes cannot be added or edited afterwards.
- **State colours** (Settings → Lock): “Locked green” (default) or “Locked red”. Applies to lock, buttons, header, event symbols, status LED and the confirmation on the fingerprint ring. Green/red for good/bad (response time, Bluetooth, ✓/✗, finger recognised/rejected) stays.
- **Update notice:** On every page load the web app immediately asks GitHub for the latest published release (the browser does this, not the ESP – the ESP needs no internet). Without internet the version chip simply stays at the last known state.
- **“Bluetooth” tile** (home page): **Connected** (green) · **Connecting** (blue, symbol pulses) · **Idle** (grey; in economy mode with “connects when needed” – that is the normal state there) · **Lock not found** (yellow: a command did not get through to the lock before the timeout) · **Connection error** (red: connection setup failed). An error stays until a connection works or a new command arrives; if the next attempt is already running it says “retrying …” below (in Home Assistant: “Verbindungsfehler – neuer Versuch …”). In Home Assistant the sensor is called “Bluetooth”.
- **“Status: … min ago”** (home page, above the lock): how old the last status message from the lock is (“just now”, “6 min ago” …), next to it **Refresh** (queries the state immediately). Yellow if there is no connection and the status is older than 5 minutes – the state may then be out of date (e.g. unlocked by hand). Basis: sensor “Letzte Statusmeldung”, button “Status abfragen”.
- **While loading:** The web app immediately shows the last seen state (remembered in the browser), dimmed with “Earlier status ·
  updating …” – the buttons only work once the real values have arrived from the ESP after 1–2 s. Without a remembered state (first visit,
  different browser) “Connecting to the ESP …” appears briefly.
- **Like an app on the phone:** open the page in Chrome, menu ⋮ → “Add to home screen”.
- **Setup** (Settings): pair lock (pairing wizard), remove pairing, lock drive settings, restart ESP.
- **Expert view** (Settings, at the very bottom): the former ESPHome table with all entities –
  for BLE settings by hand and the log level.
  It is only loaded from the internet when opened (without internet a notice appears). Back with “← Back to app”.
- The names used in this guide (“BLE Pair Card Key”, “Anlern-Scans” …) are the names of the
  entities in the expert view and in Home Assistant. They are German, as the firmware delivers them.

## 0. Access, WiFi and update

### Web access (mandatory)

When first opened the web app only shows **“Set up access”**: set a user name (suggestion `admin`) and a password (8–64 characters,
without umlauts, quotation marks and backslash). The page then reloads and the browser asks for the login.
Nothing else works before that – not even pairing (setup status/event “✗ Pairing gesperrt – zuerst Web-Zugang einrichten”, i.e. pairing blocked – set up web access first).

- **Change:** Settings → **Access and WiFi** → “Change user/password”.
- **Forgot the password?** In Home Assistant press **“Web-Zugangsschutz zurücksetzen”** (reset web access protection) or **hold the BOOT button on the ESP for 10 s**
  (press 3–8 s and release = set up WiFi anew, see “Ready-made image”).
  After that the web app shows “Set up access” again. Pairing and settings are kept. Without HA and without access to the button: flash again via USB.
- **Access fixed in the YAML:** If the device file contains `web_server: auth:` with its own password (as it was until 3.7.0), the YAML still applies.
  The web app then shows “from the device file (YAML)”; changing and resetting only work there.
- The web app runs over HTTP: the login itself is protected (digest), but a new password travels unencrypted through your
  home network when it is set. So only set it up in your own network.

### Changing WiFi

Settings → **Access and WiFi** → “Change WiFi”: tap a network from the list or enter the WiFi name (e.g. for a
hidden network), enter the password, “Connect”. The list shows the networks the ESP found at the last start – without a restart
it does not scan again. With `wifi: fast_connect: true` the ESP does not scan at start, so the list stays empty. The web app loses the
connection meanwhile; in the new WiFi the ESP usually gets a different IP address (see router or Home Assistant). If the connection does not work
within 30 s the ESP goes back to the previous WiFi by itself (event “📶 WLAN-Wechsel fehlgeschlagen: … nicht erreichbar – altes WLAN”, i.e. WiFi change failed, old WiFi restored).
In the fallback WiFi without a stored WiFi (first setup) “Save and connect” stores the WiFi and restarts.

> For own builds with the WiFi in the YAML the new WiFi only applies until the next **Install with changed configuration** – then
> the ESP takes the WiFi from the YAML again. So change it permanently in `secrets.yaml`. If the ESP finds no WiFi it opens
> its fallback WiFi (hotspot from the device file); the web app is then reachable at `http://192.168.4.1/`.

### Hardware and Home Assistant

- **Hardware** (Settings): “Fingerprint (R503) connected” and “Status LED (WS2812) present”. Off = the sensor is not
  queried or nothing is sent to the LED pin; the Fingerprint section is hidden then. Off by default in the ready-made image, on in own
  builds with the packages. If the sensor was not connected at start, the ESP restarts when you switch it on (the sensor is only set up
  at start). Without a sensor “fingerprint_grow … failed” appears once in the log at start – that is normal then.
- **Home Assistant** (Settings): state of the connection. In the ready-made image there is also the switch **“Use Home Assistant”**:
  - **off:** If HA was already added, the app asks (“Delete the pairing with Home Assistant?”). The ESP deletes the key from HA
    and restarts. After that the HA interface accepts no connection any more (sensible without HA, e.g. only the web app via WireGuard);
    in HA the device appears as “unavailable” and can be deleted there.
  - **on again:** restart, then 30 min to add it in HA again (delete the old device in HA first).

### Firmware update in the web app

Settings → **Firmware update** shows the installed and the latest version. With own builds you update as usual in the
ESPHome Builder (“Install”). With the ready-made image (file **`.ota.bin`** from the release):
“Choose file” → “Upload and install”. The ESP restarts afterwards; settings, pairing and fingers are kept.
If the latest release contains an `.ota.bin` the web app links it directly – but only on the ready-made image; with an own build never upload the release `.ota.bin` (it would replace your build with the image). From 3.9.2 the app recognises the release file by its name `eqiva-smart-lock-c3-….ota.bin` and refuses to upload it on own builds. The app checks that it is ESP32 firmware
and rejects the `.factory.bin` (only for the first flash via USB). Uploading is protected by the web access.

## 1. Factory reset (optional)

> Needed if the lock is to be set up anew. All users and settings are lost.

1. Pull off the battery cover and take out **one** battery.
2. Hold the **Lock** button and put the battery back in while holding it. Hold until the LED **blinks fast orange** (about 4 s), then release.
3. Hold **Lock** again for about 4 s until the LED lights **green**.
4. The lock moves to “open” once and restarts.

## 2. Pairing (pair the lock with the ESP)

**In the web app:** Settings → Setup → **“Pair lock”**. First the choice:

- **“Keep lock (no reset)”** – the usual way. The ESP is enrolled as an additional user, everything else in the lock stays
  (settings, Eqiva app, other users). The lock assigns the next free slot itself (8 slots, users 0–7); the previous
  slot of the ESP stays occupied until it is deleted in the Eqiva app (user management). The component cannot delete users.
- **“Reset lock (factory reset)”** – for a used lock, when all slots are occupied or it misbehaves. The
  wizard shows the steps (as in section 1). All users in the lock are deleted, the Eqiva app also has to be paired again.
  After pairing, use “Lock drive settings” and lock and unlock once with the buttons (section 3).

Then scan the QR code of the key card with the phone camera or Google Lens, copy the text and paste it; the wizard guides you through the
steps. Pairing only works once the web access has been set up (section 0).

**In the expert view:**

1. Scan the QR code of the **key card** with any QR app.
2. Paste the **complete text** (starts with `M001A…`) into **BLE Pair Card Key** (expert view) and confirm with Enter. The MAC address is taken from it automatically.
3. On the lock hold the **Open** button for about 5 s until the LED **blinks fast orange**.
4. Immediately press **BLE Pair _Start_**.
5. Done when the **setup status** (“Einrichtungsstatus”) shows ✅ (“✅ Gekoppelt – Zustand wird abgefragt …”, i.e. paired – querying state). The lock briefly drops the connection after pairing; then the ESP queries the state by itself.

> A newly paired (or reset) lock reports **“unknown”** until it has moved once. Then press **Lock** or **Unlock** once.

**Cancel pairing:** in the wizard “Cancel pairing” (expert view: button “Pairing abbrechen”). A cancelled
or unconfirmed pairing changes nothing: MAC address, key and user ID stay, also after a restart.

**Replacing the lock / removing the pairing:** Settings → Setup → **“Remove pairing”** (confirm twice).
The ESP forgets MAC address and key and no longer connects. Then pair the new lock as above.
The ESP remains enrolled as a user in the old lock – remove it there via the Eqiva app (user management) or a factory reset.

## 3. After a factory reset: set up the lock

In the web app: Settings → **“Lock drive settings”**, then “Apply to lock”. In the expert view:

Under **Schloss Einstellungen** (lock settings) choose closing direction, key position and turns, then press **Lock Settings _Apply_**.

If the lock confirms the setting, the events show **“⚙️ Schlossantrieb übernommen”** (lock drive applied).

The three values are always sent together:
- **Closing direction:** direction in which the knob is turned to lock (seen from the inside).
- **Key position:** position in which the key can be pulled out.
- **Turns:** full turns from fully open to fully locked.

> **Calibrate afterwards:** With the lock mounted, lock and unlock once using the **buttons on the lock** – only then does the lock know its end points. Wrong values or applying several times in a row confuse the lock: “Unlock” does not react or reacts late, the motor runs for a very long time. Then check the values, apply them **once** and calibrate. If the motor runs longer than 10 s (opening 15 s), the events show “⚠️ Motor lief … s – Schlossantrieb prüfen/kalibrieren” (motor ran … s – check/calibrate the lock drive).

## 4. Operation: Lock, Unlock, Open

| Button | What happens |
|---|---|
| **Lock** | The bolt is locked |
| **Unlock** | The bolt is unlocked, the door stays closed (press the handle to open) |
| **Open** | unlock and **open the door completely** (the lock briefly pulls back the latch) – the door can also be pulled open by the knob |

**Already in the target state:** Lock and Unlock do not move if the lock is already in that position (saves motor runs and battery). For this the ESP checks
the state first: with an existing connection immediately, otherwise it queries it first (takes about 0.1–0.3 s). The event log then says
e.g. “🔓 Zeitplan 4 – war schon auf” (schedule 4 – was already unlocked). If no state arrives the command is sent anyway, as before. **Open** is always executed.

What “Open” does depends on the **“Outside handle”** selection (lock settings, “Türgriff außen”):

| Outside handle | “Open” does |
|---|---|
| **Knob** (default) | Door is **opened completely** and can be pulled open from outside |
| **Lever handle** | like “Unlock” – you press the lever yourself. If the lock is already unlocked nothing happens. |

> Applies to all ways: web GUI, Home Assistant (`lock.open`) and fingerprint with action “Open” or “Toggle”. With “Knob” the home page shows this as a yellow note below the buttons, the settings explain it below the selection. When opening completely, “Lock Status” briefly reports **OPENED**, when just unlocking it does not.

> **On the table (without door and cylinder)** the lock finds no stop when opening: the motor then runs for a long time (about 25 s) and afterwards only reports “unlocked”. The events still show “🚪 …” once no OPENED arrives 10 s after “unlocked”. For testing on the table set “Outside handle” to **Lever handle**.

**Retry on failed move** (lock settings, since 3.11.0): If a “Lock” or “Unlock” move ends in the state “unknown” (typical with weak batteries: the motor starts but does not reach its target), the ESP sends the command again after the set **pause** (2–20 s, default 5 s) – once or twice, depending on the selection. Default is **Off**. It only retries after a real move, never for “Open”, not if the lock was unreachable, and not if another state is reported in between (e.g. operated by hand). The event log shows “↻ Auf wiederholt (1/1)”. Every attempt costs battery – if this keeps happening, change the batteries and set the retry back to “Off”.

**Events** shows the last 10 events, newest first, e.g. `18:42 🔓 Max R-Daumen (1,6 s) · 18:05 🔒 Zeitplan 1 (2,4 s) · 17:30 🖐 🔓 von Hand · 06.11. 22:10 🔔 unbekannter Finger`. **HA/Web** = Home Assistant or the web GUI · **🖐 von Hand** (by hand) = key, turn knob or button on the lock · **✗** = command not executed (reason in brackets) · ⛔ rejected · ❓ unknown finger · ⚠️ tamper. Older entries drop off when the 255 characters of Home Assistant are full; all of them are in the log. The ESP recognises “by hand” as soon as the lock reports the new state – also directly after a command (e.g. locked and immediately unlocked by hand again). Only 10 s after “Open” (latch springs back) and after a command that was not executed does a turn not count. In power mode “Economy” the lock only reports while the connection exists (30 s after a command by default); otherwise the ESP sees manual operation only at the next connect and only the final state. The list survives a restart.

**Duplicate commands:** If the same command arrives again within 3 s while the first one is still running (double click, two automations at once), the second is ignored and only noted in the log. Otherwise e.g. “Open” would pull the latch twice. A different command (e.g. first “Lock”, then “Unlock”) always goes through.

## 5. Using the Eqiva app as well

The lock only allows **one** Bluetooth connection at a time. Before using the app press **BLE Settings _Disconnect_**, afterwards **BLE Settings _Save_**.

## 6. Power mode (battery in the lock)

- **Fast**: permanent connection, the door opens fastest, highest battery consumption.
- **Balanced**: permanent connection with a longer connection interval (default 100 ms). Saves battery, commands take a little longer.
- **Economy**: connects only when needed and disconnects after idling (default 30 s). The first command takes about 3–5 s. With fingerprint the ESP sets up the connection as soon as the finger is placed (“Connect in advance on touch”, fingerprint settings, default on, at most once per minute) – the command then goes out faster. The status is queried periodically (default every 30 min). If the lock is operated by hand, Home Assistant only sees it at the next query.

> Switching takes effect immediately, without flashing. In the web app a short explanation of the chosen mode appears below the selection.

## 7. Bluetooth reception (“Schloss Signal”)

| Value | Rating | Expectation |
|---|---|---|
| -70 dBm and better | 🟢 good | reliable, fast connection |
| -70 to -85 dBm | 🟡 medium | works, occasionally longer connection times |
| worse than -85 dBm | 🔴 poor | failed attempts and long waits likely |

> The closer to 0 the better (-60 is better than -80). The value is measured every 15 s during a connection; in economy mode the last value stays after disconnecting.

## 7a. Response time

What is measured is the time from the **trigger** until the lock reports that the motor is running: for app/HA the click, for the schedule the trigger time, for fingerprint “Toggle” already the **touch** (finger placed) – regardless of whether the finger is recognised. For a recognised finger the touch stays the starting point for up to 35 s, even if connecting takes long. If a finger stays unknown or leads to no lock command, there is no measurement for it.

The time is split into three parts, which are also counted when the connection setup already starts before the actual lock command (e.g. during the status query with fingerprint “Toggle”):

- **Connection** (purple): real BLE connection setup until the secured session is established. With an existing connection practically 0.
- **Fingerprint** (grey): reading the finger and the status query, only shown from 0.1 s. Only exists if the measurement began with a touch; with app/HA and schedule the short lead time until the connection setup counts as connection. The parts add up exactly to the total time.
- **Motor** (green): command sent until the motor turns.

- **Home page → Events and response time:** at the top three tiles **Ø total · Ø connection · Max total** of the last 10 operations (Ø total and Max in traffic-light colour). “Ø connection” averages only operations with a real connection setup (“from 2 of 4”); without a connection setup it shows “–” / “always connected”. Below “Max total” it says when and through what the longest measurement occurred (e.g. “Th 19:52 · Schedule 1”, older than a week with date; measurements from before 3.6.1 only with source).
- If “Ø connection” is above 6 s (at least 2 measurements) the **Bluetooth** tile shows “Slow connection – check battery or reception”.
- Below that all events with time and pictogram (locked = filled lock, unlocked = open lock, open = door; also doorbell, rejections, errors). Every operation with a measurement has capsules with a gap for connection, fingerprint and motor, below them the parts in seconds (“· was connected” if no connection had to be set up), on the right the total time. Manual operation appears in between as ✋ “by hand” – the list is the diagram at the same time.
- While the motor runs, the light pulses on the circuit traces of the lock run faster.
- The sensor “Reaktionszeit” (seconds, total value) is available in Home Assistant with history. The list “Reaktionszeiten” contains the last 10 operations with action, total, connection and motor part as well as source and time (fingerprint = remainder). The events still contain the total response time in the text, e.g. “18:05 🔒 Zeitplan 1 (2,4 s)”. Both lists are stored in flash and are back after a restart or flashing (the very last entry can be missing after a power failure within a minute).
- There is no measurement if the lock answers the command without a motor run (e.g. already in the target state), no motor run arrives within 15 s after sending, or a manual operation is detected in between – so no false values (e.g. 65 s) end up in the statistics.

The motor run to the end state (about 3–4 s) is mechanics and not included.

## 7b. Connecting the fingerprint sensor (R503)

The default wiring is for the ESP32-C3 and is fixed in the ready-made image. With own builds the pins can be changed in the device file under `substitutions` (`fp_tx_pin`, `fp_rx_pin`, `fp_sensing_pin`, `fp_power_pin`).

**Sensor connector (pins 1 to 6):**

| Pin | Colour | Connection |
|---|---|---|
| 1 | red (VCC) | collector (C) of the PNP transistor (see below) |
| 2 | black (GND) | ground (GND) of the ESP |
| 3 | yellow (TXD) | **GPIO21** (RX of the ESP) |
| 4 | green or brown (RXD) | **GPIO20** (TX of the ESP) |
| 5 | blue (WAKEUP) | **GPIO7** (reports the touch) |
| 6 | white (3.3VT, touch supply) | permanently 3.3 V |

The data lines are crossed: TX of the ESP goes to RXD of the sensor, RX of the ESP to TXD of the sensor. Wire colours can differ between manufacturers, the labelling of the pins is what counts.

**Power switching (recommended):** At idle the sensor draws about 20 mA. So that it only draws current when needed, the ESP switches its supply (VCC) through a **PNP transistor** (e.g. BC327 or BC559C) and a **10 kΩ resistor**:

- **Emitter (E)** to 3.3 V
- **Base (B)** through the 10 kΩ resistor to **GPIO6**
- **Collector (C)** to VCC (red) of the sensor

The ESP pulls GPIO6 LOW to switch the sensor on (`inverted: true` in the package). The pin order of the transistor seen from the round back with the leads pointing down is E · B · C (BC327, BC559C); check the data sheet if in doubt. The sensor goes to sleep a few seconds after the last use and wakes up on touch via WAKEUP.

**Without a transistor:** connect VCC (red) directly to 3.3 V. Then remove `sensor_power_pin` and `idle_period_to_sleep` in your own copy of the package; the sensor then runs permanently at about 20 mA.

The wiring follows the [ESPHome documentation for the fingerprint sensor](https://esphome.io/components/fingerprint_grow/) (section “Sleep Mode”, which also has a wiring picture). For safe mounting see section 11, “Mounting”.

## 8. Fingerprint (R503 only)

> From 3.9.0 the **larger flash layout** is mandatory (package `eqiva-smart-lock-large-flash.yaml`, already included in the ready-made image). Switch an older device with the default layout once via USB, then pair again – export the backup first: step by step in section 12a.

**In the web app:** Fingerprint → **“+ Enroll”** guides you step by step (person, finger, action, then placing the finger with a progress display).

**Enrolling in the expert view / Home Assistant** (group “Fingerprint Anlernen”):

1. Enter the **person**, choose **hand** and **finger**.
2. Choose the **action of this finger** (see table).
3. Press **Finger anlernen** (enroll finger). Ring **breathing blue**: place the finger **once for the check**. If it is already stored (even under another name) the process is cancelled and “Letzte Aktion” (last action) shows as whom (“schon angelernt als Max R-Daumen (#3)”, already enrolled as …). If it is not recognised “Nicht erkannt – noch einmal auflegen” (not recognised – place again) appears: place it a second time (a finger placed at an angle would otherwise be taken for new). If it is new (or exactly this finger is to be enrolled anew) the process goes on. If there is no finger in the sensor yet the check is skipped.
4. Place the finger as often as “Anlern-Scans” (enroll scans) says. Ring **breathing purple** = place finger · **2× green** = image ok, lift and place again · **2× yellow** = placed at an angle, again · **breathing green** = done. “Letzte Aktion” shows “Bild 2 von 5 ok” (image 2 of 5 ok). After that the sensor compares the finished template with all other slots: if the finger is already stored there it is **not** accepted (“Doppelt: dieser Finger ist schon …”, duplicate: this finger is already …).

The overview **“Angelernte Finger”** (enrolled fingers) shows all fingers, e.g. `#0 St R-Daumen ⇄ · #1 St L-Daumen ⇄ · #8 ohne Zuordnung` (# = storage slot in the sensor). If not everything fits it ends with “+N weitere (siehe Log)” (+N more, see log). Short names (e.g. “St”) show more fingers.

- **Finger is recognised poorly:** choose the same person/hand/finger and **Finger anlernen** again – the old print is overwritten.
- **Rename person** (e.g. “Maximilian” → “Max”): enter the old name under **Person**, the new one under **Neuer Name**, press **Person umbenennen**. Fingers, slots and actions stay, nothing has to be enrolled again. If the new name already exists the ESP asks: pressing again within 10 s merges both people. If both have the same finger (e.g. both R-thumb) it is rejected – delete one of them first.
- **Change action:** select the finger, choose the new action, **Aktion übernehmen** (apply action).
- **Remove:** select the finger, **Finger löschen**. A single slot by number (also without assignment): enter **Speicherplatz (Nr.)**, **Speicherplatz löschen**. **Alle Finger löschen** (delete all fingers): press twice within 10 s.
- **Fingers enrolled earlier** (number: “Fingerabdrücke gespeichert”): switch **Fingerprint aktiv** off, place the finger – “Letzte Aktion” shows “Platz X (ohne Zuordnung)” (slot X, no assignment). Then choose person/hand/finger/action and press **Letzten Finger zuordnen** (assign last finger). Afterwards switch **Fingerprint aktiv** on again.

| Action | What happens |
|---|---|
| ⇄ **Toggle** | Lock locked → open (like the “Open” button, respects “Outside handle”); lock open → lock. Without a connection the current status is fetched first. |
| 🔓 **Unlock** | unlock only |
| 🔒 **Lock** | lock only |
| 🚪 **Open** | like the “Open” button |
| 🔔 **Doorbell only** | no lock action, triggers the doorbell (see below) |
| ⛔ **Blocked** | finger temporarily disabled without deleting it |
| **Default** | uses “Default action” (fingerprint settings) |

**Ring colours:**

| Ring | Meaning |
|---|---|
| 🔵 blue | finger is being read |
| 🟢 2× short green | finger recognised (comes immediately, even if a connection is still being set up) |
| 🟢 breathing green | action running. You can take the finger away. |
| 🟢 green, on for 2 s | confirmed: **locked** (with state colours “Locked red”: red) |
| 🔴 red, on for 2 s | confirmed: **unlocked / opened** (with “Locked red”: green) |
| 🔴 breathing red | finger not recognised |
| 🔴 blinking red | error: lock not reached or state unknown · when enrolling: finger already enrolled · fast (6×): tamper alarm |
| 🔵 breathing blue | enrolling: place the finger once for the check |
| 🩵 breathing turquoise | connecting to the lock (economy mode, “Toggle” fetches the state first) – you can take the finger away |
| 🟣 blinking purple | rejected (fingerprint off, lockout after failed attempts, match too low, finger blocked, tamper alarm) |
| 🟡 blinking yellow | finger placed badly – try again |
| 🌈 rainbow (default) | doorbell – pattern selectable under “Doorbell display”: Rainbow, White breathing, Blue flashing, Red/blue, Yellow/green or Off |
| 🟣 breathing purple | enrolling: place finger (after 2× green: lift and place again) |
| 🟢 / 🔴 / 🔵 breathing (2×) | lock was operated **without a finger** (HA, web GUI, schedule, key): green = locked, red = unlocked, blue = opened. Can be switched off: “Ring on operation without finger”. |

**Status LED on the ESP** (WS2812): 🟢 green = locked · 🔴 red = unlocked (reversed with state colours “Locked red”) · 🔵 blue = opened · 🟠 pulsing orange = motor running · 🟣 blinking purple = unknown.

**Doorbell:** With **“Doorbell on unknown finger”** (fingerprint settings) an unrecognised finger rings the bell, as do fingers with the action “Doorbell only”. In Home Assistant this appears as the entity **“Klingel”** (for automations, e.g. a push message). So that it does not ring when your own finger is read badly once, the ESP waits for the **“Doorbell delay”** (default 5 s): if a known finger is recognised during this time, it does not ring. After that comes the adjustable **“Doorbell pause”** (default 30 s). A badly placed finger (yellow) also triggers the doorbell after the delay.

**Backing up / moving the assignment:** The prints are stored in the R503, the assignment (person, hand, finger, action) on the ESP **and additionally in the notepad memory of the R503** (backed up automatically after every change). If the sensor is moved to a new ESP without an assignment, the new ESP takes it over by itself at start. By hand: **Zuordnung aus Sensor laden** (load assignment from sensor). The complete list with slots is in the log after every start and every change.

“Enrolled fingers” also shows slots that are occupied in the sensor but have no assignment (*ohne Zuordnung: #3*) – assign them with “Letzten Finger zuordnen” or delete them with “Speicherplatz löschen”.

**Limits:** max. **16 people**, slots 0–199. How many fingers can be assigned is determined by the backup in the sensor (512 bytes): about **55 fingers** with short names, slightly fewer with long ones. If a new assignment no longer fits, enrolling is **rejected**. If a limit gets tight (below 10 %), ⚠️ appears in “Letzte Aktion” and “⚠️ fast voll” (almost full) at the end of the overview. Meant for households, not as access control for companies.

> Simply take the finger away after it has been recognised. While an action is running and for “Scan pause after action” (default 3 s) afterwards, further scans are ignored – so “Toggle” never switches twice. What happened last is shown in **“Fingerprint: Letzte Aktion”**.

## 9. Schedule

Up to **6 schedules**, e.g. “daily 22:00 lock”, “Mon–Fri 07:45 lock”, “Sat+Sun 09:00 unlock”.

**In the web app** (Schedule tab): each row shows the action (🔒 green = lock, 🔓 red = unlock), time and weekdays, on the right the On/Off switch and the red **trash can** for deleting (the row asks “Really delete?”, without an answer it jumps back after 5 s). Tap a row = edit (time, action, weekdays or quick choice Mon–Fri / Sat+Sun / Daily, random offset, delete). **+ Schedule** creates a new one.

**Random offset:** so that locking does not happen to the minute every day. In the edit window choose **Exact · Earlier · Later · Both** and set the minutes (1–60) with − / + or by typing. Below it the time window is written out, e.g. “Lock at a random time between 21:50 and 22:10”. The time is rolled anew once a day for each schedule; in the list the offset appears below the time (e.g. “±10 min”). For “unlock” **Later** is recommended, then the lock never opens before the set time.

**By hand** (expert view, Home Assistant): every schedule is a text field **“Zeitplan 1” … “Zeitplan 6”**. The keywords are German because the firmware reads them that way:

| Text | Meaning |
|---|---|
| `an 22:00 Mo-So zu` | lock daily at 22:00 |
| `an 07:45 Mo-Fr zu` | lock on weekdays at 07:45 |
| `aus 09:00 Sa,So auf` | switched off (stays stored) |
| `an 22:00 Mo-So zu ±10` | lock daily at a random time between 21:50 and 22:10 (`+-10` works too) |
| `an 06:30 Mo-Fr auf +15` | unlock on weekdays at a random time between 06:30 and 06:45 (never earlier) |
| `an 07:45 Mo-Fr zu -5` | lock on weekdays at a random time between 07:40 and 07:45 (never later) |
| *(empty)* | not used |

`an`/`aus` (on/off; default: on) · time `HH:MM` · weekdays · `zu`/`auf` (lock/unlock; default: lock) · optional random offset `+N` / `-N` / `±N` (N = 1–60 minutes). A window across midnight is cut off at 00:00 or 23:59. Order and upper/lower case do not matter. If a text cannot be read, “Zeitplan” shows **“Zeitplan N ungültig!”** (schedule N invalid) and the app shows the row in yellow.

| Weekdays | Meaning |
|---|---|
| `Mo-So` or `täglich` (or omitted) | every day |
| `Mo-Fr` | Monday to Friday |
| `Sa,So` | weekend |
| `Mo-Do,So` | Monday to Thursday and Sunday |
| `Fr-Mo` | Friday to Monday (across the weekend) |

(`Mo Di Mi Do Fr Sa So` = Mon Tue Wed Thu Fri Sat Sun.) If two schedules fall on the same minute, the one with the lower number applies. When updating from a version before 3.4.0 the ESP takes over the previous schedules 1 and 2 automatically at the first start.

The **“Zeitplan”** display shows the next appointment (with random offset: the time rolled for today, e.g. “Fr 22:07 zuschließen (22:00 ±10)”) and the last result (✓ confirmed, ✗ lock did not react). Without confirmation it is repeated up to 3× at one-minute intervals.

> The time comes via SNTP from the internet, alternatively from Home Assistant – so the schedule also runs without HA. Without a valid time it pauses (message in “Zeitplan”).

## 10. Test mode (without a lock)

For testing fingerprint, LEDs and schedule without stressing the lock: in the device file set `use_simulation: "true"` under `substitutions`, uncomment the package `packages/eqiva-smart-lock-simulation.yaml` under `files:` and flash. The lock is simulated, “Einrichtungsstatus” shows 🧪 TESTMODUS.

- **Simulation: Fahrzeit** (travel time) – how long the “motor” runs (MOVING).
- **Simulation: Schloss erreichbar** (lock reachable) – off = lock not reachable, commands expire (tests the red error display).
- **Simulation: von Hand drehen** (turn by hand) – as if someone turned the key (“🖐 von Hand” in “Events”).
- Power mode “Economy” also simulates the connection setup (about 2 s).

> For operation on the lock set `use_simulation: "false"` again and comment out the simulation package. Enrolled fingers and settings are kept.

## 11. Security

**Key to the lock:** The user key (created during pairing) is only stored in the flash of the ESP. It does not appear in Home Assistant and
cannot be read via the web interface, not even with the web password. Whoever had it could open the lock with their own device
over Bluetooth without going through your ESP. The card key (QR text of the key card) is only kept by the ESP in RAM until the pairing
is confirmed. To enter a key by hand (e.g. from keyble): enter the 32 hex characters under **BLE Settings User Key eingeben**
(expert view), then **BLE Settings _Save_**. The field never shows the key.

**Ready-made image:** No WiFi, password or key in the image. It is only open until setup: set the web access right after
flashing and add the device to Home Assistant soon (or switch “Use Home Assistant” off). After that: fallback WiFi only
via the BOOT button on the device, HA interface only encrypted with the key from HA, no ESPHome OTA, file updates only
with web access. A sensor password (below) cannot be set in the image – that needs your own build.

**Flash layout:** Under Settings → Diagnostics you see which layout is actually on the ESP: “large (1984 KB)”
or “standard (1792 KB)”. If it says “built for the large layout: flash once via USB” behind it, the package
`eqiva-smart-lock-large-flash.yaml` is included but the new layout has not been written via USB yet.

**ESPHome version:** The firmware was built with the version shown under Settings → Diagnostics. The version it last ran safely with
is stated at the top of the core package `packages/eqiva-smart-lock-core.yaml` and in the changelog. With `ref: v…` in the device file you can also restore an older version of the packages. If it no longer works after an ESPHome update,
compile with that version.

**Mounting:** Only the sensor belongs outside. ESP, transistor and the cable to the sensor stay inside and must not be reachable from outside – whoever gets at the cable can feed the ESP a fake “recognised finger”. Screw or glue the sensor from the inside so it cannot be pulled out from outside.

**Sensor password** (recommended): Without a password anyone who unscrews the sensor can read it out on their own device or add fingers. To set one (8 hex digits, e.g. `0x1A2B3C4D`):

1. Add this in the device file (not in the package) and flash – the ESP writes the password into the sensor once:
   ```yaml
   fingerprint_grow:
     new_password: 0x1A2B3C4D
   ```
2. Then replace `new_password` with `password: 0x1A2B3C4D` (same value) and flash again.
3. Check: placing a finger must still work. Keep the password safe (password manager) – without it the sensor cannot be used on another ESP any more.

**Names in the sensor:** The assignment (person names, hand, finger) is additionally stored in the notepad memory of the sensor and can thus be read out with the sensor. Use short names instead of full names (e.g. “St”, “Kid1”); with a sensor password reading it out is much harder.

**Tamper detection** (group “Sabotage-Erkennung”, each can be switched off individually):

| Detection | Triggers when … |
|---|---|
| Sensor not responding | the sensor does not answer twice during the regular check (cable disconnected, sensor removed) |
| Slots changed | a print was added to or has disappeared from the sensor without being enrolled or deleted via the web GUI |
| Foreign sensor | the notepad memory no longer contains the backed-up assignment (sensor replaced) – also detected after a restart |
| Impossible match | a “recognised finger” is reported for a slot that is empty in the sensor. Nothing is executed. |
| Touch line stuck | the sensor reports touch for longer than “Max. touch duration” (default 60 s) (short circuit, blocked sensor) |
| Alarm on failed-attempt lockout | “Max. failed attempts” was reached (default **off**, as this also happens with visitors or children) |

On an alarm: **“Fingerprint Sabotage”** turns “on” (in Home Assistant as a tamper sensor for automations, e.g. a push message), in the web app a red band **Tamper alarm** appears at the top (with “Acknowledge”), the reason is shown in “Letzte Aktion” and “Events”, and – as long as **“Block fingerprint on tamper”** is on – no finger opens any more. The alarm stays even after a restart until you have checked the sensor and pressed **“Sabotage quittieren”** (acknowledge tamper) (independent of “Fingerprint Sperre aufheben”). What was found in the sensor then counts as correct. If the sensor was replaced on purpose: acknowledge, then “Alle Finger löschen” and enroll again.

> The check runs every “Check interval” minutes (default 10) and only when nothing is happening at the sensor. For this the sensor is briefly switched on (the ring goes off briefly).

## 12. Backing up the settings

Settings → **Backup**:

- **Export** downloads a file (`…-einstellungen-YYYY-MM-DD.json`): power mode, state colours, outside handle, lock drive, all fingerprint and tamper settings, the schedules and the battery data (current set and history).
- **Not** in the file: user key, card key, user ID and MAC address. So the file cannot open a door. The fingers themselves are in the sensor and need no backup.
- **Restore**: choose the file, the app shows every change (old → new value) and whether the battery data should be restored (can be switched off). Only with **“Restore”** is anything changed, and only the values that differ. Entries that do not exist on the device (e.g. package not active) are skipped.
- Meant for: ESP replaced, flashed anew, flash layout changed or setting up a second lock the same way. Afterwards pair the lock again if needed (section 2).

> ⚠️ **When everything is gone:** If the memory of the ESP is erased, **pairing and all settings are gone** – when changing the
> flash layout, when flashing via USB with “Erase device” and with a new ESP. Then **export the backup beforehand**
> and **pair the lock again** afterwards. A normal update via OTA or USB without erasing keeps everything.

## 12a. Switch to the large flash layout (USB)

The package `eqiva-smart-lock-large-flash.yaml` gives the firmware 192 KB more room. **From v3.9.0 it is mandatory** (until then needed
for fingerprint + status LED). If a device still runs with the default layout, the web app points this out at the top. The new layout can **only be written via USB**, and the memory is erased in the process:
**the lock has to be paired again afterwards – export the backup first!**

1. **Export the backup** (Settings → Backup → Export).
2. In the device file under `files:` uncomment the line `- packages/eqiva-smart-lock-large-flash.yaml` (also
   fingerprint and status LED if needed).
3. Connect the ESP via USB, in the ESPHome Builder choose **Install** and then **“Plug into this computer”** (ESP on your own computer, in the
   Chrome/Edge browser) or **“Plug into the computer running ESPHome Device Builder”** (ESP on the Home Assistant computer).
4. Open the web app (user name/password as before); under Settings → **Diagnostics** it must say **“Flash layout: large (1984 KB)”**.
5. **Restore the backup.** Nothing is sent to the lock, only the values on the ESP are set. Power mode, outside handle,
   schedules and battery data are then already correct when the lock is connected right away.
6. **Pair the lock again** (section 2) – a factory reset of the lock is not necessary. The lock assigns the next
   free user slot (it has 8, users 0–7).
7. **Do not press “Apply to lock”:** The lock itself was not reset and still knows its settings.
8. Optional: delete the old user slot of the ESP in the Eqiva app (user management). The component itself cannot delete
   users.

The fingers in the R503 are kept, the ESP fetches the assignment (person, finger, action) back from the sensor at start.
All further updates work via OTA again – the package must stay included in the device file for that.

## If it does not work

- **“⚠️ Schloss nicht erreichbar seit …”** (lock not reachable since …; setup status, app, “Events”): two connection attempts in a row
  failed. Check the batteries of the lock and the distance to the ESP. As soon as a connection works again it says
  “✓ Schloss wieder erreichbar” (lock reachable again). A connection attempt takes at most `ble_connect_timeout` (default 12 s).
  The fingerprint (“Toggle” in economy mode) waits up to 30 s for the connection, also across failed attempts (e.g. GATT error 133 with weak reception); the ring breathes turquoise meanwhile. If no connection is made by then nothing is executed – not even later.

- **State “unknown”:** The ESP only accepts short “unknown” reports after 3 s and then asks once. If it stays that way, the lock really is between two positions (half a turn, bolt jammed) or freshly paired – press **Lock** or **Unlock** once.

- **“Versionskonflikt …” when compiling** (version conflict) or **“Firmware v… – App v…: files do not match”** in the web app: files of different versions mixed. With the device file that loads everything from GitHub this does not happen. In the “everything local” variant use the whole folder `packages/` from the same version. With `refresh: 1d` it can take up to a day after a new release until ESPHome fetches it – then set `refresh: 0s` once. For tests: `version_check: "false"`.
- **Tamper alarm for no reason** (e.g. “Sensor not responding” with a loose contact): check the cable, acknowledge. If it keeps happening, switch off the detection concerned under “Tamper detection” and look in the log (`[fp]`).
- **Enrolling does not work** (e.g. with children’s fingers): set “Enroll scans” to 4, place the finger centred and flat with the pad and only shift it slightly between images. Breathe on dry skin briefly.
- **“nicht im Pairing-Modus”** (not in pairing mode) in the log: hold the Open button longer until the LED blinks orange.
- **“Card key fehlt oder ungültig”** (card key missing or invalid): the complete QR text was not pasted. The field is empty after every restart.
- **“nicht (mehr) angelernt”** (not (any more) enrolled): pair again (step 2).
- **Setup status ⚠️ “User ID … eingestellt, gekoppelt wurde User …”** (user ID set …, paired user was …): under **BLE Settings User ID** enter the number from **Pairing-Info** and press **BLE Settings _Save_**.
- **Schloss Signal below -85 dBm**: move the ESP closer to the lock, align the antenna or use a better antenna.

> Keep the key card or QR text safe (e.g. password manager). Without it pairing is not possible after a reset.
