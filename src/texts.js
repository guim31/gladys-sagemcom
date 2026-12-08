// -----------------------------------------------------------------------------
// Texts the integration sends to Gladys outside the widgets (src/widgets.js):
// connection status, errors, the report of the configuration action, the
// errors of the commands. Four languages, the four of the Gladys interface;
// German says "du", Spanish "usted". test/i18n.test.js checks every table.
// Brand and protocol names (Sagemcom, F@st, JSON-req) stay as is.
// -----------------------------------------------------------------------------

import { ERROR_KINDS } from './sagemcom/errors.js';

/**
 * An action failure: Gladys shows the thrown message in red, the returned one
 * in green. The message is the multi-language object.
 */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

export const INIT_FAILED = {
  en: 'Initialization failed, check the integration logs.',
  fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
  de: 'Initialisierung fehlgeschlagen, sieh dir die Protokolle der Integration an.',
  es: 'La inicialización ha fallado, consulte los registros de la integración.',
};

export const CONNECTION_TEXT = {
  noHost: {
    en: 'Enter the address of your Sagemcom box in the configuration.',
    fr: "Saisissez l'adresse de votre box Sagemcom dans la configuration.",
    de: 'Gib die Adresse deiner Sagemcom-Box in der Konfiguration ein.',
    es: 'Introduzca la dirección de su router Sagemcom en la configuración.',
  },
  invalidHost: {
    en: 'Address not understood (local address of the box), e.g. 192.168.1.1',
    fr: 'Adresse incomprise (adresse locale de la box), ex. 192.168.1.1',
    de: 'Adresse nicht verstanden (lokale Adresse der Box), z. B. 192.168.1.1',
    es: 'Dirección no válida (dirección local del router), p. ej. 192.168.1.1',
  },
  noUser: {
    en: 'Enter the user name and the password of the web interface of the box in the configuration.',
    fr: "Saisissez le nom d'utilisateur et le mot de passe de l'interface web de la box dans la configuration.",
    de: 'Gib den Benutzernamen und das Passwort der Weboberfläche der Box in der Konfiguration ein.',
    es: 'Introduzca el nombre de usuario y la contraseña de la interfaz web del router en la configuración.',
  },
  connecting: {
    en: 'Connecting to the box…',
    fr: 'Connexion à la box…',
    de: 'Verbindung zur Box…',
    es: 'Conectando con el router…',
  },
};

// One short explanation per error kind (src/sagemcom/errors.js).
export const ERROR_TEXT = {
  [ERROR_KINDS.UNREACHABLE]: {
    en: 'the box does not answer at this address',
    fr: 'la box ne répond pas à cette adresse',
    de: 'die Box antwortet unter dieser Adresse nicht',
    es: 'el router no responde en esta dirección',
  },
  [ERROR_KINDS.NOT_SAGEMCOM]: {
    en: 'no Sagemcom JSON-req interface here (other device, or REST-only firmware)',
    fr: "pas d'interface JSON-req Sagemcom ici (autre appareil ou firmware REST seul)",
    de: 'keine Sagemcom-JSON-req-Schnittstelle hier (anderes Gerät oder reine REST-Firmware)',
    es: 'no hay interfaz JSON-req de Sagemcom aquí (otro equipo o firmware solo REST)',
  },
  [ERROR_KINDS.AUTH]: {
    en: 'user name or password refused by the box',
    fr: "nom d'utilisateur ou mot de passe refusé par la box",
    de: 'Benutzername oder Passwort von der Box abgelehnt',
    es: 'nombre de usuario o contraseña rechazados por el router',
  },
  [ERROR_KINDS.LOCKED]: {
    en: 'too many failed logins: the box refuses logins for a while',
    fr: 'trop de connexions échouées : la box refuse les connexions un moment',
    de: 'zu viele fehlgeschlagene Anmeldungen: Die Box sperrt sie eine Weile',
    es: 'demasiados inicios de sesión fallidos: el router los bloquea un tiempo',
  },
  [ERROR_KINDS.SESSIONS]: {
    en: 'every session of the box is taken: log out of its web interface',
    fr: 'toutes les sessions de la box sont prises : déconnectez-vous de son interface web',
    de: 'alle Sitzungen der Box sind belegt: Melde dich von ihrer Weboberfläche ab',
    es: 'todas las sesiones del router están ocupadas: cierre la sesión de su interfaz web',
  },
  [ERROR_KINDS.PERMISSION]: {
    en: 'refused by the box: this user lacks the right',
    fr: "refusé par la box : cet utilisateur n'a pas le droit",
    de: 'von der Box abgelehnt: Diesem Benutzer fehlt das Recht',
    es: 'rechazado por el router: este usuario no tiene el permiso',
  },
  [ERROR_KINDS.PROTOCOL]: {
    en: 'unexpected answer from the box, see the logs',
    fr: 'réponse inattendue de la box, voir les logs',
    de: 'unerwartete Antwort der Box, sieh in den Protokollen nach',
    es: 'respuesta inesperada del router, consulte los registros',
  },
};

