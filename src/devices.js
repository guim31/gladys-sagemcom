// -----------------------------------------------------------------------------
// The Gladys devices of the integration (category/type couples of the core
// table, see test/gladys-rules.test.js):
//
//   - the box: firmware version, uptime, Internet available (the WAN link),
//     download and upload rates when the firmware exposes the byte counters
//     of the WAN, and the number of devices online;
//   - one presence sensor per network device the user adds from the
//     Discovery tab (presence-sensor/binary: 1 present, 0 away once the
//     departure delay has passed).
//
// Nothing is controllable as a device feature: the reboot is a scene action
// and a widget button, both off until the user allows it.
//
// Identities (external ids, permanent):
//   - the box: its MAC address (Device/DeviceInfo/MACAddress), else its
//     serial number; never the address typed in the configuration;
//   - a network device: its MAC address.
//
// Every device is published with should_poll: false: the integration reads
// the box on its own timer (src/hub.js).
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';

export const DEVICE_TYPES = Object.freeze({
  BOX: 'box',
  CLIENT: 'client',
});

// Suffixes of the feature external ids: permanent once published.
export const FEATURE_KEYS = Object.freeze({
  FIRMWARE: 'firmware_version',
  UPTIME: 'uptime',
  INTERNET: 'internet',
  DOWNLOAD: 'wan_download',
  UPLOAD: 'wan_upload',
  CONNECTED: 'connected_devices',
  PRESENCE: 'presence',
});

// Feature and device names, in the language chosen in the configuration
// (Gladys does not tell a device integration the user's language). Frozen at
// creation in Gladys.
export const NAMES = {
  en: {
    [FEATURE_KEYS.FIRMWARE]: 'Firmware version',
    [FEATURE_KEYS.UPTIME]: 'Uptime',
    [FEATURE_KEYS.INTERNET]: 'Internet available',
    [FEATURE_KEYS.DOWNLOAD]: 'Download rate',
    [FEATURE_KEYS.UPLOAD]: 'Upload rate',
    [FEATURE_KEYS.CONNECTED]: 'Connected devices',
    [FEATURE_KEYS.PRESENCE]: 'Presence',
    client: (mac) => `Device ${mac}`,
  },
  fr: {
    [FEATURE_KEYS.FIRMWARE]: 'Version du firmware',
    [FEATURE_KEYS.UPTIME]: 'Temps de fonctionnement',
    [FEATURE_KEYS.INTERNET]: 'Internet disponible',
    [FEATURE_KEYS.DOWNLOAD]: 'Débit descendant',
    [FEATURE_KEYS.UPLOAD]: 'Débit montant',
    [FEATURE_KEYS.CONNECTED]: 'Appareils connectés',
    [FEATURE_KEYS.PRESENCE]: 'Présence',
    client: (mac) => `Appareil ${mac}`,
  },
  de: {
    [FEATURE_KEYS.FIRMWARE]: 'Firmware-Version',
    [FEATURE_KEYS.UPTIME]: 'Betriebszeit',
    [FEATURE_KEYS.INTERNET]: 'Internet verfügbar',
    [FEATURE_KEYS.DOWNLOAD]: 'Download-Rate',
    [FEATURE_KEYS.UPLOAD]: 'Upload-Rate',
    [FEATURE_KEYS.CONNECTED]: 'Verbundene Geräte',
    [FEATURE_KEYS.PRESENCE]: 'Anwesenheit',
    client: (mac) => `Gerät ${mac}`,
  },
  es: {
    [FEATURE_KEYS.FIRMWARE]: 'Versión del firmware',
    [FEATURE_KEYS.UPTIME]: 'Tiempo de funcionamiento',
    [FEATURE_KEYS.INTERNET]: 'Internet disponible',
    [FEATURE_KEYS.DOWNLOAD]: 'Velocidad de descarga',
    [FEATURE_KEYS.UPLOAD]: 'Velocidad de subida',
    [FEATURE_KEYS.CONNECTED]: 'Dispositivos conectados',
    [FEATURE_KEYS.PRESENCE]: 'Presencia',
    client: (mac) => `Dispositivo ${mac}`,
  },
};

export const names = (language) => NAMES[language] ?? NAMES.en;

// Display bounds (the core never applies them on write).
const MAX_RATE_MBPS = 100_000;
const MAX_UPTIME_HOURS = 100_000;
const MAX_CLIENTS = 1000;

const sensor = (definition) => ({
  read_only: true,
  has_feedback: false,
  keep_history: true,
  ...definition,
});

const rate = () =>
  sensor({
    category: DEVICE_FEATURE_CATEGORIES.DATARATE,
    type: DEVICE_FEATURE_TYPES.DATARATE.RATE,
    unit: DEVICE_FEATURE_UNITS.MEGABITS_PER_SECOND,
    min: 0,
    max: MAX_RATE_MBPS,
  });

