# Sagemcom F@st

Verfolge deine **Sagemcom-F@st**-Box in Gladys Assistant: wer zu Hause ist, den Zustand deiner
Internetverbindung und ihre Datenraten, Modell und Firmware der Box und einen Neustart, wenn du ihn
erlaubst. Alles bleibt in deinem lokalen Netz: Die Integration spricht mit der Box über JSON-req, die
API ihrer Weboberfläche, ohne Cloud.

Ohne die Hardware entwickelt: Rückmeldungen willkommen, in
[den Issues des Projekts](https://github.com/guim31/gladys-sagemcom/issues). Diese Integration ist
nicht mit Sagemcom verbunden.

## Überblick

- **Anwesenheit**: Jedes Gerät, das du wählst (ein Handy, ein Laptop, ein NAS am Kabel), wird ein
  Anwesenheitssensor, anwesend, solange die Box es online sieht, im WLAN oder am Kabel.
- **Box**: Modell, Firmware-Version, Betriebszeit, Anzahl der Geräte online.
- **Internet**: ob die WAN-Verbindung der Box steht (PPPoE für Glasfaser und DSL, IP für Kabel und
  DHCP), mit Download- und Upload-Rate, wenn die Firmware die WAN-Zähler bereitstellt.
- **Szenen**: ein verfolgtes Gerät ist angekommen oder gegangen, Internet ausgefallen und
  wiederhergestellt.
- **Neustart, standardmäßig aus**: aus einer Szene oder aus dem Widget.
- **Widgets**: die Box und die Geräte zu Hause.

Sagemcom baut die Boxen vieler Anbieter (Vodafone, Bell, Optus, Orange Polen, TalkTalk, Telekom…).
Die **Box SFR** und die **Bbox** haben ihre eigene API und eigene Integrationen (`gladys-sfr-box`,
`gladys-bbox`); ein **Keenetic** oder eine **FRITZ!Box** auch. Diese Integration deckt die
generischen Sagemcom-Firmwares ab, die die Home-Assistant-Integration „Sagemcom F@st“ unterstützt.

## Voraussetzungen

- Eine Sagemcom-F@st-Box, deren Weboberfläche die JSON-req-API (`/cgi/json-req`) nutzt: F@st 5280,
  5366, 5370, 5655, 5670, 5866, 3864, 3896 und viele mehr. Die neuesten Firmwares, die nur die
  REST-API (`/api/v1`) anbieten, werden noch nicht unterstützt.
- Benutzername und Passwort der Weboberfläche der Box.
- Gladys Assistant 5.1 oder neuer, im selben lokalen Netz wie die Box.

### Benutzer und Passwort finden

Der Benutzer ist oft `admin`, manchmal `guest` oder der auf dem Aufkleber unter der Box, mit dem
Passwort der Weboberfläche (nicht dem WLAN-Schlüssel, außer dein Anbieter nutzt denselben). Öffne
`http://192.168.1.1` (oder die Adresse deiner Box) im Browser und melde dich an: Derselbe Benutzer
und dasselbe Passwort kommen in Gladys. Manche Anbieter geben einen Benutzer, der nur lesen darf: Das
Lesen klappt, der Neustart wird abgelehnt.

## Konfiguration

- **Adresse der Box**: die lokale Adresse der Box, z. B. `192.168.1.1`, bei Bedarf mit `:Port`.
  Beginne mit `https://`, wenn die Box nur über HTTPS antwortet (ihr selbstsigniertes Zertifikat wird
  akzeptiert).
- **Benutzername** und **Passwort**: die der Weboberfläche.
- **Passwort-Hash**: **Automatisch** versucht MD5, dann SHA-512, und behält den, der klappt. Eine Box
  mit SHA-512 meldet dann beim Start der Integration eine fehlgeschlagene Anmeldung: Wähle
  **SHA-512** (oder **MD5**) von Hand, um das zu vermeiden. „Verbindung testen“ zeigt, welcher genutzt
  wird.
- **Aktualisierungsintervall**: 15 Sekunden bis 2 Minuten (standardmäßig 30 Sekunden). Eine Anfrage
  pro Abfrage.
- **Abwesenheitsverzögerung (Minuten)**: Ein nicht mehr gesehenes Gerät gilt erst nach dieser
  Verzögerung als abwesend (standardmäßig 5 Minuten, 0 bis 60).
- **Neustart erlauben**: standardmäßig aus. Eingeschaltet dürfen die Szenenaktion und die Taste des
  Widgets die Box neu starten.
- **Sprache der Namen**: Sprache der Geräte- und Funktionsnamen (standardmäßig Französisch),
  festgelegt, wenn ein Gerät zu Gladys hinzugefügt wird.

## Geräte

Öffne den Tab **Entdecken** der Integration: zuerst die Box, dann die Geräte, die sie kennt, zuerst
die verfolgten, dann die mit Namen, dann die zuletzt gesehenen (höchstens 250).

### Die Box

Nach ihrem Modell benannt („Sagemcom F@st 5670“), mit den Funktionen, die die Firmware bietet:

| Funktion           | Bedeutung                                                             |
| ------------------ | --------------------------------------------------------------------- |
| Betriebszeit       | Stunden seit dem letzten Start der Box                                |
| Firmware-Version   | die Softwareversion der Box                                           |
| Internet verfügbar | 1, solange die WAN-Verbindung steht (PPPoE verbunden, IP mit Adresse) |
| Download-Rate      | Mbit/s empfangen über das WAN, Mittelwert über das Intervall          |
| Upload-Rate        | Mbit/s gesendet über das WAN, Mittelwert über das Intervall           |
| Verbundene Geräte  | Geräte online an der Box (WLAN und Kabel)                             |

Die Datenraten brauchen die Byte-Zähler des WAN, die manche Firmwares nicht bereitstellen: Die beiden
Funktionen erscheinen dann nicht. Die erste Rate kommt mit der zweiten Abfrage.

### Netzwerkgeräte (Anwesenheit)

Jedes hinzugefügte Gerät bekommt eine Funktion, **Anwesenheit**: 1, solange die Box es online sieht,
0, sobald es während der Abwesenheitsverzögerung nicht gesehen wurde. Ein schlafendes Handy verlässt
das WLAN für ein paar Minuten: Behalte eine Verzögerung von ein paar Minuten. Wenn die Box nicht
lesbar ist, ändern sich die Anwesenheiten nicht.

## Widgets

- **Sagemcom-Box**: Download- und Upload-Rate, Geräte online, Zustand des Internets, Betriebszeit und
  Firmware, und eine Taste **Neu starten** mit Bestätigung, wenn der Neustart erlaubt ist.
  Einstellungen: Datenraten anzeigen, Geräte online anzeigen, Laufzeit und Firmware anzeigen, Taste Neu starten anzeigen.
- **Geräte zu Hause**: die verfolgten Geräte mit dem Namen, den du ihnen in Gladys gegeben hast,
  anwesende zuerst, und seit wann ein abwesendes Gerät weg ist. Einstellung: alle verfolgten Geräte
  oder nur anwesende Geräte.

## Szenenauslöser

- **Ein verfolgtes Gerät ist angekommen**: eines der zu Gladys hinzugefügten Geräte ist wieder
  online. Variablen: Gerät, Gerätename, MAC-Adresse, IP-Adresse.
- **Ein verfolgtes Gerät ist gegangen**: eines der zu Gladys hinzugefügten Geräte wurde während der
  Abwesenheitsverzögerung nicht gesehen. Dieselben Variablen.
- **Internet ausgefallen**: Die WAN-Verbindung der Box fällt aus. Variable: WAN-Verbindung.
- **Internet wiederhergestellt**: Die WAN-Verbindung steht wieder. Variablen: WAN-Verbindung, Dauer
  des Ausfalls (Minuten).

Bei der ersten Abfrage nach einem Start wird kein Ereignis ausgelöst, nur bei einer Änderung.

## Szenenaktionen

- **Sagemcom-Box neu starten**: startet die Box neu; das Netzwerk ist ein paar Minuten weg. Braucht
  „Neustart erlauben“: sonst zeigt die Szene die Ablehnung in Rot.

## Konfigurationsaktionen

- **Verbindung testen**: meldet sich neu an und liest die Box, dann zeigt es Modell, Firmware,
  genutzten Hash, WAN-Verbindung, ob die Datenraten verfügbar sind und die Anzahl der Geräte. Ein Fehler
  erscheint in Rot mit seinem Grund.

## Szenenbeispiele

- „Wenn **Ein verfolgtes Gerät ist gegangen** und niemand anwesend ist, schalte die Lichter aus.“
- „Wenn **Internet ausgefallen**, schick mir eine Nachricht; wenn **Internet wiederhergestellt**,
  sag mir, wie lange es gedauert hat.“
- „Jeden Montag um 4:00 **Sagemcom-Box neu starten**“ (mit „Neustart erlauben“).

## Netzwerknutzung

Eine HTTP-Anfrage an die Box pro Abfrage, im lokalen Netz, über die beim Start geöffnete Sitzung (die
Integration meldet sich beim Beenden ab). Die Box hat nur wenige Sitzungen: Die Integration nutzt
eine. Das Passwort wird nie übertragen, nur gesalzene MD5- oder SHA-512-Hashes. Nichts geht ins
Internet.

## Fehlerbehebung

- **Die Box antwortet nicht**: Prüfe die Adresse und ob Gladys sie erreicht (gleiches Netz).
- **Keine Sagemcom-JSON-req-Schnittstelle hier**: Ein anderes Gerät antwortet unter dieser Adresse,
  oder deine Firmware hat nur die REST-API (noch nicht unterstützt: Nenne uns das Modell in den
  Issues).
- **Benutzername oder Passwort abgelehnt**: Prüfe sie in der Weboberfläche der Box. Nach einer
  Ablehnung wartet die Integration eine Stunde, bevor sie es erneut versucht, damit die Box nicht
  sperrt; die Konfiguration speichern oder „Verbindung testen“ versucht es sofort.
- **Zu viele fehlgeschlagene Anmeldungen**: Die Box lehnt eine Weile jede Anmeldung ab; warte und
  teste dann erneut.
- **Alle Sitzungen der Box sind belegt**: Melde dich von der Weboberfläche ab oder schließe das andere
  Tool, das mit der Box verbunden ist.
- **Von der Box abgelehnt: Diesem Benutzer fehlt das Recht**: Ein Benutzer, der nur lesen darf, kann
  die Box nicht neu starten.

`LOG_LEVEL=debug` zeigt jede Abfrage in den Protokollen der Integration; nie ein Passwort oder einen
Hash.

## Grenzen

- Ohne die Hardware entwickelt und getestet, gegen eine getreue Simulation der API (MD5- und
  SHA-512-Firmwares), gebaut aus echten Antworten, die die unten genannten Projekte veröffentlicht
  haben.
- Reine REST-Firmwares (`/api/v1`) werden nicht unterstützt.
- Die Anwesenheit folgt der Host-Tabelle der Box: Ein Gerät hinter einem Repeater einer anderen Marke
  kann als der Repeater gesehen werden.
- Die Datenraten sind Mittelwerte über das Aktualisierungsintervall, keine Spitzen.
- Sonst wird in der Box nichts geändert: kein WLAN, keine Portweiterleitung, keine Kindersicherung.

## Rückmeldungen

Melde einen Fehler oder ein Modell, das funktioniert, in
[den Issues des Projekts](https://github.com/guim31/gladys-sagemcom/issues). Protokoll übernommen
von python-sagemcom-api (MIT) und sagemcom_fast_exporter (MIT).