// The "Test the connection" report.
export const REPORT_TEXT = {
  en: {
    connected: (name, firmware, method) =>
      `Connected to ${name} (firmware ${firmware}, ${method} hashing).`,
    internetOn: (link) => `Internet: available (${link}).`,
    internetOff: (link) => `Internet: unavailable (${link}).`,
    noWan: 'Internet: no WAN link found in the data of the box.',
    rates: 'Rates: available.',
    noRates: 'Rates: the box does not expose the WAN counters.',
    hosts: (online, total) => `Devices: ${online} online, ${total} known by the box.`,
    noHosts: 'Devices: host table not readable.',
    rebootOn: 'Reboot allowed.',
    rebootOff: 'Reboot not allowed (read only).',
  },
  fr: {
    connected: (name, firmware, method) =>
      `Connecté à ${name} (firmware ${firmware}, hachage ${method}).`,
    internetOn: (link) => `Internet : disponible (${link}).`,
    internetOff: (link) => `Internet : indisponible (${link}).`,
    noWan: 'Internet : aucun lien WAN trouvé dans les données de la box.',
    rates: 'Débits : disponibles.',
    noRates: "Débits : la box n'expose pas les compteurs du WAN.",
    hosts: (online, total) => `Appareils : ${online} en ligne, ${total} connus de la box.`,
    noHosts: 'Appareils : table des hôtes illisible.',
    rebootOn: 'Redémarrage autorisé.',
    rebootOff: 'Redémarrage non autorisé (lecture seule).',
  },
  de: {
    connected: (name, firmware, method) =>
      `Verbunden mit ${name} (Firmware ${firmware}, ${method}-Hash).`,
    internetOn: (link) => `Internet: verfügbar (${link}).`,
    internetOff: (link) => `Internet: nicht verfügbar (${link}).`,
    noWan: 'Internet: keine WAN-Verbindung in den Daten der Box gefunden.',
    rates: 'Datenraten: verfügbar.',
    noRates: 'Datenraten: Die Box stellt die WAN-Zähler nicht bereit.',
    hosts: (online, total) => `Geräte: ${online} online, ${total} der Box bekannt.`,
    noHosts: 'Geräte: Host-Tabelle nicht lesbar.',
    rebootOn: 'Neustart erlaubt.',
    rebootOff: 'Neustart nicht erlaubt (nur lesen).',
  },
  es: {
    connected: (name, firmware, method) =>
      `Conectado a ${name} (firmware ${firmware}, hash ${method}).`,
    internetOn: (link) => `Internet: disponible (${link}).`,
    internetOff: (link) => `Internet: no disponible (${link}).`,
    noWan: 'Internet: no se ha encontrado ningún enlace WAN en los datos del router.',
    rates: 'Velocidades: disponibles.',
    noRates: 'Velocidades: el router no expone los contadores del WAN.',
    hosts: (online, total) => `Dispositivos: ${online} en línea, ${total} conocidos por el router.`,
    noHosts: 'Dispositivos: tabla de hosts no legible.',
    rebootOn: 'Reinicio permitido.',
    rebootOff: 'Reinicio no permitido (solo lectura).',
  },
};

// Errors of the commands (scene action and widget button), shown in Gladys.
export const ACTION_TEXT = {
  rebootDisabled: {
    en: 'Reboot is not allowed: tick "Allow the reboot" in the configuration.',
    fr: 'Le redémarrage est interdit : cochez « Autoriser le redémarrage » dans la configuration.',
    de: 'Neustart ist nicht erlaubt: Aktiviere „Neustart erlauben“ in der Konfiguration.',
    es: 'El reinicio no está permitido: marque «Permitir el reinicio» en la configuración.',
  },
};

export const LANGUAGE_FALLBACK = 'en';

/** The error text of a kind, as a sentence. */
export const errorMessage = (kind) => {
  const table = ERROR_TEXT[kind] ?? ERROR_TEXT[ERROR_KINDS.PROTOCOL];
  return Object.fromEntries(
    Object.entries(table).map(([language, text]) => [
      language,
      `${text.charAt(0).toUpperCase()}${text.slice(1)}.`,
    ]),
  );
};

export const pick = (table, language) => table?.[language] ?? table?.[LANGUAGE_FALLBACK] ?? '';
