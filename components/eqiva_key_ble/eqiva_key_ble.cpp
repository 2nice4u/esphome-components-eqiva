#include "eqiva_key_ble.h"
#include "web_access.h"
#include "esphome/core/log.h"
#include <cinttypes>
#include "eQ3_util.h"
#include "eQ3_message.h"
#include <sstream>
#include <cmath>
#include <algorithm>
#include <cstring>
#include <ctime>
#include "esp_ota_ops.h"
#include "esp_random.h"

#ifdef USE_ESP32

namespace esphome {
namespace eqiva_key_ble {


static const char *const TAG = "eqiva_key_ble";

// -----------------------------------------------------------------------------
// Patch: Watchdog statt "Retry nur beim nächsten Befehl"
// -----------------------------------------------------------------------------
void EqivaKeyBle::setup() {
  BLEClientBase::setup();
  this->set_interval("eqiva_events", 1000, [this]() { this->ev_tick_(); });
  this->persist_load_();                 // Ereignisse/Reaktionszeiten vom letzten Start
  this->cnt_load_();                     // Zähler seit dem letzten Batteriewechsel
  web_access::setup();                   // Web-Zugang (YAML oder in der Web-App gesetzt)
  this->publish_events_();
  this->publish_reaction_list_();
  this->publish_counters_();
  if (this->simulate_) {
    // Simulation: kein BLE-Verbindungsaufbau, nur nachgebildetes Schloss
    this->set_auto_connect(false);
    ESP_LOGW(TAG, "SIMULATION aktiv - es wird kein echtes Schloss angesteuert");
    this->set_interval("eqiva_sim", 100, [this]() { this->sim_tick_(); });
    this->set_timeout("eqiva_sim_start", 1500, [this]() {
      this->sim_publish_state_(this->sim_state_);
      if (this->power_mode_ != POWER_ECO) this->sim_connect();
      else this->publish_ble_state_("IDLE");
    });
    return;
  }
  // läuft über den Scheduler, also auch wenn BLEClientBase::loop() im IDLE deaktiviert ist
  this->set_interval("eqiva_watchdog", 500, [this]() { this->watchdog_(); });
}

// Patch: Für Verbindungsaufbau und Service Discovery den kürzesten Verbindungsabstand
// anfordern (7,5 ms). Die Discovery fragt viele Einträge nacheinander ab und war mit den
// ESP-IDF-Standardwerten der langsamste Teil (2–4 s). Nach dem Handshake setzt
// apply_conn_params_() den Abstand passend zum Energiemodus.
void EqivaKeyBle::connect() {
  this->set_conn_params_(6, 6, 0, 1000, "fast");   // 6 x 1,25 ms = 7,5 ms, Timeout 10 s
  BLEClientBase::connect();
}

void EqivaKeyBle::watchdog_() {
  const uint32_t now = millis();

  // 1) Zurückgehaltene Befehle verfallen lassen.
  //    Sonst würde z.B. ein "open" vom Fingerprint Minuten später ausgeführt,
  //    sobald die Verbindung irgendwann wieder steht.
  if (currentMsg != nullptr && (now - current_msg_time_) > command_timeout_) {
    ESP_LOGW(TAG, "Zurückgehaltene Nachricht 0x%02X nach %u ms verworfen (Schloss nicht erreichbar)",
             (uint8_t) currentMsg->id, (unsigned) command_timeout_);
    clear_pending_();
    this->ev_fail_("Schloss nicht erreichbar");
    // Bluetooth-Status: kam der Verbindungsaufbau gar nicht zustande -> nicht gefunden, sonst Fehler
    ble_fail_ = attempt_open_error_ ? "Verbindungsfehler" : "Schloss nicht gefunden";
    this->update_ble_status_();
  }

  // Pairing nach 60 s ohne Bestätigung abbrechen, bisherige Kopplung wiederherstellen
  if ((requestPair || pair_pending_) && (now - pair_started_) > 60000) {
    this->pair_restore_("keine Bestätigung vom Schloss innerhalb von 60 s");
  }

  // Sparmodus: Status periodisch abfragen (baut dafür kurz eine Verbindung auf)
  if (power_mode_ == POWER_ECO && clientState.user_key.length() == 16 &&   // nur wenn gekoppelt
      (!eco_poll_done_ || (now - last_eco_poll_) > eco_poll_interval_)) {
    eco_poll_done_ = true;
    last_eco_poll_ = now;
    ESP_LOGD(TAG, "Sparmodus: periodische Status-Abfrage");
    sendCommand(REQUEST_STATUS);
  }

  if (this->state() != espbt::ClientState::ESTABLISHED || write == nullptr)
    return;

  const bool idle = currentMsg == nullptr && sendQueue.empty() && sending == 0 && !sendingNonce && !requestPair;

  // Sparmodus: nach Leerlauf trennen und nicht automatisch neu verbinden
  if (power_mode_ == POWER_ECO && idle && (now - last_activity_) > idle_timeout_) {
    ESP_LOGI(TAG, "Sparmodus: %u s ohne Aktivität - trenne Verbindung", (unsigned) (idle_timeout_ / 1000));
    this->set_auto_connect(false);
    this->disconnect();
    return;
  }

  // Schnell/Ausgewogen: Verbindung mit Status-Abfrage am Leben halten
  if (power_mode_ != POWER_ECO && idle && !clientState.remote_session_nonce.empty() &&
      (now - last_activity_) > KEEPALIVE_MS) {
    ESP_LOGD(TAG, "Keepalive: Status-Abfrage");
    sendCommand(REQUEST_STATUS);
  }

  // RSSI der bestehenden Verbindung alle 15 s abfragen (Ergebnis kommt im GAP-Handler)
  if (rssi_sensor_ != nullptr && (now - last_rssi_read_) > 15000) {
    last_rssi_read_ = now;
    esp_err_t err = esp_ble_gap_read_rssi(this->remote_bda_);
    if (err != ESP_OK) {
      ESP_LOGV(TAG, "esp_ble_gap_read_rssi fehlgeschlagen: %d", err);
    }
  }

  // 2) Nonce-Austausch hängt -> erneut senden, nach mehreren Versuchen neu verbinden
  if (sendingNonce && (now - nonce_sent_time_) > SEND_TIMEOUT_MS) {
    if (++nonce_retries_ > MAX_NONCE_RETRIES) {
      ESP_LOGW(TAG, "Keine Nonce-Antwort nach %u Versuchen - baue Verbindung neu auf", MAX_NONCE_RETRIES);
      nonce_retries_ = 0;
      this->disconnect();   // auto_connect verbindet neu, zurückgehaltener Befehl bleibt bis Timeout erhalten
      return;
    }
    ESP_LOGI(TAG, "Nonce-Timeout, sende erneut (%u/%u)", nonce_retries_, MAX_NONCE_RETRIES);
    sendNonce();
    return;
  }

  // 3) Fragment-Write ohne Bestätigung -> Sperre lösen und weitermachen
  if (sending != 0 && (now - sending) > SEND_TIMEOUT_MS) {
    ESP_LOGW(TAG, "Write-Timeout, sende nächstes Fragment");
    sending = 0;
  }
  if (sending == 0 && !sendQueue.empty()) {
    sendFragment();
  }

  // 4) Session verloren (z.B. nach Auth-Fehler), aber Befehl wartet -> neu aushandeln
  if (currentMsg != nullptr && !sendingNonce && clientState.remote_session_nonce.empty()) {
    ESP_LOGI(TAG, "Keine Session, handle Nonce neu aus");
    init();
  }
}

void EqivaKeyBle::gap_event_handler(esp_gap_ble_cb_event_t event, esp_ble_gap_cb_param_t *param) {
  BLEClientBase::gap_event_handler(event, param);
  if (event == ESP_GAP_BLE_READ_RSSI_COMPLETE_EVT && rssi_sensor_ != nullptr &&
      this->check_addr(param->read_rssi_cmpl.remote_addr) &&
      param->read_rssi_cmpl.status == ESP_BT_STATUS_SUCCESS) {
    rssi_sensor_->publish_state(param->read_rssi_cmpl.rssi);
  }
  // Hinweis: Ergebnis von Verbindungsparameter-Änderungen loggt ESPHome selbst
  // (esp32_ble: "Conn param update failed" bzw. Erfolg), das Event wird nicht weitergereicht.
}

// -----------------------------------------------------------------------------
// Patch: Energiemodi
// -----------------------------------------------------------------------------
void EqivaKeyBle::set_power_mode(int mode) {
  if (mode < POWER_FAST || mode > POWER_ECO)
    mode = POWER_FAST;
  if (mode == power_mode_)
    return;
  static const char *const names[] = {"schnell", "ausgewogen", "sparsam"};
  ESP_LOGI(TAG, "Energiemodus: %s", names[mode]);
  power_mode_ = (uint8_t) mode;
  if (this->simulate_) {
    touch_();
    if (power_mode_ != POWER_ECO && !sim_connected_) this->sim_connect();
    return;
  }
  eco_poll_done_ = false;
  if (power_mode_ != POWER_ECO) {
    // Dauerverbindung: wieder automatisch verbinden
    this->set_auto_connect(true);
  }
  touch_();
  conn_params_applied_ = false;
  apply_conn_params_();
}

void EqivaKeyBle::set_balanced_interval_ms(uint32_t ms) {
  if (ms < 30) ms = 30;
  if (ms > 2000) ms = 2000;
  if (ms == balanced_interval_ms_)
    return;
  balanced_interval_ms_ = ms;
  if (power_mode_ == POWER_BALANCED) {
    conn_params_applied_ = false;
    apply_conn_params_();
  }
}

void EqivaKeyBle::apply_conn_params_() {
  if (conn_params_applied_ || this->state() != espbt::ClientState::ESTABLISHED)
    return;
  conn_params_applied_ = true;
  uint16_t min_int, max_int;   // Einheiten à 1,25 ms
  if (power_mode_ == POWER_BALANCED) {
    uint32_t u = balanced_interval_ms_ * 4 / 5;
    if (u < 6) u = 6;
    if (u > 3200) u = 3200;
    min_int = (uint16_t) u;
    max_int = (uint16_t) std::min<uint32_t>(u + u / 5, 3200);   // +20 % Spielraum für das Schloss
  } else {
    // schnell (und sparsam während der kurzen Verbindung): 30–50 ms
    min_int = 24;
    max_int = 40;
  }
  // Supervision Timeout (10-ms-Einheiten) muss deutlich größer als 2 x Intervall sein
  uint32_t timeout_ms = std::max<uint32_t>(4000, (uint32_t) (max_int * 1.25f * 8));
  if (timeout_ms > 32000) timeout_ms = 32000;

  esp_ble_conn_update_params_t p = {};
  memcpy(p.bda, this->remote_bda_, sizeof(esp_bd_addr_t));
  p.min_int = min_int;
  p.max_int = max_int;
  p.latency = 0;
  p.timeout = (uint16_t) (timeout_ms / 10);
  esp_err_t err = esp_ble_gap_update_conn_params(&p);
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "esp_ble_gap_update_conn_params fehlgeschlagen: %d", err);
  } else {
    ESP_LOGD(TAG, "Fordere Verbindungsabstand %.1f-%.1f ms an", min_int * 1.25f, max_int * 1.25f);
  }
}

