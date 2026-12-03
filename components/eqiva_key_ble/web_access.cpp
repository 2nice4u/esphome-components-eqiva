#include "web_access.h"
#include "esphome/core/defines.h"
#include "esphome/core/log.h"
#include "esphome/core/preferences.h"
#include <cstring>

#ifdef USE_WEBSERVER_AUTH
#include "esphome/components/web_server_base/web_server_base.h"
#endif

namespace esphome {
namespace eqiva_key_ble {
namespace web_access {

static const char *const TAG = "eqiva_web_access";
static const uint32_t WEB_ACCESS_KEY = 0xE91A3801;   // Benutzer + Passwort (Version 1)

struct Stored {
  uint8_t ver;
  char user[33];
  char pass[65];
} __attribute__((packed));

static ESPPreferenceObject pref_;
static Stored cur_{};
static bool yaml_ = false;
static bool ready_ = false;
static char empty_[1] = "";

#ifdef USE_WEBSERVER_AUTH
// WebServerBase hält die Zugangsdaten nur als Zeiger (credentials_ ist protected, die Klasse final).
// Lesender Zugriff über die explizite Template-Instanziierung (dort gilt die Zugriffsprüfung nicht).
using CredPtr = web_server_base::internal::Credentials web_server_base::WebServerBase::*;
struct CredTag {
  friend CredPtr cred_member(CredTag);
};
template<CredPtr M> struct CredRob {
  friend CredPtr cred_member(CredTag) { return M; }
};
template struct CredRob<&web_server_base::WebServerBase::credentials_>;

static web_server_base::internal::Credentials *creds_() {
  if (web_server_base::global_web_server_base == nullptr) return nullptr;
  return &(web_server_base::global_web_server_base->*cred_member(CredTag{}));
}
#endif

// Zugangsdaten an den Webserver geben (Zeiger auf die statischen Puffer, wirken sofort)
static void apply_() {
#if defined(USE_WEBSERVER_AUTH) && (defined(USE_ESP32) || defined(USE_WEBSERVER_AUTH_DIGEST))
  if (yaml_) return;
  auto *c = creds_();
  if (c == nullptr) return;
  if (cur_.user[0] != 0 && cur_.pass[0] != 0) {
    c->username = cur_.user;
    c->password = cur_.pass;
  } else {
    c->username = empty_;   // leerer Benutzer = keine Anmeldung nötig (Einrichtungsseite)
    c->password = empty_;
  }
#endif
}

void setup() {
  if (ready_) return;
  ready_ = true;
#if defined(USE_WEBSERVER_AUTH) && (defined(USE_ESP32) || defined(USE_WEBSERVER_AUTH_DIGEST))
  auto *c = creds_();
  yaml_ = c != nullptr && c->password != nullptr && strcmp(c->password, WEB_ACCESS_RUNTIME_MARKER) != 0;
#else
  yaml_ = false;
#endif
  pref_ = global_preferences->make_preference<Stored>(WEB_ACCESS_KEY);
  Stored s{};
  if (pref_.load(&s) && s.ver == 1) {
    s.user[sizeof(s.user) - 1] = 0;
    s.pass[sizeof(s.pass) - 1] = 0;
    cur_ = s;
  }
  apply_();
  if (yaml_) ESP_LOGI(TAG, "Web-Zugang aus der YAML (Laufzeit-Einstellung aus)");
  else if (active()) ESP_LOGI(TAG, "Web-Zugang aktiv (Benutzer %s)", cur_.user);
  else ESP_LOGW(TAG, "Kein Web-Zugang eingerichtet – Web-App zeigt die Seite \"Zugang einrichten\", Pairing gesperrt");
}

bool yaml_mode() { return yaml_; }

bool active() {
#ifdef USE_WEBSERVER_AUTH
  return yaml_ || (cur_.user[0] != 0 && cur_.pass[0] != 0);
#else
  return false;
#endif
}

static bool user_ok_(const std::string &u) {
  if (u.empty() || u.size() > 32) return false;
  for (char ch : u)
    if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '.' || ch == '_' ||
          ch == '-'))
      return false;
  return true;
}

static bool pass_ok_(const std::string &p) {
  if (p.size() < 8 || p.size() > 64) return false;
  for (char ch : p)
    if (ch < 0x20 || ch > 0x7E || ch == '"' || ch == '\\') return false;
  return true;
}

std::string set(const std::string &value) {
#ifndef USE_WEBSERVER_AUTH
  return "Firmware ohne Zugangsschutz gebaut (web_server: auth fehlt)";
#else
  if (yaml_) return "Zugang steht fest in der YAML – dort ändern";
  const size_t nl = value.find('\n');
  if (nl == std::string::npos) return "Format: Benutzer und Passwort";
  const std::string u = value.substr(0, nl), p = value.substr(nl + 1);
  if (!user_ok_(u)) return "Benutzername: 1–32 Zeichen, nur Buchstaben, Ziffern, . _ -";
  if (!pass_ok_(p)) return "Passwort: 8–64 Zeichen, ohne Anführungszeichen und Backslash";
  Stored s{};
  s.ver = 1;
  strncpy(s.user, u.c_str(), sizeof(s.user) - 1);
  strncpy(s.pass, p.c_str(), sizeof(s.pass) - 1);
  cur_ = s;
  pref_.save(&cur_);
  global_preferences->sync();
  apply_();
  ESP_LOGI(TAG, "Web-Zugang gesetzt (Benutzer %s)", cur_.user);
  return "";
#endif
}

bool reset() {
  if (yaml_) {
    ESP_LOGW(TAG, "Web-Zugang steht in der YAML – Zurücksetzen nicht möglich");
    return false;
  }
  memset(&cur_, 0, sizeof(cur_));
  cur_.ver = 1;
  pref_.save(&cur_);
  global_preferences->sync();
  apply_();
  ESP_LOGW(TAG, "Web-Zugang zurückgesetzt – Web-App zeigt die Seite \"Zugang einrichten\"");
  return true;
}

std::string status() {
#ifndef USE_WEBSERVER_AUTH
  return "aus (ohne Zugangsschutz gebaut)";
#else
  if (yaml_) return "YAML";
  if (active()) return std::string("an (Benutzer ") + cur_.user + ")";
  return "aus";
#endif
}

}  // namespace web_access
}  // namespace eqiva_key_ble
}  // namespace esphome
