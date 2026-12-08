// -----------------------------------------------------------------------------
// Dashboard widgets (manifest `widgets`, Gladys 5.1+):
//
//   - `box`: the state of Internet, the rates of the WAN when the box exposes
//     them, the devices online, the uptime and the firmware; a Reboot button
//     with confirmation when the reboot is allowed. Every block but the
//     state of Internet has a setting to hide it;
//   - `presence`: the devices followed as presence sensors, present first,
//     with the names given in Gladys.
//
// Every figure is sent as a value, not bound to a device feature: the widgets
// work before the devices are added to Gladys. Budget of the core: 8
// components, 2 texts, a status list of 10 rows. (Adapted from
// guim31/gladys-keenetic.)
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { DEVICE_TYPES, boxName, parseDeviceId } from './devices.js';
import { WIDGET_KEYS } from './hub.js';
import { ERROR_KINDS } from './sagemcom/errors.js';
import { normalizeMac } from './sagemcom/model.js';
import { CONNECTION_TEXT, ERROR_TEXT, pick } from './texts.js';

// Action keys of the buttons: permanent once published.
export const ACTIONS = Object.freeze({
  REBOOT: 'reboot',
});
const MAX_ROWS = 10;

export const TEXT = {
  noHost: {
    en: 'Enter the address of your Sagemcom box in the configuration of the integration.',
    fr: "Saisissez l'adresse de votre box Sagemcom dans la configuration de l'intégration.",
    de: 'Gib die Adresse deiner Sagemcom-Box in der Konfiguration der Integration ein.',
    es: 'Introduzca la dirección de su router Sagemcom en la configuración de la integración.',
  },
  waiting: {
    en: 'Waiting for the first reading of the box…',
    fr: 'En attente de la première lecture de la box…',
    de: 'Warte auf die erste Abfrage der Box…',
    es: 'Esperando la primera lectura del router…',
  },
  noClient: {
    en: 'No device followed: add them from the Discovery tab of the integration.',
    fr: "Aucun appareil suivi : ajoutez-les depuis l'onglet Découverte de l'intégration.",
    de: 'Kein Gerät verfolgt: Füge sie im Tab „Entdecken“ der Integration hinzu.',
    es: 'Ningún dispositivo seguido: añádalos desde la pestaña Descubrir de la integración.',
  },
  nobody: {
    en: 'No followed device is present.',
    fr: "Aucun appareil suivi n'est présent.",
    de: 'Kein verfolgtes Gerät ist anwesend.',
    es: 'Ningún dispositivo seguido está presente.',
  },
  more: {
    en: 'more devices',
    fr: 'autres appareils',
    de: 'weitere Geräte',
    es: 'dispositivos más',
  },
  download: { en: 'Download', fr: 'Descendant', de: 'Download', es: 'Descarga' },
  upload: { en: 'Upload', fr: 'Montant', de: 'Upload', es: 'Subida' },
  devices: { en: 'Devices', fr: 'Appareils', de: 'Geräte', es: 'Dispositivos' },
  present: { en: 'Present', fr: 'Présents', de: 'Anwesend', es: 'Presentes' },
  internet: { en: 'Internet', fr: 'Internet', de: 'Internet', es: 'Internet' },
  uptime: { en: 'Uptime', fr: 'Allumée depuis', de: 'Betriebszeit', es: 'Encendido desde hace' },
  firmware: { en: 'Firmware', fr: 'Firmware', de: 'Firmware', es: 'Firmware' },
  available: { en: 'Available', fr: 'Disponible', de: 'Verfügbar', es: 'Disponible' },
  unavailable: { en: 'Unavailable', fr: 'Coupé', de: 'Getrennt', es: 'Cortado' },
  unreachable: { en: 'Unreachable', fr: 'Injoignable', de: 'Nicht erreichbar', es: 'Inaccesible' },
  error: { en: 'Error', fr: 'Erreur', de: 'Fehler', es: 'Error' },
  isPresent: { en: 'Present', fr: 'Présent', de: 'Anwesend', es: 'Presente' },
  isAway: { en: 'Away', fr: 'Absent', de: 'Abwesend', es: 'Ausente' },
  unknown: { en: 'Unknown', fr: 'Inconnu', de: 'Unbekannt', es: 'Desconocido' },
  reboot: { en: 'Reboot', fr: 'Redémarrer', de: 'Neu starten', es: 'Reiniciar' },
};