void EqivaKeyBle::request_connect_() {
  if (power_mode_ != POWER_ECO)
    return;
  const auto st = this->state();
  if (st == espbt::ClientState::ESTABLISHED || st == espbt::ClientState::CONNECTED ||
      st == espbt::ClientState::CONNECTING || st == espbt::ClientState::DISCOVERED)
    return;
  this->set_auto_connect(true);   // Fallback: Scanner verbindet, sobald das Schloss gesehen wird
  if (st == espbt::ClientState::IDLE && this->get_address() > 1) {
    // Direkt verbinden statt auf das nächste Scan-Ergebnis zu warten (spart mehrere Sekunden)
    ESP_LOGI(TAG, "Sparmodus: verbinde direkt für Befehl");
    connect_requested_at_ = millis();
    this->connect();
  } else {
    ESP_LOGI(TAG, "Sparmodus: verbinde für Befehl (über Scanner)");
  }
}

void EqivaKeyBle::reset_session_() {
  std::queue<eQ3Message::MessageFragment> empty;
  std::swap(sendQueue, empty);
  sending = 0;
  sendingNonce = false;
  nonce_retries_ = 0;
  sess_st_fresh_ = false;                // ohne Verbindung kann sich der Zustand ändern (z. B. von Hand)
  clientState.remote_session_nonce.clear();
  clientState.local_session_nonce.clear();
}

void EqivaKeyBle::clear_pending_() {
  if (currentMsg != nullptr) {
    delete currentMsg;
    currentMsg = nullptr;
  }
}

// Nur EIN Platz für eine wartende Nachricht: Befehle (lock/unlock/open/pair/settings)
// haben Vorrang vor Status-Abfragen. Vorher überschrieb z.B. der 4-min-Status-Poll
// ein wartendes "open" (und leakte den Speicher).
void EqivaKeyBle::retain_(eQ3Message::Message *msg) {
  if (msg == currentMsg)
    return;
  if (currentMsg != nullptr) {
    const bool old_is_status = (uint8_t) currentMsg->id == MSG_ID_STATUS_REQUEST;
    const bool new_is_status = (uint8_t) msg->id == MSG_ID_STATUS_REQUEST;
    if (!old_is_status && new_is_status) {
      ESP_LOGD(TAG, "Status-Abfrage verworfen, Befehl wartet bereits");
      delete msg;
      return;
    }
    ESP_LOGD(TAG, "Ersetze wartende Nachricht 0x%02X durch 0x%02X", (uint8_t) currentMsg->id, (uint8_t) msg->id);
    delete currentMsg;
  }
  currentMsg = msg;
  current_msg_time_ = millis();
}

// -----------------------------------------------------------------------------

void EqivaKeyBle::dump_config() {
  ESP_LOGCONFIG(TAG, "Eqiva Key-BLE (patched v%s):", EQIVA_PATCH_VERSION);
  if (this->simulate_) {
    ESP_LOGCONFIG(TAG, "  *** SIMULATION - kein echtes Schloss ***");
    ESP_LOGCONFIG(TAG, "  Fahrzeit: %u ms", (unsigned) sim_travel_ms_);
    return;
  }
  ESP_LOGCONFIG(TAG, "  Address: %s", this->address_str());
  // Patch: Schlüssel nicht mehr im Klartext loggen
  ESP_LOGCONFIG(TAG, "  UserKey: %s", clientState.user_key.length() == 16 ? "gesetzt" : "fehlt/ungültig");
  ESP_LOGCONFIG(TAG, "  UserId: %d", clientState.user_id);
  ESP_LOGCONFIG(TAG, "  Command timeout: %u ms", (unsigned) command_timeout_);
}

bool EqivaKeyBle::gattc_event_handler(esp_gattc_cb_event_t event, esp_gatt_if_t esp_gattc_if,
                                    esp_ble_gattc_cb_param_t *param) {

  // Patch: nur bei Änderung veröffentlichen (vorher bei JEDEM GATT-Event)
  this->publish_(this->mac_address_sensor_, this->address_str());

  if (!BLEClientBase::gattc_event_handler(event, esp_gattc_if, param))
    return false;

  this->publish_ble_state_(getClientState());

  switch (event) {
    case ESP_GATTC_OPEN_EVT: {
      if (param->open.status != ESP_GATT_OK && param->open.status != ESP_GATT_ALREADY_OPEN)
        this->conn_fail_();
      break;
    }
    case ESP_GATTC_SEARCH_CMPL_EVT: {
      if (this->state() == espbt::ClientState::ESTABLISHED) {
        this->conn_ok_();
        reset_session_();
        write = this->get_characteristic(esp32_ble_tracker::ESPBTUUID::from_raw("58e06900-15d8-11e6-b737-0002a5d5c51b"), esp32_ble_tracker::ESPBTUUID::from_raw("3141dd40-15db-11e6-a24b-0002a5d5c51b"));
        read = this->get_characteristic(esp32_ble_tracker::ESPBTUUID::from_raw("58e06900-15d8-11e6-b737-0002a5d5c51b"), esp32_ble_tracker::ESPBTUUID::from_raw("359d4820-15db-11e6-82bd-0002a5d5c51b"));
        // Patch: Null-Check, vorher Absturz wenn der Service nicht gefunden wurde
        if (write == nullptr || read == nullptr) {
          ESP_LOGE(TAG, "Eqiva-Characteristics nicht gefunden - trenne und verbinde neu");
          write = nullptr;
          read = nullptr;
          this->disconnect();
          break;
        }
        esp_err_t errRc = ::esp_ble_gattc_register_for_notify(
          this->gattc_if_,
          this->remote_bda_,
          read->handle
        );
        if (errRc != ESP_OK) {
          // Ohne Anmeldung kommen keine Antworten vom Schloss: sofort neu verbinden, statt erst
          // drei Nonce-Timeouts abzuwarten (ein wartender Befehl bleibt bis zum Timeout erhalten)
          ESP_LOGW(TAG, "Anmeldung für Schloss-Meldungen fehlgeschlagen (%d) - verbinde neu", errRc);
          write = nullptr;
          read = nullptr;
          this->disconnect();
          break;
        }

        touch_();
        init();
        if (currentMsg == nullptr && requestPair == false && clientState.user_key.length() > 0 && (uint8_t) clientState.user_id < 255) {
          auto * msg = new eQ3Message::StatusRequestMessage;
          sendMessage(msg, false);
        }

      }
      break;
    }
    case ESP_GATTC_DISCONNECT_EVT:
    case ESP_GATTC_CLOSE_EVT: {
      ESP_LOGD(TAG, "ESP_GATTC_DISCONNECT_EVT / CLOSE_EVT");
      // Patch: Session + Queue verwerfen. Vorher blieben alte, mit der alten Nonce
      // verschlüsselte Fragmente in der Queue und wurden nach dem Reconnect gesendet.
      reset_session_();
      write = nullptr;   // Services werden von BLEClientBase freigegeben -> Zeiger ungültig
      read = nullptr;
      conn_params_applied_ = false;
      // Im Sparmodus ist "getrennt" der Normalzustand -> letzten Empfangswert behalten
      if (power_mode_ != POWER_ECO && rssi_sensor_ != nullptr && !std::isnan(rssi_sensor_->state))
        rssi_sensor_->publish_state(NAN);   // "nicht verbunden"
      break;
    }
    case ESP_GATTC_SEARCH_RES_EVT: {
      ESP_LOGV(TAG, "ESP_GATTC_SEARCH_RES_EVT");
      break;
    }
    case ESP_GATTC_WRITE_CHAR_EVT: {
      if (param != nullptr && param->write.status != ESP_GATT_OK) {
        // Patch: fehlgeschlagener Write -> Nachricht unvollständig, Session neu aushandeln
        ESP_LOGW(TAG, "Write fehlgeschlagen (status %d) - handle Session neu aus", param->write.status);
        reset_session_();
        init();
        break;
      }
      if (sending != 0) {
        ESP_LOGD(TAG, "Write ok nach %u ms", (unsigned) (millis() - sending));
      }
      sending = 0;
      sendFragment();
      break;
    }
    case ESP_GATTC_WRITE_DESCR_EVT: {
      ESP_LOGV(TAG, "ESP_GATTC_WRITE_DESCR_EVT");
      break;
    }
    case ESP_GATTC_NOTIFY_EVT: {
      ESP_LOGD(TAG, "ESP_GATTC_NOTIFY_EVT");
      sending = 0;
      touch_();
      if (param != nullptr) {

        eQ3Message::MessageFragment frag;

        frag.data = std::string((char *) param->notify.value, param->notify.value_len);
        // Längenprüfung: verstümmelte oder gefälschte Antworten verwerfen, statt über das Ende zu lesen
        // (vorher konnte eine zu kurze Antwort den ESP zum Absturz/Neustart bringen)
        if (frag.data.empty() || (frag.isFirst() && frag.data.size() < 2)) {
          ESP_LOGW(TAG, "Antwort zu kurz (%u Bytes) – verworfen", (unsigned) frag.data.size());
          break;
        }
        auto msgtype = frag.getType();
        if (!frag.isLast()) {
          // Mehrteilige Antworten werden (wie upstream) nicht zusammengesetzt
          ESP_LOGW(TAG, "Mehrteilige Antwort empfangen - nicht unterstützt");
        }
        std::string msgdata = frag.getData();
        if (eQ3Message::Message::isTypeSecure(msgtype)) {
          if (msgdata.length() < 7) {
            ESP_LOGW(TAG, "Sichere Nachricht zu kurz (%u)", (unsigned) msgdata.length());
            break;
          }
          // Patch: Bytes explizit als unsigned lesen. Vorher wurde auf Plattformen mit
          // signed char (ESP32/Xtensa) ab Zählerstand 0x80 ein falscher Zähler berechnet.
          uint16_t msg_security_counter =
              (uint16_t) (((uint8_t) msgdata[msgdata.length() - 6]) << 8) |
              (uint8_t) msgdata[msgdata.length() - 5];
          if (msg_security_counter <= clientState.remote_security_counter) {
              ESP_LOGW(TAG, "Remote security counter mismatch (%u <= %u)", msg_security_counter, clientState.remote_security_counter);
              sendFragment();
              return true;
          }
          clientState.remote_security_counter = msg_security_counter;
          std::string msg_auth_value = msgdata.substr(msgdata.length() - 4, 4);
          std::string decrypted = crypt_data(msgdata.substr(1, msgdata.length() - 7), msgtype, clientState.local_session_nonce, clientState.remote_security_counter, clientState.user_key);
          std::string computed_auth_value = compute_auth_value(decrypted, msgtype, clientState.local_session_nonce, clientState.remote_security_counter, clientState.user_key);
          if (msg_auth_value != computed_auth_value) {
              ESP_LOGE(TAG, "Auth value mismatch - falscher User Key/ID? Session wird neu ausgehandelt");
              clientState.remote_session_nonce.clear();
              clientState.remote_security_counter = 0;
              return true;
          }
          if(clientState.card_key.length() > 0 && (uint8_t) clientState.user_id != 255) {
            ESP_LOGI(TAG, "Pairing erfolgreich, user_id: %d (user_key steht im Text-Sensor)", clientState.user_id);
            ESP_LOGV(TAG, "user_key: %s", string_to_hex(clientState.user_key).c_str());
            clientState.card_key.clear();
            const int uid = (uint8_t) clientState.user_id;
            // Erst jetzt neuen Schlüssel und User-ID melden (werden in der YAML gespeichert)
            pair_pending_ = false;
            prev_user_key_.clear();
            this->publish_(this->user_key_sensor_, string_to_hex(clientState.user_key));
            this->publish_(this->user_id_sensor_, std::to_string(uid));
            for (auto *t : paired_triggers_)
              t->trigger(uid);   // Patch: on_paired-Automation (z. B. Pairing-Info speichern)
            this->log_event("🔗 Gekoppelt (User " + std::to_string(uid) + ")");
            // Schlosszustand gleich abfragen, damit Einrichtungsstatus/App sofort stimmen
            this->set_timeout("eqiva_post_pair", 1500, [this]() { this->sendCommand(REQUEST_STATUS); });
            // Das Schloss trennt nach dem Pairing oft kurz die Verbindung: ohne Antwort noch zweimal nachfragen
            pair_status_seen_ = false;
            this->set_timeout("eqiva_post_pair2", 8000, [this]() {
              if (!pair_status_seen_) { ESP_LOGI(TAG, "Nach dem Pairing noch kein Zustand – frage erneut"); this->sendCommand(REQUEST_STATUS); }
            });
            this->set_timeout("eqiva_post_pair3", 16000, [this]() {
              if (!pair_status_seen_) { ESP_LOGI(TAG, "Nach dem Pairing noch kein Zustand – frage erneut"); this->sendCommand(REQUEST_STATUS); }
            });
          }
          msgdata = decrypted;
          ESP_LOGV(TAG, "Decrypted: %s", string_to_hex(msgdata).c_str());

        }
        switch ((uint8_t) msgtype) {
          case 0x00: {
              ESP_LOGD(TAG, "Case 0");
              break;
          }

          case 0x81: // answer with security
              ESP_LOGD(TAG, "Case 0x81");
              break;

          case 0x01: // answer without security
              ESP_LOGD(TAG, "Case 0x01");
              break;

          case 0x05: {
              ESP_LOGD(TAG, "Case 0x05 (status changed)");
              auto * message = new eQ3Message::StatusRequestMessage;
              sendMessage(message, false);
              break;
          }

          case 0x03: {
              // Nonce success
              ESP_LOGD(TAG, "Case 0x03");
              if (msgdata.length() < 10) {   // Typ + User-ID + 8 Byte Nonce
                ESP_LOGW(TAG, "Nonce-Antwort zu kurz (%u Bytes) – verworfen, neuer Versuch folgt", (unsigned) msgdata.length());
                break;
              }
              eQ3Message::Connection_Info_Message message;
              message.data = msgdata;
              clientState.user_id = message.getUserId();
              clientState.remote_session_nonce = message.getRemoteSessionNonce();
              clientState.local_security_counter = 1;
              clientState.remote_security_counter = 0;
              if (clientState.remote_session_nonce.length() == 8) {
                ESP_LOGD(TAG,"Nonce exchanged, remote user_id: %d", clientState.user_id);
              } else {
                ESP_LOGE(TAG,"Ungültige Nonce empfangen (%u Bytes)", (unsigned) clientState.remote_session_nonce.length());
              }

              const uint8_t uid = (uint8_t) message.getUserId();
              sendingNonce = false;
              nonce_retries_ = 0;

              if (uid == 255) {
                // Patch: Schloss kennt diesen Benutzer nicht (bzw. vergibt im Pairing keine ID).
                if (requestPair) {
                  ESP_LOGW(TAG, "Schloss ist nicht im Pairing-Modus - Öffnen-Taste ca. 5 s halten, bis die LED schnell orange blinkt. "
                                "Neuer Versuch bei der nächsten Verbindung.");
                  this->disconnect();
                } else if (pair_pending_) {
                  // Neuer Schlüssel wurde nicht bestätigt (Pairing-Modus vorbei): alte Kopplung zurück
                  this->pair_restore_("Schloss hat das Pairing nicht bestätigt (Pairing-Modus vorbei?)");
                } else {
                  ESP_LOGE(TAG, "ESP ist am Schloss nicht (mehr) angelernt (user_id 255). Bitte neu pairen. "
                                "Automatisches Verbinden pausiert, um die Schloss-Batterie zu schonen.");
                  clear_pending_();
                  this->set_auto_connect(false);   // wird durch Pair/Connect wieder aktiviert
                  this->disconnect();
                }
                break;
              }

              if (!pair_pending_) {   // während des Pairings erst nach Bestätigung melden
                this->publish_(this->user_key_sensor_, string_to_hex(clientState.user_key));
                this->publish_(this->user_id_sensor_, std::to_string(uid));
              }

              // Reaktionszeit, Teil "Verbindung": Session steht (echter Verbindungsaufbau abgeschlossen)
              if (conn_phase_start_ != 0 && conn_phase_ready_ == 0) conn_phase_ready_ = millis();
              if (connect_requested_at_ != 0) {
                ESP_LOGI(TAG, "Sparmodus: Verbindung + Session nach %u ms bereit", (unsigned) (millis() - connect_requested_at_));
                connect_requested_at_ = 0;
              }
              if (requestPair) {
                // Patch: Pairing hat Vorrang. Vorher konnte ein wartender Status-Poll
                // das Pairing blockieren (else-if-Zweig wurde nie erreicht).
                requestPair = false;
                clear_pending_();
                ESP_LOGI(TAG, "Schloss hat user_id %u vergeben, sende Pairing-Anfrage", uid);
                finishPair();
              } else if (currentMsg != nullptr) {
                auto *pending = currentMsg;
                currentMsg = nullptr;           // Patch: Besitz übergeben, kein Doppel-delete
                sendMessage(pending, false);
              }
              apply_conn_params_();             // Patch: Verbindungsabstand je nach Energiemodus
              break;
          }

          case 0x83: {
              ESP_LOGD(TAG, "Case 0x83");
              // status info
              if (msgdata.length() < 3) {    // Typ + Flags + Zustand
                ESP_LOGW(TAG, "Statusantwort zu kurz (%u Bytes) – verworfen", (unsigned) msgdata.length());
                break;
              }
              eQ3Message::Status_Info_Message message;
              message.data = msgdata;
              this->publish_(this->low_battery_sensor_, message.isBatteryLow() ? "true" : "false");
              this->publish_lock_status_(message.getLockStatus());

              ESP_LOGD(TAG, "# Lock state: %d, battery low: %s", message.getLockStatus(), message.isBatteryLow() ? "true" : "false");
              break;
          }

          case 0x85: {
              // Antwort auf "Schlossantrieb einstellen" (0x86) – nur kurz danach als Bestätigung werten
              if (settings_pending_ && (millis() - settings_sent_ms_) < 10000) {
                settings_pending_ = false;
                ESP_LOGI(TAG, "Schlossantrieb übernommen");
                this->log_event("⚙️ Schlossantrieb übernommen");
              } else {
                ESP_LOGD(TAG, "Case 0x85");
              }
              break;
          }

          default: {
              ESP_LOGD(TAG, "Case default 0x%02X", (uint8_t) msgtype);
              break;
          }
        }
        sendFragment();
      }
      break;
    }
    default: {
      ESP_LOGV(TAG, "OTHER EVENT %d", static_cast<int>(event));
      break;
    }
  }
  return true;
}

