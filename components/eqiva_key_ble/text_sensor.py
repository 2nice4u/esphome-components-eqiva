import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import text_sensor
from esphome.const import (
    ENTITY_CATEGORY_NONE,
    ENTITY_CATEGORY_DIAGNOSTIC,
    ICON_BATTERY,
    ICON_SIGNAL_DISTANCE_VARIANT,
)
from . import CONF_EQIVA_KEY_BLE_ID, EqivaKeyBle

DEPENDENCIES = ["eqiva_key_ble"]

CONF_LOCK_BLE_STATE = "lock_ble_state"
CONF_LOW_BATTERY = "low_battery"
CONF_LOCK_STATUS = "lock_status"
CONF_USER_KEY = "user_key"
CONF_USER_ID = "user_id"
CONF_MAC_ADDRESS = "mac_address"
CONF_EVENTS = "events"
CONF_REACTION_LIST = "reaction_list"
CONF_BLE_STATUS = "ble_status"
CONF_LAST_STATUS = "last_status"
CONF_BATTERY_INFO = "battery_info"
CONF_BATTERY_HIST1 = "battery_hist1"
CONF_BATTERY_HIST2 = "battery_hist2"

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(CONF_EQIVA_KEY_BLE_ID): cv.use_id(EqivaKeyBle),
        cv.Optional(CONF_LOCK_BLE_STATE): text_sensor.text_sensor_schema(
            entity_category=ENTITY_CATEGORY_NONE,
        ),
        cv.Optional(CONF_LOW_BATTERY): text_sensor.text_sensor_schema(
            icon=ICON_BATTERY,
            entity_category=ENTITY_CATEGORY_NONE,
        ),
        cv.Optional(CONF_LOCK_STATUS): text_sensor.text_sensor_schema(
            entity_category=ENTITY_CATEGORY_NONE,
        ),
        cv.Optional(CONF_USER_KEY): text_sensor.text_sensor_schema(
            entity_category=ENTITY_CATEGORY_NONE,
        ),
        cv.Optional(CONF_USER_ID): text_sensor.text_sensor_schema(
            entity_category=ENTITY_CATEGORY_NONE,
        ),
        cv.Optional(CONF_MAC_ADDRESS): text_sensor.text_sensor_schema(
            entity_category=ENTITY_CATEGORY_NONE,
        ),
        # Letzte 10 Ereignisse (wer hat wann auf-/zugeschlossen, von Hand, Klingel, Sabotage)
        cv.Optional(CONF_EVENTS): text_sensor.text_sensor_schema(
            icon="mdi:history",
            entity_category=ENTITY_CATEGORY_NONE,
        ),
        # Bluetooth-Status in Worten: Verbunden, Verbindungsaufbau, Idle, Schloss nicht gefunden, Verbindungsfehler
        cv.Optional(CONF_BLE_STATUS): text_sensor.text_sensor_schema(
            icon="mdi:bluetooth",
            entity_category=ENTITY_CATEGORY_NONE,
        ),
        # Zeitpunkt der letzten Statusmeldung (ISO 8601) – wie aktuell ist der angezeigte Zustand
        cv.Optional(CONF_LAST_STATUS): text_sensor.text_sensor_schema(
            icon="mdi:clock-check-outline",
            entity_category=ENTITY_CATEGORY_DIAGNOSTIC,
        ),
        # Batteriesatz: eingelegt seit, Zähler, Notiz (für die App)
        cv.Optional(CONF_BATTERY_INFO): text_sensor.text_sensor_schema(
            icon="mdi:battery-sync",
            entity_category=ENTITY_CATEGORY_DIAGNOSTIC,
        ),
        # Verlauf der letzten 10 Wechsel, je 5 pro Sensor (Zustand von HA höchstens 255 Zeichen). Nur für die App.
        cv.Optional(CONF_BATTERY_HIST1): text_sensor.text_sensor_schema(
            icon="mdi:battery-clock",
            entity_category=ENTITY_CATEGORY_DIAGNOSTIC,
        ),
        cv.Optional(CONF_BATTERY_HIST2): text_sensor.text_sensor_schema(
            icon="mdi:battery-clock",
            entity_category=ENTITY_CATEGORY_DIAGNOSTIC,
        ),
        # Reaktionszeiten der letzten 10 Bedienungen (Aktion|Sekunden|Quelle, mit "; " getrennt)
        cv.Optional(CONF_REACTION_LIST): text_sensor.text_sensor_schema(
            icon="mdi:timer-outline",
            entity_category=ENTITY_CATEGORY_NONE,
        ),
    }
)


async def to_code(config):
    hub = await cg.get_variable(config[CONF_EQIVA_KEY_BLE_ID])

    for key in [
        CONF_LOCK_BLE_STATE,
        CONF_LOW_BATTERY,
        CONF_LOCK_STATUS,
        CONF_USER_KEY,
        CONF_USER_ID,
        CONF_MAC_ADDRESS,
        CONF_EVENTS,
        CONF_REACTION_LIST,
        CONF_BLE_STATUS,
        CONF_LAST_STATUS,
        CONF_BATTERY_INFO,
        CONF_BATTERY_HIST1,
        CONF_BATTERY_HIST2,
    ]:
        if key not in config:
            continue
        conf = config[key]
        sens = await text_sensor.new_text_sensor(conf)
        cg.add(getattr(hub, f"set_{key}_sensor")(sens))