// Short time units, for "Away · 2 h" and the uptime.
const UNITS = {
  en: { m: 'min', h: 'h', d: 'd' },
  fr: { m: 'min', h: 'h', d: 'j' },
  de: { m: 'min', h: 'h', d: 'T' },
  es: { m: 'min', h: 'h', d: 'd' },
};

// Toasts after a tap (≤ 200 characters).
export const DONE_TEXT = {
  en: { reboot: 'The box is restarting: the network is back in a few minutes.' },
  fr: { reboot: 'La box redémarre : le réseau revient dans quelques minutes.' },
  de: { reboot: 'Die Box startet neu: Das Netzwerk ist in ein paar Minuten zurück.' },
  es: { reboot: 'El router se está reiniciando: la red vuelve en unos minutos.' },
};

const t = (table, language) => pick(table, language);
export const fit = (value, max) =>
  value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;

/** "2 h", "3 j 4 h", "12 min". */
export function shortDuration(seconds, language) {
  const units = UNITS[language] ?? UNITS.en;
  const minutes = Math.max(0, Math.floor(seconds / 60));
  if (minutes < 60) {
    return `${minutes} ${units.m}`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} ${units.h}`;
  }
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? `${days} ${units.d} ${rest} ${units.h}` : `${days} ${units.d}`;
}

const rate = (value) => (value === null || value === undefined ? '–' : value.toFixed(1));
const shown = (value) => value !== false && value !== 'false';

function message(table, language, ttl = 300) {
  return {
    ttl_seconds: ttl,
    components: [{ type: 'text', variant: 'body', text: t(table, language) }],
  };
}

const ttlOf = (hub) => Math.max(10, Math.min(3600, Math.round(hub.config.pollIntervalMs / 1000)));

/** The text of a configuration that cannot work yet, or null. */
function notConfigured(hub) {
  if (!hub.config.host) {
    return hub.config.invalidHost ? CONNECTION_TEXT.invalidHost : TEXT.noHost;
  }
  if (!hub.config.username) {
    return CONNECTION_TEXT.noUser;
  }
  return null;
}

// --- box ---------------------------------------------------------------------------

async function getBox(hub, { settings = {}, language = 'en' }) {
  const missing = notConfigured(hub);
  if (missing) {
    return message(missing, language);
  }
  if (!hub.box || hub.snapshot.reachable === null) {
    return message(TEXT.waiting, language, 30);
  }
  if (!hub.snapshot.reachable) {
    const kind = hub.snapshot.error?.kind ?? ERROR_KINDS.UNREACHABLE;
    return {
      ttl_seconds: ttlOf(hub),
      components: [
        { type: 'text', variant: 'body', text: fit(pick(ERROR_TEXT[kind], language), 300) },
        {
          type: 'status',
          items: [
            {
              label: fit(boxName(hub.box), 40),
              icon: 'alert-triangle',
              value: t(kind === ERROR_KINDS.UNREACHABLE ? TEXT.unreachable : TEXT.error, language),
              color: WIDGET_COLORS.DANGER,
            },
          ],
        },
      ],
    };
  }

  const components = [];
  const { wan, hosts, uptimeSeconds } = hub.snapshot;
  if (wan && hub.box.hasRates && shown(settings.show_rates)) {
    components.push(
      {
        type: 'value',
        value: rate(wan.download),
        unit: 'Mbit/s',
        label: t(TEXT.download, language),
        icon: 'arrow-down',
        color: WIDGET_COLORS.PRIMARY,
      },
      {
        type: 'value',
        value: rate(wan.upload),
        unit: 'Mbit/s',
        label: t(TEXT.upload, language),
        icon: 'arrow-up',
        color: WIDGET_COLORS.INFO,
      },
    );
  }
  if (hosts && shown(settings.show_devices)) {
    components.push({
      type: 'value',
      value: hosts.online,
      label: t(TEXT.devices, language),
      icon: 'monitor',
    });
  }

  const items = [];
  if (wan) {
    items.push({
      label: t(TEXT.internet, language),
      icon: wan.up ? 'globe' : 'x-circle',
      value: t(wan.up ? TEXT.available : TEXT.unavailable, language),
      color: wan.up ? WIDGET_COLORS.SUCCESS : WIDGET_COLORS.DANGER,
    });
  }
  const details = shown(settings.show_details);
  if (uptimeSeconds !== null && details) {
    items.push({
      label: t(TEXT.uptime, language),
      icon: 'clock',
      value: shortDuration(uptimeSeconds, language),
      color: WIDGET_COLORS.NEUTRAL,
    });
  }
  if (hub.box.firmware && details) {
    items.push({
      label: t(TEXT.firmware, language),
      icon: 'package',
      value: fit(hub.box.firmware, 40),
      color: WIDGET_COLORS.NEUTRAL,
    });
  }
  if (items.length) {
    components.push({ type: 'status', items });
  }
  if (hub.config.allowReboot && shown(settings.show_reboot)) {
    components.push({
      type: 'button',
      label: t(TEXT.reboot, language),
      icon: 'refresh-cw',
      style: 'danger',
      action: { key: ACTIONS.REBOOT, confirm: true },
    });
  }
  return { ttl_seconds: ttlOf(hub), components };
}

const toasts = (key) =>
  Object.fromEntries(Object.entries(DONE_TEXT).map(([language, table]) => [language, table[key]]));

async function actBox(hub, { actionKey }) {
  if (actionKey === ACTIONS.REBOOT) {
    await hub.reboot();
    return { message: toasts('reboot') };
  }
  throw new Error(`Unknown action ${actionKey}`);
}

// --- presence ----------------------------------------------------------------------

/** The followed devices, with their Gladys name and their presence. */
export function presenceRows(hub) {
  const now = hub.now();
  return hub
    .createdDevices(DEVICE_TYPES.CLIENT)
    .map((device) => {
      const mac = normalizeMac(parseDeviceId(hub.gladys, device.external_id).id);
      const record = mac ? hub.presence.get(mac) : null;
      return {
        name: device.name || mac || '?',
        present: record?.present ?? null,
        // Away since it was last seen (nothing when never seen since the start).
        since: record?.present === 0 ? (record.lastSeen ?? null) : null,
        now,
      };
    })
    .sort(
      (a, b) =>
        (b.present === 1) - (a.present === 1) ||
        (b.present === 0) - (a.present === 0) ||
        a.name.localeCompare(b.name),
    );
}

async function getPresence(hub, { settings = {}, language = 'en' }) {
  const missing = notConfigured(hub);
  if (missing) {
    return message(missing, language);
  }
  const all = presenceRows(hub);
  if (all.length === 0) {
    return message(TEXT.noClient, language);
  }
  const rows = settings.show === 'present' ? all.filter((row) => row.present === 1) : all;
  const presentCount = all.filter((row) => row.present === 1).length;
  const components = [
    {
      type: 'value',
      value: presentCount,
      unit: `/ ${all.length}`.slice(0, 6),
      label: t(TEXT.present, language),
      icon: 'users',
      color: presentCount ? WIDGET_COLORS.SUCCESS : WIDGET_COLORS.NEUTRAL,
    },
  ];
  if (hub.snapshot.reachable === false) {
    components.push({
      type: 'text',
      variant: 'caption',
      text: fit(
        `${t(TEXT.unreachable, language)} · ${hub.box ? boxName(hub.box) : hub.config.host}`,
        80,
      ),
    });
  }
  if (rows.length === 0) {
    components.push({ type: 'text', variant: 'body', text: t(TEXT.nobody, language) });
    return { ttl_seconds: 60, components };
  }
  components.push({
    type: 'status',
    items: rows.slice(0, MAX_ROWS).map((row) => {
      if (row.present === 1) {
        return {
          label: fit(row.name, 40),
          icon: 'user-check',
          value: t(TEXT.isPresent, language),
          color: WIDGET_COLORS.SUCCESS,
        };
      }
      if (row.present === 0) {
        const ago = row.since ? ` · ${shortDuration((row.now - row.since) / 1000, language)}` : '';
        return {
          label: fit(row.name, 40),
          icon: 'user-x',
          value: fit(`${t(TEXT.isAway, language)}${ago}`, 40),
          color: WIDGET_COLORS.NEUTRAL,
        };
      }
      return {
        label: fit(row.name, 40),
        icon: 'help-circle',
        value: t(TEXT.unknown, language),
        color: WIDGET_COLORS.NEUTRAL,
      };
    }),
  });
  const texts = components.filter((component) => component.type === 'text').length;
  if (rows.length > MAX_ROWS && texts < 2) {
    components.push({
      type: 'text',
      variant: 'caption',
      text: `+${rows.length - MAX_ROWS} ${t(TEXT.more, language)}`,
    });
  }
  return { ttl_seconds: 60, components };
}

async function actPresence(_hub, { actionKey }) {
  throw new Error(`Unknown action ${actionKey}`);
}

export const WIDGETS = {
  [WIDGET_KEYS.BOX]: { get: getBox, action: actBox },
  [WIDGET_KEYS.PRESENCE]: { get: getPresence, action: actPresence },
};