void EqivaKeyBle::init() {
    if(clientState.user_key.length() == 16) {
      sendNonce();
    } else {
      // Patch: Schlüssel nicht loggen
      ESP_LOGE(TAG, "User Key fehlt/ungültig (%u statt 16 Bytes), ID: %d", (unsigned) clientState.user_key.length(), clientState.user_id);
    }
}

void EqivaKeyBle::sendCommand(CommandType command) {
  // Neuer Befehl = neuer Versuch: angezeigten Bluetooth-Fehler zurücksetzen
  if (!ble_fail_.empty() || attempt_open_error_) { ble_fail_.clear(); attempt_open_error_ = false; this->update_ble_status_(); }
  if (command == LOCK || command == UNLOCK || command == OPEN) {
    const uint32_t now = millis();
    // Entprellen: derselbe Befehl innerhalb von 3 s, solange der erste noch nicht bestätigt ist
    // (Doppelklick, zwei Automationen gleichzeitig) – sonst zieht z. B. "Öffnen" die Falle zweimal
    if (ev_pending_ == (int) command && (now - ev_pending_at_) < DEBOUNCE_MS) {
      ESP_LOGI(TAG, "Doppelter Befehl %s nach %u ms ignoriert (erster läuft noch)",
               command == LOCK ? "Zu" : (command == UNLOCK ? "Auf" : "Öffnen"), (unsigned) (now - ev_pending_at_));
      cmd_source_.clear();
      return;
    }
    // Ereignisprotokoll: Auslöser merken, Bestätigung kommt über den Status
    const bool src_ok = !cmd_source_.empty() && (now - cmd_source_at_) < 3000;
    ev_pending_ = (int) command;
    ev_pending_src_ = src_ok ? cmd_source_ : std::string("HA/Web");
    ev_pending_at_ = now;
    ev_moved_ = false;
    retry_cmd_ = (command == LOCK || command == UNLOCK) ? (int) command : -1;   // Öffnen wird nie wiederholt
    retry_left_ = retry_max_;
    retry_n_ = 0;
    retry_due_ = false;
    // Reaktionszeit: Auslöser ist bei Fingerprint die Berührung (note_touch, gilt 5 s), sonst dieser Klick/Zeitpunkt
    reaction_touch_ = touch_pending_ && (now - touch_ms_) < touch_window_();
    reaction_started_ = reaction_touch_ ? touch_ms_ : now;
    touch_pending_ = false;
    touch_hold_ = false;
    reaction_pending_ = true;
    reaction_cmd_sent_ = false;
    reaction_act_ = command == LOCK ? 'z' : (command == UNLOCK ? 'a' : 'o');
    reaction_src_ = ev_pending_src_.substr(0, 16);
    ev_reaction_ms_ = 0;
    ev_open_unlocked_ = false;
    cmd_source_.clear();
    precheck_cmd_ = -1;                  // ein neuer Befehl ersetzt einen noch wartenden
    // Zu/Auf: Ist das Schloss schon im Zielzustand, nicht fahren. Zustand aus der laufenden Verbindung
    // gilt als aktuell; sonst erst den Zustand abfragen und dann entscheiden (Öffnen immer ausführen).
    if (command == LOCK || command == UNLOCK) {
      const uint8_t want = command == LOCK ? 3 : 2;
      if (sess_st_fresh_ && last_st_ >= 2) {
        if (last_st_ == want || (want == 2 && last_st_ == 4)) { this->precheck_skip_(last_st_); return; }
      } else {
        precheck_cmd_ = (int) command;
        precheck_at_ = now;
        ESP_LOGD(TAG, "Vor %s erst den Zustand abfragen", command == LOCK ? "Zu" : "Auf");
        this->send_raw_(REQUEST_STATUS);
        return;
      }
    }
  }
  this->send_raw_(command);
}

void EqivaKeyBle::precheck_skip_(uint8_t st) {
  static const char *const icon[] = {"", "", "🔓", "🔒", "🚪"};
  ESP_LOGI(TAG, "Befehl übersprungen: Schloss ist schon %s", st == 3 ? "zu" : "auf");
  this->log_event(std::string(icon[st <= 4 ? st : 0]) + " " + ev_pending_src_ + " – war schon " + (st == 3 ? "zu" : "auf"));
  ev_pending_ = -1;
  ev_open_unlocked_ = false;
  reaction_pending_ = false;
}

