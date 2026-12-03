#pragma once
// Web-Zugangsschutz zur Laufzeit (ab 3.8.0)
//
// Steht in der YAML unter web_server: auth: das Passwort WEB_ACCESS_RUNTIME_MARKER (so im Kernpaket),
// kommen Benutzer und Passwort aus dem Flash und werden in der Web-App gesetzt. Steht dort ein
// eigenes Passwort (Gerätedatei bis 3.7.0), gilt weiter die YAML und die Laufzeit-Einstellung ist aus.
// Ohne gesetzten Zugang ist die Web-App offen und zeigt nur die Seite "Zugang einrichten".

#include <string>

namespace esphome {
namespace eqiva_key_ble {

static const char *const WEB_ACCESS_RUNTIME_MARKER = "eqiva-runtime-access";

namespace web_access {

void setup();                       // einmal beim Start (nach dem Laden der Einstellungen)
bool yaml_mode();                   // Zugang steht fest in der YAML
bool active();                      // Zugangsschutz aktiv (YAML oder in der Web-App gesetzt)
// Neuen Zugang setzen, Format "benutzer\npasswort". Gibt "" zurück oder eine Fehlermeldung.
std::string set(const std::string &value);
bool reset();                       // gesetzten Zugang löschen (nicht im YAML-Modus); true = gelöscht
std::string status();               // "YAML", "an (Benutzer xyz)" oder "aus"

}  // namespace web_access
}  // namespace eqiva_key_ble
}  // namespace esphome