/** A text usable in an external id: lowercase letters, digits and dashes. */
export function slugify(value) {
  return String(value)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export const boxIds = (gladys, boxId) => gladys.externalIds(DEVICE_TYPES.BOX, boxId);
export const clientIds = (gladys, mac) => gladys.externalIds(DEVICE_TYPES.CLIENT, mac);

/**
 * What kind of device an external id is, and its platform id.
 * @returns {{ type: string, id: string }|null}
 */
export function parseDeviceId(gladys, externalId) {
  if (typeof externalId !== 'string') {
    return null;
  }
  for (const type of Object.values(DEVICE_TYPES)) {
    const prefix = gladys.externalIds(type, '').device;
    if (externalId.startsWith(prefix) && externalId.length > prefix.length) {
      return { type, id: externalId.slice(prefix.length) };
    }
  }
  return null;
}

/** "Sagemcom F@st 5670", from the model the box gives. */
export function boxName(box) {
  const model = box?.model;
  if (!model) {
    return 'Sagemcom F@st';
  }
  if (/sagemcom/i.test(model)) {
    return model.slice(0, 60);
  }
  const fast = model.match(/^f(?:@|a)st\s*[-_]?\s*([a-z0-9]+)/i);
  return `Sagemcom ${fast ? `F@st ${fast[1]}` : model}`.slice(0, 60);
}

/**
 * The features of the box device.
 * @param {object} box { id, firmware, hasWan, hasRates, hasHosts }
 */
export function boxFeatures(gladys, box, language) {
  const ids = boxIds(gladys, box.id);
  const n = names(language);
  const feature = (key, definition) => ({
    ...definition,
    name: n[key],
    external_id: ids.feature(key),
  });
  const features = [
    feature(
      FEATURE_KEYS.UPTIME,
      sensor({
        category: DEVICE_FEATURE_CATEGORIES.DURATION,
        type: DEVICE_FEATURE_TYPES.DURATION.INTEGER,
        unit: DEVICE_FEATURE_UNITS.HOURS,
        min: 0,
        max: MAX_UPTIME_HOURS,
        // A counter that only grows: its history says nothing a reboot would not.
        keep_history: false,
      }),
    ),
  ];
  if (box.firmware) {
    features.push(
      feature(
        FEATURE_KEYS.FIRMWARE,
        sensor({
          category: DEVICE_FEATURE_CATEGORIES.TEXT,
          type: DEVICE_FEATURE_TYPES.TEXT.TEXT,
          keep_history: false,
          min: 0,
          max: 0,
        }),
      ),
    );
  }
  if (box.hasWan) {
    features.push(
      feature(
        FEATURE_KEYS.INTERNET,
        sensor({
          category: DEVICE_FEATURE_CATEGORIES.INPUT,
          type: DEVICE_FEATURE_TYPES.SENSOR.BINARY,
          min: 0,
          max: 1,
        }),
      ),
    );
  }
  if (box.hasRates) {
    features.push(feature(FEATURE_KEYS.DOWNLOAD, rate()), feature(FEATURE_KEYS.UPLOAD, rate()));
  }
  if (box.hasHosts) {
    features.push(
      feature(
        FEATURE_KEYS.CONNECTED,
        sensor({
          category: DEVICE_FEATURE_CATEGORIES.COUNTER_SENSOR,
          type: DEVICE_FEATURE_TYPES.SENSOR.INTEGER,
          min: 0,
          max: MAX_CLIENTS,
        }),
      ),
    );
  }
  return features;
}

/** The discovery payload of the box. */
export function buildBoxDevice(gladys, box, language) {
  return {
    name: boxName(box),
    external_id: boxIds(gladys, box.id).device,
    model: box.model ?? undefined,
    should_poll: false,
    params: [
      { name: 'BOX_ADDRESS', value: box.host },
      ...(box.model ? [{ name: 'MODEL', value: box.model }] : []),
    ],
    features: boxFeatures(gladys, box, language),
  };
}

/** The name proposed for a network device: its name in the box, else its MAC. */
export const clientName = (client, language) => client.name ?? names(language).client(client.mac);

/** The discovery payload of a network device. */
export function buildClientDevice(gladys, client, language) {
  const ids = clientIds(gladys, client.mac);
  return {
    name: clientName(client, language).slice(0, 60),
    external_id: ids.device,
    should_poll: false,
    params: [
      { name: 'MAC_ADDRESS', value: client.mac },
      ...(client.ip ? [{ name: 'IP_ADDRESS', value: client.ip }] : []),
    ],
    features: [
      {
        name: names(language)[FEATURE_KEYS.PRESENCE],
        external_id: ids.feature(FEATURE_KEYS.PRESENCE),
        ...sensor({
          category: DEVICE_FEATURE_CATEGORIES.PRESENCE_SENSOR,
          type: DEVICE_FEATURE_TYPES.SENSOR.BINARY,
          min: 0,
          max: 1,
        }),
      },
    ],
  };
}

/** The value of a param of a device received from Gladys. */
export const paramOf = (device, name) =>
  (device?.params ?? []).find((param) => param.name === name)?.value ?? null;