void EqivaKeyBle::send_raw_(CommandType command) {
  if (this->simulate_) {
    // Befehle haben Vorrang vor Status-Abfragen (wie beim echten Schloss)
    if (!(command == REQUEST_STATUS && sim_pending_ >= 0 && sim_pending_ != REQUEST_STATUS)) {
      sim_pending_ = (int) command;
      sim_pending_since_ = millis();
    }
    touch_();
    if (!sim_connected_) this->sim_connect();
    return;
  }
  if (command == REQUEST_STATUS) {
      auto * msg = new eQ3Message::StatusRequestMessage;
      sendMessage(msg, false);
  } else {
      auto msg = new eQ3Message::CommandMessage((char) command);
      sendMessage(msg, false);
  }
}

void EqivaKeyBle::applySettings() {
    if (this->simulate_) { ESP_LOGI(TAG, "Simulation: Einstellungen übernommen"); this->log_event("⚙️ Schlossantrieb übernommen"); return; }
    settings_sent_ms_ = millis();
    settings_pending_ = true;
    auto * msg = new eQ3Message::Mount_Options_Set_Message;
    sendMessage(msg, false);
}

void EqivaKeyBle::startPair() {
    // Pairing erst mit Web-Zugangsschutz: sonst könnte jeder im Netz den ESP ans Schloss koppeln
    if (!web_access::active()) {
      ESP_LOGW(TAG, "Pairing gesperrt: zuerst in der Web-App Benutzer und Passwort einrichten");
      this->log_event("✗ Pairing gesperrt – zuerst Web-Zugang einrichten");
      return;
    }
    if (clientState.card_key.length() > 0) {
      // Bisherige Kopplung merken: Sie gilt weiter, bis das Schloss das neue Pairing bestätigt
      pair_pending_ = true;
      prev_user_key_ = clientState.user_key.length() == 16 ? clientState.user_key : std::string();
      prev_user_id_ = clientState.user_id;
      clientState.user_id = 255;
      clientState.user_key.clear();
      clientState.remote_session_nonce.clear();
      // Patch: echter Zufall (Hardware-RNG) über 16 volle Bytes.
      // Vorher: rand() mit srand(time(NULL)) -> Seed = Sekunden seit Boot bzw. Uhrzeit,
      // nur [0-9a-z] -> Schlüssel erratbar.
      uint8_t key[16];
      esp_fill_random(key, sizeof(key));
      clientState.user_key = std::string((char *) key, sizeof(key));
      pair_started_ = millis();
      ESP_LOGI(TAG, "Bitte Öffnen-Taste am Schloss 5 s halten (Pairing-Modus)");
      ESP_LOGI(TAG, "Pairing wird versucht...");
      init();
      finishPair();
    } else {
      ESP_LOGW(TAG, "Card key fehlt oder ungültig!");
    }

}

void EqivaKeyBle::finishPair() {
    if (sendingNonce == false && clientState.remote_session_nonce.length() > 0) {
      auto *message = new eQ3Message::PairingRequestMessage();
      message->data.append(1, clientState.user_id);
      std::string cardKey = hexstring_to_string(clientState.card_key);
      std::string encrypted_pair_key = crypt_data(clientState.user_key, 0x04, clientState.remote_session_nonce, clientState.local_security_counter, cardKey);
      if (encrypted_pair_key.length() < 22)
          encrypted_pair_key.append(22 - encrypted_pair_key.length(), 0);
      message->data.append(encrypted_pair_key);

      // counter
      message->data.append(1, (char) (clientState.local_security_counter >> 8));
      message->data.append(1, (char) (clientState.local_security_counter));

      // auth value
      std::string  extra;
      extra.append(1, clientState.user_id);
      extra.append(clientState.user_key);
      if (extra.length() < 23)
          extra.append(23 - extra.length(), 0);
      std::string auth_value = compute_auth_value(extra, 0x04, clientState.remote_session_nonce, clientState.local_security_counter, cardKey);
      message->data.append(auth_value);
      sendMessage(message, false);
    } else {
      requestPair = true;
    }
  }

void EqivaKeyBle::sendNonce() {
    // Patch: Nonce nur senden, wenn verbunden. Nach dem Verbinden ruft
    // SEARCH_CMPL ohnehin init() auf.
    if (this->state() != espbt::ClientState::ESTABLISHED || write == nullptr) {
      sendingNonce = false;
      return;
    }
    // alte, halb gesendete Fragmente verwerfen
    std::queue<eQ3Message::MessageFragment> empty;
    std::swap(sendQueue, empty);
    sending = 0;

    sendingNonce = true;
    nonce_sent_time_ = millis();
    clientState.local_session_nonce.clear();
    for (int i = 0; i < 8; i++)
        clientState.local_session_nonce.append(1, (char) esp_random());

    auto *noncemsg = new eQ3Message::Connection_Request_Message;
    sendMessage(noncemsg, true);
}

bool EqivaKeyBle::sendMessage(eQ3Message::Message *msg, bool nonce) {
    const bool connected = this->state() == espbt::ClientState::ESTABLISHED && write != nullptr;
    const bool session_ok = sendingNonce == false && clientState.remote_session_nonce.length() > 0;

    if (connected && (session_ok || nonce)) {
      ESP_LOGD(TAG, "Sende Nachricht 0x%02X", (uint8_t) msg->id);
      if ((uint8_t) msg->id == 0x87 && reaction_pending_ && !reaction_cmd_sent_) { reaction_cmd_sent_ = true; reaction_sent_ms_ = millis(); }
      std::string data;
      if (msg->isSecure()) {
          std::string padded_data;
          padded_data.append(msg->encode(&clientState));
          int pad_to = generic_ceil(padded_data.length(), 15, 8);
          if (pad_to > padded_data.length())
              padded_data.append(pad_to - padded_data.length(), 0);
          data.append(1, msg->id);
          data.append(crypt_data(padded_data, msg->id, clientState.remote_session_nonce, clientState.local_security_counter, clientState.user_key));
          data.append(1, (char) (clientState.local_security_counter >> 8));
          data.append(1, (char) clientState.local_security_counter);
          data.append(compute_auth_value(padded_data, msg->id, clientState.remote_session_nonce, clientState.local_security_counter, clientState.user_key));
          clientState.local_security_counter++;
      } else {
          data.append(1, msg->id);
          data.append(msg->encode(&clientState));
      }

      // fragment
      int chunks = data.length() / 15;
      if (data.length() % 15 > 0)
          chunks += 1;

      for (int i = 0; i < chunks; i++) {
          eQ3Message::MessageFragment frag;
          frag.data.append(1, (i ? 0 : 0x80) + (chunks - 1 - i)); // fragment status byte
          frag.data.append(data.substr(i * 15, 15));
          if (frag.data.length() < 16)
              frag.data.append(16 - (frag.data.length() % 16), 0);  // padding
          sendQueue.push(frag);
      }
      sendFragment();
      touch_();
      delete msg;   // Patch: vorher free() auf mit new erzeugtes Objekt (undefiniert + Leak)
      return true;
    }

    // Nicht sendebereit -> zurückhalten; Watchdog/Reconnect kümmern sich darum
    if (!connected) {
      ESP_LOGI(TAG, "Halte Nachricht 0x%02X zurück: Schloss nicht verbunden", (uint8_t) msg->id);
    } else if (sendingNonce) {
      ESP_LOGD(TAG, "Halte Nachricht 0x%02X zurück: Nonce-Austausch läuft", (uint8_t) msg->id);
    } else {
      ESP_LOGI(TAG, "Halte Nachricht 0x%02X zurück: keine Session, starte Nonce", (uint8_t) msg->id);
    }
    retain_(msg);
    if (!connected) {
      request_connect_();   // Sparmodus: Verbindung bei Bedarf aufbauen
    }
    if (connected && !sendingNonce && clientState.remote_session_nonce.empty()) {
      init();
    }
    return false;
}

void EqivaKeyBle::sendFragment() {
    const uint32_t now = millis();
    if (sendQueue.empty() || this->state() != espbt::ClientState::ESTABLISHED || write == nullptr) {
      return;
    }
    if (sending != 0 && (now - sending) <= SEND_TIMEOUT_MS) {
      return;   // vorheriges Fragment noch unterwegs
    }

    sending = now == 0 ? 1 : now;
    std::string data = sendQueue.front().data;
    sendQueue.pop();
    ESP_LOGV(TAG, "Sende Fragment");
    auto err = write->write_value((uint8_t *) (data.c_str()), 16, ESP_GATT_WRITE_TYPE_RSP);
    if (err != ESP_OK) {
      ESP_LOGW(TAG, "write_value fehlgeschlagen: %d", err);
      sending = 0;
    }
}


}  // namespace eqiva_key_ble
}  // namespace esphome

