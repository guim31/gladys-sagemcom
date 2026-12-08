# Sagemcom F@st for Gladys Assistant

An external integration for [Gladys Assistant](https://gladysassistant.com)
that follows a **Sagemcom F@st** box on the local network: presence of the
devices you choose, state of the Internet (WAN) link and its rates, model and
firmware, a reboot when you allow it, scene triggers and two dashboard widgets.

**Developed without the hardware: feedback welcome**, on
[the issues](https://github.com/guim31/gladys-sagemcom/issues).

> This project is not affiliated with, endorsed by or sponsored by Sagemcom.
> "Sagemcom" and "F@st" are trademarks of their owner, used here only to name
> the hardware the integration talks to.

## Features

- **Presence**: each device you add from the Discovery tab becomes a presence
  sensor, present while the box lists it as active (Wi-Fi or cable), away
  after a departure delay.
- **Box**: firmware version, uptime, devices online, Internet available (PPPoE
  or IP WAN link), download and upload rates when the firmware exposes the WAN
  byte counters.
- **Scene triggers**: a followed device arrived or left, Internet down and
  restored (with the outage length).
- **Scene action and widget button**: reboot the box, off by default.
- **Widgets**: the box, and the devices at home.
- English, French, German and Spanish.

## Requirements

- A Sagemcom F@st box whose web interface uses the JSON-req API
  (`/cgi/json-req`), as supported by the Home Assistant integration "Sagemcom
  F@st": F@st 5280, 5366, 5370, 5655, 5670, 5866, 3864, 3896… of many
  operators. Firmwares that only offer the REST API (`/api/v1`) are not
  supported yet.
- The user name and password of the web interface of the box.
- Gladys Assistant 5.1 or later.

Neighbours: the Box SFR and the Bbox have their own APIs and integrations
([gladys-sfr-box](https://github.com/guim31/gladys-sfr-box),
[gladys-bbox](https://github.com/guim31/gladys-bbox)), and so has a Keenetic
router ([gladys-keenetic](https://github.com/guim31/gladys-keenetic)). This one
covers the generic Sagemcom firmwares.

## Installation

In Gladys: **Integrations → Install from GitHub**, with the address
`https://github.com/guim31/gladys-sagemcom`. Then fill in the address of the
box, the user and the password, and run **Test the connection**. The full
documentation is in [docs/en.md](docs/en.md) (also in
[French](docs/fr.md), [German](docs/de.md) and [Spanish](docs/es.md)).

## How it works

The container opens one session on the box (`logIn` of the JSON-req API) and
reads, at the chosen interval, in a single request: the uptime, the host table
(`Device/Hosts/Hosts`), the PPP and IP interfaces (`Device/PPP/Interfaces`,
`Device/IP/Interfaces`). The password never travels: each request carries an
auth key, a salted MD5 or SHA-512 hash of the password, the server nonce and a
client nonce. The devices are published with `should_poll: false`: the
container reads the box on its own timer and only publishes the values that
change (plus a heartbeat). After a refused password it waits one hour before
trying again, so the box does not lock its logins.

## Development

```bash
npm ci
npm run format:check
npm run lint
npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

The tests run against the fake Gladys of the SDK and a faithful in-memory
Sagemcom (`test/helpers/fakeSagemcom.js`, MD5 and SHA-512 firmwares), fed with
real replies captured by the projects credited below.

## Limits

- Developed and tested without the hardware.
- REST-only firmwares (`/api/v1`) are not supported.
- The rates depend on the WAN counters the firmware exposes.
- Nothing else is changed in the box.

## Credits

- [python-sagemcom-api](https://github.com/iMicknl/python-sagemcom-api)
  (MIT, Mick Vleeshouwer), the library of the Home Assistant integration: the
  protocol, and the replies of its tests used as fixtures.
- [sagemcom_fast_exporter](https://github.com/hairyhenderson/sagemcom_fast_exporter)
  (MIT, Dave Henderson): F@st 5670 replies (device info, PPP interfaces,
  reboot), used as fixtures.
- Cover: Sagemcom logo from
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Sagemcom_logo.svg).

## License

Apache-2.0, see [LICENSE](LICENSE).