// -----------------------------------------------------------------------------
// Simulation: bildet das Schloss nach, damit Fingerprint, Zeitplan und LEDs ohne
// echtes Schloss getestet werden können. Verhalten wie das echte Schloss:
// - Lock-Status wird bei jeder Antwort veröffentlicht (auch unverändert)
// - Sparsam: Verbindung erst bei Bedarf (ca. 2 s), Trennen nach Leerlauf
// - Befehle verfallen nach command_timeout, wenn das Schloss "nicht erreichbar" ist
// -----------------------------------------------------------------------------
namespace esphome {
namespace eqiva_key_ble {

static const char *const SIM_TAG = "eqiva_sim";

void EqivaKeyBle::sim_publish_state_(uint8_t st) {
  this->publish_(this->low_battery_sensor_, "false");
  this->publish_lock_status_(st);
}

void EqivaKeyBle::publish_lock_status_(uint8_t st) {
  static const char *const names[] = {"UNKNOWN", "MOVING", "UNLOCKED", "LOCKED", "OPENED"};
  if (st > 4) st = 0;
  pair_status_seen_ = true;
  if (st == 0 && !unknown_confirmed_) {
    if (!unknown_pending_) {
      unknown_pending_ = true;
      this->set_timeout("eqiva_unknown", 3000, [this]() {
        unknown_pending_ = false;
        unknown_confirmed_ = true;   // weitere 0-Meldungen sofort durchreichen, nur einmal nachfragen
        ESP_LOGI(TAG, "Schloss meldet länger als 3 s 'unbekannt' – frage nach");
        if (this->lock_status_sensor_ != nullptr) this->lock_status_sensor_->publish_state("UNKNOWN");
        this->on_lock_state_(0);
        this->sendCommand(REQUEST_STATUS);
      });
    }
    return;
  }
  if (st != 0) {
    if (unknown_pending_) { this->cancel_timeout("eqiva_unknown"); unknown_pending_ = false; }
    unknown_confirmed_ = false;
  }
  // Für die Prüfung "schon im Zielzustand": Zustand merken und ob er aus der laufenden Verbindung stammt
  if (st != 0) {
    last_st_ = st;
    sess_st_fresh_ = st >= 2 && (this->simulate_ ? sim_connected_ : clientState.remote_session_nonce.length() > 0);
  }
  // Lock-Status bewusst immer veröffentlichen (on_value-Automationen)
  if (this->lock_status_sensor_ != nullptr) this->lock_status_sensor_->publish_state(names[st]);
  this->on_lock_state_(st);
}

void EqivaKeyBle::sim_set_connected_(bool c) {
  if (c) this->conn_ok_();
  sim_connected_ = c;
  sim_connecting_ = false;
  if (!c) sess_st_fresh_ = false;
  this->publish_ble_state_(c ? "ESTABLISHED" : "IDLE");
  if (rssi_sensor_ != nullptr)
    rssi_sensor_->publish_state(c ? -60.0f : NAN);
}

void EqivaKeyBle::sim_connect() {
  if (sim_connected_ || sim_connecting_)
    return;
  sim_connecting_ = true;
  sim_conn_ready_ = millis() + 2000;   // simulierter Verbindungsaufbau
  touch_();
  this->publish_ble_state_("CONNECTING");
  ESP_LOGI(SIM_TAG, "Simulation: verbinde ...");
}

void EqivaKeyBle::sim_disconnect() {
  if (!sim_connected_ && !sim_connecting_)
    return;
  ESP_LOGI(SIM_TAG, "Simulation: Verbindung getrennt");
  sim_set_connected_(false);
}

void EqivaKeyBle::sim_execute_(int cmd) {
  static const char *const cmds[] = {"zuschließen", "aufschließen", "öffnen", "Status"};
  ESP_LOGI(SIM_TAG, "Simulation: %s", cmds[(cmd >= 0 && cmd <= 3) ? cmd : 3]);
  if (cmd >= LOCK && cmd <= OPEN && reaction_pending_ && !reaction_cmd_sent_) { reaction_cmd_sent_ = true; reaction_sent_ms_ = millis(); }
  touch_();
  uint8_t target = 0;
  if (cmd == LOCK) target = 3;
  else if (cmd == UNLOCK) target = 2;
  else if (cmd == OPEN) target = 4;
  if (target == 0 || (sim_target_ == 0 && target == sim_state_)) {
    sim_publish_state_(sim_target_ != 0 ? 1 : sim_state_);   // Status bzw. schon im Zielzustand
    return;
  }
  sim_target_ = target;
  sim_move_end_ = millis() + sim_travel_ms_;
  sim_publish_state_(1);   // MOVING
}

void EqivaKeyBle::sim_turn_by_hand() {
  if (!simulate_ || sim_target_ != 0) return;
  ESP_LOGI(SIM_TAG, "Simulation: von Hand gedreht");
  sim_target_ = sim_state_ == 3 ? 2 : 3;
  sim_move_end_ = millis() + 1500;
  sim_publish_state_(1);
}

void EqivaKeyBle::sim_tick_() {
  const uint32_t now = millis();
  // Verbindungsaufbau
  if (sim_connecting_ && sim_reachable_ && (int32_t) (now - sim_conn_ready_) >= 0) {
    ESP_LOGI(SIM_TAG, "Simulation: verbunden");
    sim_set_connected_(true);
  }
  // Wartender Befehl
  if (sim_pending_ >= 0) {
    if (sim_connected_) {
      const int cmd = sim_pending_;
      sim_pending_ = -1;
      sim_execute_(cmd);
    } else if ((now - sim_pending_since_) > command_timeout_) {
      ESP_LOGW(SIM_TAG, "Simulation: Befehl verworfen (Schloss nicht erreichbar)");
      sim_pending_ = -1;
      this->conn_fail_(true);
      this->ev_fail_("Schloss nicht erreichbar");
      if (sim_connecting_) {
        sim_connecting_ = false;
        this->publish_ble_state_("IDLE");
      }
    }
  }
  // Motorfahrt
  if (sim_target_ != 0 && (int32_t) (now - sim_move_end_) >= 0) {
    if (sim_target_ == 4) {
      sim_publish_state_(4);   // OPENED, danach wie beim echten Schloss UNLOCKED
      sim_state_ = 2;
      sim_target_ = 2;
      sim_move_end_ = now + 1500;
    } else {
      sim_state_ = sim_target_;
      sim_target_ = 0;
      sim_publish_state_(sim_state_);
    }
    touch_();
  }
  // Sparmodus: nach Leerlauf trennen
  // millis() neu lesen: touch_() oben kann last_activity_ nach "now" gesetzt haben (sonst Unterlauf)
  if (power_mode_ == POWER_ECO && sim_connected_ && sim_target_ == 0 && sim_pending_ < 0 &&
      (millis() - last_activity_) > idle_timeout_) {
    ESP_LOGI(SIM_TAG, "Simulation (Sparmodus): %u s ohne Aktivität - trenne", (unsigned) (idle_timeout_ / 1000));
    sim_set_connected_(false);
  }
  // Schaltet man "nicht erreichbar" während einer Verbindung -> trennen
  if (!sim_reachable_ && sim_connected_) {
    ESP_LOGW(SIM_TAG, "Simulation: Schloss nicht mehr erreichbar");
    sim_set_connected_(false);
  }
  // Wieder erreichbar und Dauerverbindung gewünscht -> verbinden
  if (sim_reachable_ && !sim_connected_ && !sim_connecting_ && power_mode_ != POWER_ECO)
    this->sim_connect();
}

// ---------------------------------------------------------------
// Ereignisprotokoll: wer hat wann auf-/zugeschlossen, Hand-Bedienung,
// fehlgeschlagene Befehle. Weitere Einträge (Klingel, Sabotage …) kommen
// über log_event() aus den YAML-Paketen.
// ---------------------------------------------------------------
static const char *const EV_TAG = "eqiva_event";

void EqivaKeyBle::log_event(const std::string &text) { this->log_event_at_(text, ::time(nullptr)); }

void EqivaKeyBle::log_event_at_(const std::string &text, time_t t) {
  if (t < 1600000000) t = 0;             // Uhrzeit noch unbekannt
  ESP_LOGI(EV_TAG, "%s", text.c_str());
  events_.push_front({t, text});
  while (events_.size() > 10) events_.pop_back();
  this->publish_events_();
  this->persist_save_();
}

void EqivaKeyBle::publish_events_() {
  if (this->events_sensor_ == nullptr) return;
  // Heute nur Uhrzeit, ältere Einträge mit Datum
  time_t now = ::time(nullptr);
  struct tm today {};
  const bool now_ok = now > 1600000000 && localtime_r(&now, &today) != nullptr;
  // Home Assistant erlaubt max. 255 Zeichen je Zustand -> ältere Einträge ggf. weglassen
  auto chars = [](const std::string &s) {
    size_t n = 0;
    for (unsigned char ch : s) if ((ch & 0xC0) != 0x80) n++;
    return n;
  };
  std::string out;
  size_t len = 0;
  for (const auto &e : events_) {
    char ts[20] = "";
    struct tm lt;
    if (e.t != 0 && localtime_r(&e.t, &lt) != nullptr) {
      const bool same_day = now_ok && lt.tm_yday == today.tm_yday && lt.tm_year == today.tm_year;
      strftime(ts, sizeof(ts), same_day ? "%H:%M " : "%d.%m. %H:%M ", &lt);
    }
    const std::string add = (out.empty() ? "" : " · ") + std::string(ts) + e.text;
    const size_t l = chars(add);
    if (len + l > 255) break;
    out += add;
    len += l;
  }
  if (out.empty()) out = "–";
  this->publish_(this->events_sensor_, out);
}

void EqivaKeyBle::on_lock_state_(uint8_t st) {
  const uint32_t now = millis();
  if (this->last_status_sensor_ != nullptr) {   // jede Statusmeldung: Zeitpunkt in UTC, z. B. 2026-11-10T13:02:05Z
    const time_t t = ::time(nullptr);
    struct tm ut;
    char iso[24] = "";
    if (t > 1600000000 && gmtime_r(&t, &ut) != nullptr) strftime(iso, sizeof(iso), "%Y-%m-%dT%H:%M:%SZ", &ut);
    this->publish_(this->last_status_sensor_, iso);
  }
  if (retry_due_ && st >= 2 && st <= 4) retry_due_ = false;   // Schloss meldet einen echten Zustand (auch von Hand bedient): nichts wiederholen
  // Zu/Auf wartet auf den Zustand: im Zielzustand überspringen, sonst jetzt den Befehl senden
  // Meldet das Schloss "unbekannt" (0, z. B. nach einem nicht zu Ende gefahrenen Lauf bei schwachen Batterien), ist das auch eine
  // Antwort: nicht überspringen, sondern den Befehl sofort senden (vorher wartete der ESP dafür bis zum Timeout).
  if (precheck_cmd_ >= 0 && st == 0) {
    const int cmd = precheck_cmd_;
    precheck_cmd_ = -1;
    ESP_LOGI(TAG, "Schloss meldet 'unbekannt' – sende den Befehl ohne weitere Wartezeit");
    this->send_raw_((CommandType) cmd);
  }
  if (precheck_cmd_ >= 0 && st >= 2 && st <= 4) {
    const int cmd = precheck_cmd_;
    precheck_cmd_ = -1;
    const uint8_t want = cmd == LOCK ? 3 : 2;
    // Zwischendurch von Hand bedient? (sonst ginge das Ereignis hier verloren)
    if (ev_last_state_ != 255 && st != ev_last_state_ && !(ev_last_state_ == 4 && st == 2)) {
      static const char *const hicon[] = {"", "", "🔓", "🔒", "🚪"};
      this->log_event(std::string("🖐 ") + hicon[st] + " von Hand");
    }
    ev_last_state_ = st;
    if (st == want || (want == 2 && st == 4)) {
      this->precheck_skip_(st);
    } else {
      this->send_raw_((CommandType) cmd);
    }
    return;
  }
  // Motorlauf überwachen: über 10 s (Öffnen 15 s) = Antrieb falsch eingestellt oder nicht kalibriert
  if (st == 1 && !moving_) {
    moving_ = true; moving_since_ = now; moving_open_ = ev_pending_ == OPEN;
    cnt_motor_++;                        // Zähler Motorläufe (seit Batteriewechsel)
    this->publish_counters_();
    this->cnt_save_();
  }
  if (st != 1 && moving_) {
    moving_ = false;
    const uint32_t run = now - moving_since_;
    if (st == 0 && retry_cmd_ >= 0 && retry_left_ > 0 && ev_pending_ == retry_cmd_) {   // Lauf nicht zu Ende gefahren: nach der Pause erneut senden
      retry_left_--;
      retry_n_++;
      retry_due_ = true;
      retry_at_ = now + retry_pause_ms_;
      ESP_LOGI(TAG, "Fahrversuch endete bei 'unbekannt' – Wiederholung %u/%u in %u s", (unsigned) retry_n_, (unsigned) retry_max_,
               (unsigned) (retry_pause_ms_ / 1000));
      // Ereignis für den gescheiterten Versuch (vorher stand nur die Wiederholung in der Liste); kurz halten,
      // gespeichert werden höchstens 72 Byte
      this->log_event(std::string("⚠️ ") + (retry_cmd_ == LOCK ? "Zu " : "Auf ") + ev_pending_src_ + ": Status unbekannt – wird wiederholt");
    } else if (st == 0 && ev_pending_ >= 0) {
      // Fahrt endete bei "unbekannt" und es folgt keine Wiederholung mehr (Öffnen, Wiederholen aus, alle Versuche verbraucht)
      if (retry_cmd_ >= 0 && retry_n_ > 0 && ev_pending_ == retry_cmd_)
        this->ev_fail_(("Status unbekannt nach " + std::to_string(retry_n_ + 1) + " Versuchen").c_str());
      else
        this->ev_fail_("Status unbekannt");
    }
    if (run > (moving_open_ ? 15000u : 10000u) && run < 120000u) {
      char b[96];
      snprintf(b, sizeof(b), "⚠️ Motor lief %u s – Schlossantrieb prüfen/kalibrieren", (unsigned) ((run + 500) / 1000));
      ESP_LOGW(TAG, "%s", b);
      this->log_event(b);
    }
  }
  // Antwort auf den Befehl ohne Bewegung (z. B. schon im Zielzustand oder Antrieb verstellt): keine Reaktionszeit
  if (reaction_pending_ && reaction_cmd_sent_ && st >= 2) {
    ESP_LOGD(TAG, "Reaktionszeit verworfen: Schloss antwortet ohne Motorlauf");
    reaction_pending_ = false;
  }
  if (st == 1 && reaction_pending_) {    // erster Motorstart nach dem Befehl = Reaktionszeit
    reaction_pending_ = false;
    uint32_t ms = now - reaction_started_;
    if (ms > 65535) ms = 65535;
    // Aufteilung: "Verbindung" = Überlappung des letzten echten Verbindungsaufbaus mit [Auslöser, Befehl
    // gesendet]; "Motor" = Befehl gesendet -> Motor dreht; Rest = "Fingerprint" (Finger lesen + Statusabfrage,
    // in der App nur ab 0,1 s gezeigt). So fällt bei Fingerprint "Umschalten" der Verbindungsaufbau, der schon
    // vor dem eigentlichen Schließbefehl (während der Statusabfrage) lief, noch korrekt in die Messung.
    uint32_t conn_ms = 0;
    if (conn_phase_start_ != 0 && conn_phase_ready_ != 0 && reaction_cmd_sent_) {
      const uint32_t a = std::max(reaction_started_, conn_phase_start_);
      const uint32_t b = std::min(reaction_sent_ms_, conn_phase_ready_);
      if (b > a) conn_ms = b - a;
    }
    uint32_t lock_ms = reaction_cmd_sent_ && now >= reaction_sent_ms_ ? now - reaction_sent_ms_ : 0;
    // Auf Zehntel runden, so dass die Anteile genau die Gesamtzeit ergeben. Ohne Berührung (HA/Web, Zeitplan)
    // gibt es keinen Fingerprint-Anteil: alles vor dem Senden des Befehls zählt zur Verbindung/zum Vorlauf,
    // nur die Zeit danach zum Motor (3.11.0: vorher landete die Wartezeit ohne Verbindungsaufbau beim Motor).
    auto r10 = [](uint32_t v) { return (v + 50) / 100 * 100; };
    const uint32_t ms_r = std::min<uint32_t>(r10(ms), 65500);
    uint32_t lock_r = std::min(r10(lock_ms), ms_r);
    uint32_t conn_r = r10(conn_ms);
    if (!reaction_touch_) {
      conn_r = ms_r - lock_r;            // alles vor dem Senden des Befehls (Verbindung, Zustandsabfrage) zählt zur Verbindung/Vorlauf
    } else if (conn_r + lock_r > ms_r) {
      conn_r = ms_r - lock_r;
    }
    const time_t t_now = ::time(nullptr);
    reaction_hist_.push_back({reaction_act_, (uint16_t) ms_r, (uint16_t) conn_r, (uint16_t) lock_r, reaction_src_,
                              t_now > 1600000000 ? (uint32_t) t_now : 0});
    if (reaction_hist_.size() > 10) reaction_hist_.erase(reaction_hist_.begin());
    if (this->reaction_sensor_ != nullptr) this->reaction_sensor_->publish_state(ms_r / 1000.0f);
    this->publish_reaction_list_();
    this->persist_save_();
    ev_reaction_ms_ = ms_r ? ms_r : 1;   // fürs Ereignis "🔒 Quelle (2,4 s)", gleicher Wert wie in der Liste
    ESP_LOGI(TAG, "Reaktionszeit: %.1f s (Verbindung %.1f s, Fingerprint %.1f s, Motor %.1f s)", ms_r / 1000.0f,
             conn_r / 1000.0f, (ms_r - conn_r - lock_r) / 1000.0f, lock_r / 1000.0f);
  }
  if (st == 1) {                         // MOVING
    if (ev_pending_ >= 0) ev_moved_ = true;
    return;
  }
  if (st < 2 || st > 4) return;          // UNKNOWN: nichts protokollieren
  static const char *const icon[] = {"", "", "🔓", "🔒", "🚪"};
  static const char *const word[] = {"", "", "auf", "zu", "geöffnet"};
  if (ev_pending_ >= 0) {
    const uint8_t want = ev_pending_ == LOCK ? 3 : (ev_pending_ == UNLOCK ? 2 : 4);
    if (st == want) {
      this->ev_success_(st, now, ::time(nullptr));
    } else if (ev_pending_ == OPEN && st == 2 && ev_moved_) {
      // Öffnen gefahren, Schloss meldet "auf": auf OPENED warten, sonst nach 10 s als Erfolg werten (ev_tick_)
      if (!ev_open_unlocked_) { ev_open_unlocked_ = true; ev_open_unlocked_ms_ = now; ev_open_unlocked_t_ = ::time(nullptr); }
    } else if (ev_moved_ && !(ev_pending_ == OPEN && st == 2)) {
      // nach der Fahrt ein anderer Endzustand -> Befehl nicht ausgeführt
      this->log_event(std::string("✗ ") + (want == 3 ? "zu" : want == 2 ? "auf" : "öffnen") + " " +
                      ev_pending_src_ + " (jetzt " + word[st] + ")");
      ev_pending_ = -1;
      hand_quiet_ = true;
      hand_quiet_since_ = now;
    }
    ev_last_state_ = st;
    return;
  }
  // Ohne Befehl: Zustandswechsel = von Hand (Schlüssel, Drehknauf, Taste am Schloss)
  if (hand_quiet_ && (now - hand_quiet_since_) >= HAND_QUIET_MS) hand_quiet_ = false;
  if (ev_last_state_ != 255 && st != ev_last_state_ &&
      !(ev_last_state_ == 4 && st == 2) &&          // OPENED -> UNLOCKED: Falle zurück, kein Ereignis
      !hand_quiet_) {
    this->log_event(std::string("🖐 ") + icon[st] + " von Hand");
    reaction_pending_ = false;           // Handbedienung: offene Messung gehört nicht mehr zum Befehl
  }
  ev_last_state_ = st;
}

// Befehl bestätigt: Ereignis "🔒 Quelle (2,4 s)" mit Zeitpunkt t
void EqivaKeyBle::ev_success_(uint8_t st, uint32_t now, time_t t) {
  static const char *const icon[] = {"", "", "🔓", "🔒", "🚪"};
  std::string dur;
  if (ev_reaction_ms_ > 0) {             // Reaktionszeit mit Dezimalkomma anhängen
    char b[16];
    snprintf(b, sizeof(b), " (%.1f s)", ev_reaction_ms_ / 1000.0f);
    for (char *c = b; *c; c++) if (*c == '.') *c = ',';
    dur = b;
  }
  this->log_event_at_(std::string(icon[st]) + " " + ev_pending_src_ + dur, t);
  reaction_pending_ = false;
  if (ev_pending_ == OPEN) { hand_quiet_ = true; hand_quiet_since_ = now; }
  ev_pending_ = -1;
  ev_reaction_ms_ = 0;
  ev_open_unlocked_ = false;
}

void EqivaKeyBle::ev_fail_(const char *why) {
  if (ev_pending_ < 0) return;
  static const char *const w[] = {"zu", "auf", "öffnen"};
  this->log_event(std::string("✗ ") + w[ev_pending_ <= 2 ? ev_pending_ : 0] + " " + ev_pending_src_ +
                  " (" + why + ")");
  ev_pending_ = -1;
  ev_open_unlocked_ = false;
  reaction_pending_ = false;
  hand_quiet_ = true;
  hand_quiet_since_ = millis();
}

void EqivaKeyBle::ev_tick_() {
  // Öffnen ohne OPENED-Meldung: 10 s nach "auf" als ausgeführt werten (Zeitpunkt = Meldung "auf")
  if (ev_pending_ == OPEN && ev_open_unlocked_ && (millis() - ev_open_unlocked_ms_) >= OPEN_NO_OPENED_MS)
    this->ev_success_(4, ev_open_unlocked_ms_, ev_open_unlocked_t_);
  if (ev_pending_ >= 0 && (millis() - ev_pending_at_) > 60000) this->ev_fail_("keine Bestätigung");
  // Geplante Wiederholung eines nicht zu Ende gefahrenen Laufs
  if (retry_due_) {
    this->touch_();                      // Verbindung (Sparmodus) bis dahin halten
    if ((int32_t) (millis() - retry_at_) >= 0) {
      retry_due_ = false;
      if (retry_cmd_ >= 0 && ev_pending_ == retry_cmd_ && this->state() == espbt::ClientState::ESTABLISHED) {
        ESP_LOGI(TAG, "Wiederhole %s (%u/%u)", retry_cmd_ == LOCK ? "Zu" : "Auf", (unsigned) retry_n_, (unsigned) retry_max_);
        this->log_event(std::string("↻ ") + (retry_cmd_ == LOCK ? "Zu " : "Auf ") + ev_pending_src_ + " wiederholt (" + std::to_string(retry_n_) + "/" + std::to_string(retry_max_) + ")");
        ev_pending_at_ = millis();       // Frist für die Bestätigung beginnt neu
        this->send_raw_((CommandType) retry_cmd_);
      } else {
        ESP_LOGI(TAG, "Wiederholung entfällt (Vorgang beendet oder keine Verbindung)");
      }
    }
  }
  // Zustand kam nicht binnen 8 s: Befehl trotzdem senden (wie vor 3.8.0)
  if (precheck_cmd_ >= 0 && (millis() - precheck_at_) > 8000) {
    const int cmd = precheck_cmd_;
    precheck_cmd_ = -1;
    ESP_LOGW(TAG, "Kein Zustand vom Schloss – sende den Befehl ohne Prüfung");
    this->send_raw_((CommandType) cmd);
  }
  // 15 s nach dem Senden noch kein Motorlauf: Messung verwerfen (sonst zählt eine spätere Bewegung mit)
  if (reaction_pending_ && reaction_cmd_sent_ && (millis() - reaction_sent_ms_) > 15000) {
    ESP_LOGD(TAG, "Reaktionszeit verworfen: kein Motorlauf innerhalb 15 s");
    reaction_pending_ = false;
  }
  // Berührung ohne Folge (unbekannter Finger, falsche Erkennung, Fehlversuch-Sperre …): verfällt ungenutzt
  if (touch_pending_ && (millis() - touch_ms_) >= touch_window_()) { touch_pending_ = false; touch_hold_ = false; }
  // Tageswechsel: gestrige Einträge bekommen ihr Datum
  // Zähler: Startdatum nachtragen, sobald die Uhrzeit bekannt ist (erster Start mit Zählern / Wechsel ohne Uhrzeit)
  if (cnt_since_ == 0) {
    const time_t n = ::time(nullptr);
    if (n > 1600000000) { cnt_since_ = (uint32_t) n; this->publish_counters_(); this->cnt_save_(); }
  }
  static int last_yday = -1;
  time_t now = ::time(nullptr);
  struct tm lt;
  if (now > 1600000000 && localtime_r(&now, &lt) != nullptr && lt.tm_yday != last_yday) {
    if (last_yday >= 0 || !events_.empty()) this->publish_events_();   // auch beim ersten Uhrzeit-Empfang (gerettete Einträge)
    last_yday = lt.tm_yday;
  }
}


// Liste "Reaktionszeiten": Aktion|Gesamt-s|Verbindung-s|Motor-s|Quelle|Zeit, Einträge mit "; " getrennt
// (z|4.1|3.2|0.4|Zeitplan 1|1794470400; a|3.0|0.0|2.9|HA/Web|0). Fingerprint ergibt sich in der App als Rest,
// Zeit = Unix-Sekunden der Messung (0 = unbekannt, z. B. Messungen von vor 3.6.1).
// Das Leerzeichen erlaubt den Zeilenumbruch in der ESPHome-Expertenansicht.
void EqivaKeyBle::publish_reaction_list_() {
  if (this->reaction_list_sensor_ == nullptr || reaction_hist_.empty()) return;
  std::string list;
  for (size_t i = 0; i < reaction_hist_.size(); i++) {
    char buf[48];
    snprintf(buf, sizeof(buf), "%s%c|%.1f|%.1f|%.1f|", i ? "; " : "", reaction_hist_[i].act,
             reaction_hist_[i].ms / 1000.0f, reaction_hist_[i].conn_ms / 1000.0f, reaction_hist_[i].lock_ms / 1000.0f);
    list += buf + reaction_hist_[i].src;
    snprintf(buf, sizeof(buf), "|%u", (unsigned) reaction_hist_[i].t);
    list += buf;
  }
  this->publish_(this->reaction_list_sensor_, list);
}

// Text auf n-1 Bytes kürzen, ohne ein UTF-8-Zeichen zu zerschneiden
static void copy_utf8_(char *dst, size_t n, const std::string &src) {
  size_t len = std::min(src.size(), n - 1);
  while (len > 0 && len < src.size() && (((unsigned char) src[len]) & 0xC0) == 0x80) len--;
  memcpy(dst, src.data(), len);
  dst[len] = 0;
}

static const uint32_t PERSIST_KEY_V1 = 0xE91A3512;   // Ereignisse + Reaktionszeiten (Version 1, bis 3.6.0)
static const uint32_t PERSIST_KEY = 0xE91A3611;      // Version 2: zusätzlich Zeitpunkt je Messung

void EqivaKeyBle::persist_load_() {
  persist_pref_ = global_preferences->make_preference<Persist2>(PERSIST_KEY);
  persist_ok_ = true;
  Persist2 p{};
  if (persist_pref_.load(&p) && p.ver == 2 && p.n_ev <= 10 && p.n_rt <= 10) {
    events_.clear();
    for (uint8_t i = 0; i < p.n_ev; i++) {
      p.ev[i].text[sizeof(p.ev[i].text) - 1] = 0;
      events_.push_back({(time_t) p.ev[i].t, std::string(p.ev[i].text)});
    }
    reaction_hist_.clear();
    for (uint8_t i = 0; i < p.n_rt; i++) {
      p.rt[i].src[sizeof(p.rt[i].src) - 1] = 0;
      reaction_hist_.push_back({p.rt[i].act, p.rt[i].ms, p.rt[i].conn_ms, p.rt[i].lock_ms, std::string(p.rt[i].src), p.rt[i].t});
    }
    ESP_LOGI(TAG, "Vom letzten Start übernommen: %u Ereignisse, %u Reaktionszeiten", p.n_ev, p.n_rt);
    return;
  }
  // Update von 3.5.12–3.6.0: alten Eintrag einmal übernehmen (Messungen ohne Zeitpunkt)
  auto old_pref = global_preferences->make_preference<Persist>(PERSIST_KEY_V1);
  Persist o{};
  if (!old_pref.load(&o) || o.ver != 1 || o.n_ev > 10 || o.n_rt > 10) return;
  events_.clear();
  for (uint8_t i = 0; i < o.n_ev; i++) {
    o.ev[i].text[sizeof(o.ev[i].text) - 1] = 0;
    events_.push_back({(time_t) o.ev[i].t, std::string(o.ev[i].text)});
  }
  reaction_hist_.clear();
  for (uint8_t i = 0; i < o.n_rt; i++) {
    o.rt[i].src[sizeof(o.rt[i].src) - 1] = 0;
    reaction_hist_.push_back({o.rt[i].act, o.rt[i].ms, o.rt[i].conn_ms, o.rt[i].lock_ms, std::string(o.rt[i].src), 0});
  }
  ESP_LOGI(TAG, "Aus Version 3.6.0 übernommen: %u Ereignisse, %u Reaktionszeiten", o.n_ev, o.n_rt);
  this->persist_save_();
}

void EqivaKeyBle::persist_save_() {
  if (!persist_ok_) return;
  Persist2 p{};
  p.ver = 2;
  p.n_ev = (uint8_t) std::min<size_t>(events_.size(), 10);
  for (uint8_t i = 0; i < p.n_ev; i++) {
    p.ev[i].t = (uint32_t) events_[i].t;
    copy_utf8_(p.ev[i].text, sizeof(p.ev[i].text), events_[i].text);
  }
  p.n_rt = (uint8_t) std::min<size_t>(reaction_hist_.size(), 10);
  for (uint8_t i = 0; i < p.n_rt; i++) {
    const auto &r = reaction_hist_[i];
    p.rt[i].act = r.act;
    p.rt[i].ms = r.ms;
    p.rt[i].conn_ms = r.conn_ms;
    p.rt[i].lock_ms = r.lock_ms;
    p.rt[i].t = r.t;
    copy_utf8_(p.rt[i].src, sizeof(p.rt[i].src), r.src);
  }
  persist_pref_.save(&p);
}

static const uint32_t COUNTER_KEY = 0xE91A3601;    // Zähler + Batteriewechsel (Version 1: Verlauf 3, ohne Notiz)
static const uint32_t COUNTER_KEY2 = 0xE91A3602;   // Version 2: Verlauf 10, mit Notiz

// Notiz (Hersteller/Typ) säubern: keine Steuerzeichen und keine Trennzeichen "|" ";", höchstens 20 Bytes (nicht mitten im UTF-8-Zeichen kürzen)
static void batt_note_set(char *dst, size_t cap, const std::string &in) {
  std::string t;
  for (unsigned char ch : in) {
    if (ch == '|' || ch == ';' || ch < 0x20 || ch == 0x7F) ch = ' ';
    if (ch == ' ' && (t.empty() || t.back() == ' ')) continue;   // keine Leerzeichen am Anfang/doppelt
    t += (char) ch;
  }
  while (!t.empty() && t.back() == ' ') t.pop_back();
  size_t n = std::min(t.size(), cap - 1);
  while (n > 0 && n < t.size() && ((unsigned char) t[n] & 0xC0) == 0x80) n--;   // nicht mitten in ein UTF-8-Zeichen
  memset(dst, 0, cap);
  memcpy(dst, t.data(), n);
}

void EqivaKeyBle::cnt_load_() {
  cnt_pref_ = global_preferences->make_preference<PersistCnt>(COUNTER_KEY2);
  PersistCnt p{};
  if (cnt_pref_.load(&p) && p.ver == 2 && p.n_hist <= BATT_HIST_MAX) {
    cnt_since_ = p.since; cnt_motor_ = p.motor; cnt_connects_ = p.connects; batt_n_ = p.n_hist;
    memcpy(cnt_note_, p.note, BATT_NOTE_LEN); cnt_note_[BATT_NOTE_LEN - 1] = 0;
    for (uint8_t i = 0; i < BATT_HIST_MAX; i++) { batt_hist_[i] = p.hist[i]; batt_hist_[i].note[BATT_NOTE_LEN - 1] = 0; }
    ESP_LOGI(TAG, "Zähler seit Batteriewechsel: %u Motorläufe, %u Verbindungen", (unsigned) cnt_motor_, (unsigned) cnt_connects_);
    return;
  }
  // Version 1 (Verlauf 3, ohne Notiz) übernehmen und gleich im neuen Format ablegen
  auto old_pref = global_preferences->make_preference<PersistCnt1>(COUNTER_KEY);
  PersistCnt1 o{};
  if (old_pref.load(&o) && o.ver == 1 && o.n_hist <= 3) {
    cnt_since_ = o.since; cnt_motor_ = o.motor; cnt_connects_ = o.connects; batt_n_ = o.n_hist;
    for (uint8_t i = 0; i < 3; i++) {
      batt_hist_[i].start = o.hist[i].start; batt_hist_[i].end = o.hist[i].end;
      batt_hist_[i].motor = o.hist[i].motor; batt_hist_[i].connects = o.hist[i].connects;
    }
    ESP_LOGI(TAG, "Zähler aus altem Format übernommen: %u Motorläufe, %u Verbindungen, %u Wechsel", (unsigned) cnt_motor_,
             (unsigned) cnt_connects_, (unsigned) batt_n_);
    this->cnt_save_();
  }
}

void EqivaKeyBle::cnt_save_() {
  PersistCnt p{};
  p.ver = 2; p.n_hist = batt_n_; p.since = cnt_since_; p.motor = cnt_motor_; p.connects = cnt_connects_;
  memcpy(p.note, cnt_note_, BATT_NOTE_LEN);
  for (uint8_t i = 0; i < BATT_HIST_MAX; i++) p.hist[i] = batt_hist_[i];
  cnt_pref_.save(&p);
}

void EqivaKeyBle::publish_counters_() {
  if (this->motor_runs_sensor_ != nullptr && this->motor_runs_sensor_->get_state() != (float) cnt_motor_)
    this->motor_runs_sensor_->publish_state(cnt_motor_);
  if (this->connects_sensor_ != nullptr && this->connects_sensor_->get_state() != (float) cnt_connects_)
    this->connects_sensor_->publish_state(cnt_connects_);
  if (this->battery_info_sensor_ != nullptr) {
    char buf[96];
    snprintf(buf, sizeof(buf), "1|%u|%u|%u|%s", (unsigned) cnt_since_, (unsigned) cnt_motor_, (unsigned) cnt_connects_, cnt_note_);
    this->publish_(this->battery_info_sensor_, std::string(buf));
  }
  // Verlauf: je 5 Wechsel pro Sensor, Zeiten als Tage seit 1970 (kurz genug für HAs Grenze von 255 Zeichen)
  for (uint8_t sidx = 0; sidx < 2; sidx++) {
    if (this->battery_hist_sensor_[sidx] == nullptr) continue;
    std::string s;
    for (uint8_t i = sidx * 5; i < batt_n_ && i < sidx * 5 + 5; i++) {
      char buf[64];
      snprintf(buf, sizeof(buf), "%s%u|%u|%u|%u|%s", s.empty() ? "" : ";", (unsigned) (batt_hist_[i].start / 86400),
               (unsigned) (batt_hist_[i].end / 86400), (unsigned) batt_hist_[i].motor, (unsigned) batt_hist_[i].connects,
               batt_hist_[i].note);
      s += buf;
    }
    this->publish_(this->battery_hist_sensor_[sidx], s);
  }
}

void EqivaKeyBle::battery_changed(const std::string &note) {
  time_t now = ::time(nullptr);
  const uint32_t t = now > 1600000000 ? (uint32_t) now : 0;
  // jetzigen Satz vorne in den Verlauf, ältester fällt raus
  for (int i = BATT_HIST_MAX - 1; i > 0; i--) batt_hist_[i] = batt_hist_[i - 1];
  batt_hist_[0].start = cnt_since_; batt_hist_[0].end = t; batt_hist_[0].motor = cnt_motor_; batt_hist_[0].connects = cnt_connects_;
  memcpy(batt_hist_[0].note, cnt_note_, BATT_NOTE_LEN);
  if (batt_n_ < BATT_HIST_MAX) batt_n_++;
  ESP_LOGI(TAG, "Batterien gewechselt – bisher %u Motorläufe, %u Verbindungen", (unsigned) cnt_motor_, (unsigned) cnt_connects_);
  cnt_since_ = t; cnt_motor_ = 0; cnt_connects_ = 0;
  batt_note_set(cnt_note_, BATT_NOTE_LEN, note);
  this->publish_counters_();
  this->cnt_save_();
  global_preferences->sync();
  this->log_event("🔋 Batterien gewechselt");
}

bool EqivaKeyBle::battery_edit(uint32_t since, uint32_t motor, int64_t connects, const std::string *note) {
  const time_t now = ::time(nullptr);
  if (since < 1600000000 || (now > 1600000000 && since > (uint32_t) now + 86400) || motor > 9999999 || connects > 9999999) {
    ESP_LOGW(TAG, "Batteriesatz bearbeiten: ungültige Werte");
    return false;
  }
  cnt_since_ = since;
  cnt_motor_ = motor;
  if (connects >= 0) cnt_connects_ = (uint32_t) connects;
  if (note != nullptr) batt_note_set(cnt_note_, BATT_NOTE_LEN, *note);
  ESP_LOGI(TAG, "Batteriesatz bearbeitet: seit %u, %u Motorläufe, %u Verbindungen", (unsigned) cnt_since_,
           (unsigned) cnt_motor_, (unsigned) cnt_connects_);
  this->publish_counters_();
  this->cnt_save_();
  global_preferences->sync();
  this->log_event("🔋 Batteriesatz bearbeitet");
  return true;
}

bool EqivaKeyBle::battery_delete(uint8_t idx, uint32_t start_day, uint32_t end_day) {
  if (idx >= batt_n_ || batt_hist_[idx].start / 86400 != start_day || batt_hist_[idx].end / 86400 != end_day) {
    ESP_LOGW(TAG, "Batteriewechsel löschen: Eintrag %u nicht gefunden", idx);
    return false;
  }
  for (uint8_t i = idx; i + 1 < BATT_HIST_MAX; i++) batt_hist_[i] = batt_hist_[i + 1];
  batt_hist_[BATT_HIST_MAX - 1] = BattSet{};
  batt_n_--;
  ESP_LOGI(TAG, "Batteriewechsel %u aus dem Verlauf gelöscht", idx + 1);
  this->publish_counters_();
  this->cnt_save_();
  global_preferences->sync();
  return true;
}

bool EqivaKeyBle::battery_restore_hist(uint32_t start, uint32_t end, uint32_t motor, uint32_t connects, const std::string &note) {
  if (end < 1600000000 || (start != 0 && start > end) || motor > 9999999 || connects > 9999999) {
    ESP_LOGW(TAG, "Batteriewechsel wiederherstellen: ungültige Werte");
    return false;
  }
  for (uint8_t i = 0; i < batt_n_; i++)
    if (batt_hist_[i].start / 86400 == start / 86400 && batt_hist_[i].end / 86400 == end / 86400) return true;   // schon vorhanden
  // nach Ende sortiert einfügen (neuester zuerst); ist der Verlauf voll, fällt der älteste weg
  uint8_t pos = 0;
  while (pos < batt_n_ && batt_hist_[pos].end >= end) pos++;
  if (pos >= BATT_HIST_MAX) return false;   // älter als alle vorhandenen
  for (int i = BATT_HIST_MAX - 1; i > pos; i--) batt_hist_[i] = batt_hist_[i - 1];
  batt_hist_[pos].start = start; batt_hist_[pos].end = end; batt_hist_[pos].motor = motor; batt_hist_[pos].connects = connects;
  batt_note_set(batt_hist_[pos].note, BATT_NOTE_LEN, note);
  if (batt_n_ < BATT_HIST_MAX) batt_n_++;
  ESP_LOGI(TAG, "Batteriewechsel aus Sicherung übernommen (%u Motorläufe, %u Verbindungen)", (unsigned) motor, (unsigned) connects);
  this->publish_counters_();
  this->cnt_save_();
  return true;
}

void EqivaKeyBle::battery_command(const std::string &cmd) {
  std::vector<std::string> f;
  size_t a = 0;
  while (true) {
    size_t b = cmd.find('|', a);
    f.push_back(cmd.substr(a, b == std::string::npos ? std::string::npos : b - a));
    if (b == std::string::npos) break;
    a = b + 1;
  }
  auto num = [](const std::string &s, int64_t &out) {
    if (s.empty() || s.size() > 12) return false;
    int64_t v = 0;
    for (char ch : s) { if (ch < '0' || ch > '9') return false; v = v * 10 + (ch - '0'); }
    out = v;
    return true;
  };
  int64_t x = 0, y = 0, z = -1, w = 0;
  if ((f.size() == 4 || f.size() == 5) && f[0] == "set" && num(f[1], x) && num(f[2], y) && (f[3].empty() || num(f[3], z))) {
    if (x <= 0xFFFFFFFFLL && y <= 0xFFFFFFFFLL)
      this->battery_edit((uint32_t) x, (uint32_t) y, f[3].empty() ? -1 : z, f.size() == 5 ? &f[4] : nullptr);
    return;
  }
  if (f.size() >= 1 && f.size() <= 2 && f[0] == "chg") {
    this->battery_changed(f.size() == 2 ? f[1] : std::string());
    return;
  }
  if (f.size() == 4 && f[0] == "del" && num(f[1], x) && num(f[2], y) && num(f[3], w) && x < BATT_HIST_MAX && y <= 0xFFFFFFFFLL &&
      w <= 0xFFFFFFFFLL) {
    this->battery_delete((uint8_t) x, (uint32_t) y, (uint32_t) w);
    return;
  }
  int64_t v = 0;
  if ((f.size() == 5 || f.size() == 6) && f[0] == "hist" && num(f[1], x) && num(f[2], y) && num(f[3], z) && num(f[4], v) &&
      x <= 0xFFFFFFFFLL && y <= 0xFFFFFFFFLL && z <= 0xFFFFFFFFLL && v <= 0xFFFFFFFFLL) {
    this->battery_restore_hist((uint32_t) x, (uint32_t) y, (uint32_t) z, (uint32_t) v, f.size() == 6 ? f[5] : std::string());
    return;
  }
  if (!cmd.empty()) ESP_LOGW(TAG, "Batterie-Befehl nicht erkannt: %s", cmd.c_str());
}

void EqivaKeyBle::forget_pairing() {
  ESP_LOGW(TAG, "Kopplung entfernt - Benutzer im Schloss bleibt angelernt (Eqiva-App oder Werksreset)");
  clear_pending_();
  requestPair = false;
  if (simulate_) {
    this->sim_disconnect();
  } else {
    this->set_auto_connect(false);
    this->disconnect();
    this->set_address(1);              // wie "Disconnect": keine echte Adresse mehr
  }
  clientState.user_key.clear();
  clientState.card_key.clear();
  clientState.remote_session_nonce.clear();
  clientState.user_id = 255;
  ev_pending_ = -1;
  ev_last_state_ = 255;
  this->publish_(this->lock_status_sensor_, "");
  this->log_event("🔗 Kopplung entfernt");
}

// Rohzustand veröffentlichen (Lock BLE State) und daraus den Bluetooth-Status in Worten ableiten
void EqivaKeyBle::publish_ble_state_(const std::string &s) {
  ble_raw_ = s;
  this->publish_(this->lock_ble_state_sensor_, s);
  if (s == "ESTABLISHED") { ble_fail_.clear(); attempt_open_error_ = false; }
  this->update_ble_status_();
}

void EqivaKeyBle::update_ble_status_() {
  if (this->ble_status_sensor_ == nullptr) return;
  const bool idle = ble_raw_ == "IDLE" || ble_raw_ == "DISCONNECTING" || ble_raw_ == "INIT";
  std::string st;
  if (ble_raw_ == "ESTABLISHED") st = "Verbunden";
  else if (!ble_fail_.empty()) st = idle ? ble_fail_ : ble_fail_ + " – neuer Versuch …";   // nach Fehler: läuft schon der nächste Versuch?
  else if (idle) st = "Idle";
  else st = "Verbindungsaufbau";                      // CONNECTING, DISCOVERED, READY_TO_CONNECT, CONNECTED …
  this->publish_(this->ble_status_sensor_, st);
}

void EqivaKeyBle::cancel_pair() {
  if (pair_pending_ || requestPair) this->pair_restore_("vom Nutzer abgebrochen", true);
  else ESP_LOGI(TAG, "Kein Pairing aktiv");
}

void EqivaKeyBle::conn_fail_(bool not_found) {
  if (!not_found) attempt_open_error_ = true;
  ble_fail_ = not_found ? "Schloss nicht gefunden" : "Verbindungsfehler";
  this->update_ble_status_();
  if (conn_fails_ == 0) {
    const time_t now = ::time(nullptr);
    unreachable_since_ = now > 1600000000 ? now : 0;
  }
  if (conn_fails_ < 255) conn_fails_++;
  if (conn_fails_ >= 2 && !unreachable_logged_) {
    unreachable_logged_ = true;
    ESP_LOGW(TAG, "Schloss nicht erreichbar (%u Versuche) - Batterie und Reichweite prüfen", conn_fails_);
    this->log_event("⚠️ Schloss nicht erreichbar");
  }
}

void EqivaKeyBle::conn_ok_() {
  cnt_connects_++;                       // Zähler Verbindungsaufbauten (seit Batteriewechsel)
  this->publish_counters_();
  this->cnt_save_();
  if (unreachable_logged_) this->log_event("✓ Schloss wieder erreichbar");
  conn_fails_ = 0;
  unreachable_since_ = 0;
  unreachable_logged_ = false;
}

void EqivaKeyBle::pair_restore_(const char *why, bool cancelled) {
  requestPair = false;
  pair_pending_ = false;
  clientState.card_key.clear();
  clientState.remote_session_nonce.clear();
  clear_pending_();
  if (prev_user_key_.length() == 16) {
    clientState.user_key = prev_user_key_;
    clientState.user_id = prev_user_id_;
    if (prev_address_ > 1) this->set_address(prev_address_);
    ESP_LOGW(TAG, "Pairing gescheitert: %s - bisherige Kopplung (User %d) bleibt", why, prev_user_id_);
    this->log_event(cancelled ? "✗ Pairing abgebrochen – bisherige Kopplung bleibt" : "✗ Pairing nicht bestätigt – bisherige Kopplung bleibt");
    this->set_auto_connect(true);
  } else {
    clientState.user_key.clear();
    clientState.user_id = 255;
    ESP_LOGW(TAG, "Pairing gescheitert: %s", why);
    this->log_event(cancelled ? "✗ Pairing abgebrochen" : "✗ Pairing nicht bestätigt");
    this->set_auto_connect(false);
  }
  prev_user_key_.clear();
  this->disconnect();
}

uint32_t EqivaKeyBle::running_app_partition_kb() {
  const esp_partition_t *p = esp_ota_get_running_partition();
  return p != nullptr ? p->size / 1024 : 0;
}

}  // namespace eqiva_key_ble
}  // namespace esphome

#endif
