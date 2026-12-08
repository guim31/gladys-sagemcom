# Sagemcom F@st

Follow your **Sagemcom F@st** box from Gladys Assistant: who is at home, the state of your Internet
link and its rates, the model and firmware of the box, and a reboot when you allow it. Everything
stays on your local network: the integration talks to the box through JSON-req, the API of its web
interface, without any cloud.

Developed without the hardware: feedback welcome, on
[the issues of the project](https://github.com/guim31/gladys-sagemcom/issues). This integration is
not affiliated with Sagemcom.

## Overview

- **Presence**: each device you choose (a phone, a laptop, a wired NAS) becomes a presence sensor,
  present while the box sees it online, on its Wi-Fi or on a cable.
- **Box**: model, firmware version, uptime, number of devices online.
- **Internet**: whether the WAN link of the box is up (PPPoE for fibre and DSL, IP for cable and
  DHCP), with the download and upload rates when the firmware exposes the WAN counters.
- **Scenes**: a followed device arrived or left, Internet down and restored.
- **Reboot, disabled by default**: from a scene or from the widget.
- **Widgets**: the box, and the devices at home.

Sagemcom builds the boxes of many operators (Vodafone, Bell, Optus, Orange Poland, TalkTalk,
Telekom…). The **Box SFR** and the **Bbox** have their own API and their own integrations
(`gladys-sfr-box`, `gladys-bbox`); a **Keenetic** or a **FRITZ!Box** too. This integration covers
the generic Sagemcom firmwares, the ones the Home Assistant integration "Sagemcom F@st" supports.

## Requirements

- A Sagemcom F@st box whose web interface uses the JSON-req API (`/cgi/json-req`): F@st 5280, 5366,
  5370, 5655, 5670, 5866, 3864, 3896 and many more. The most recent firmwares that only offer the
  REST API (`/api/v1`) are not supported yet.
- The user name and the password of the web interface of the box.
- Gladys Assistant 5.1 or later, on the same local network as the box.

### Find the user and the password

The user is often `admin`, sometimes `guest` or the one printed on the label under the box, with the
password of the web interface (not the Wi-Fi key, unless your operator uses the same). Open
`http://192.168.1.1` (or the address of your box) in a browser and log in: the same user and
password go in Gladys. Some operators give a read-only user: the reading works, the reboot is
refused.

## Configuration

- **Box address**: the local address of the box, e.g. `192.168.1.1`, with `:port` if needed. Start
  with `https://` if the box only answers in HTTPS (its self-signed certificate is accepted).
- **User name** and **Password**: those of the web interface.
- **Password hashing**: **Automatic** tries MD5, then SHA-512, and keeps the one that works. A box
  with SHA-512 then logs one failed login when the integration starts: choose **SHA-512** (or
  **MD5**) by hand to avoid it. "Test the connection" tells which one is used.
- **Refresh interval**: 15 seconds to 2 minutes (30 seconds by default). One request per reading.
- **Departure delay (minutes)**: a device no longer seen counts as away only after this delay (5
  minutes by default, 0 to 60).
- **Allow the reboot**: off by default. On, the scene action and the button of the widget may
  restart the box.
- **Language of the names**: language of the device and feature names (French by default), fixed
  when a device is added to Gladys.

## Devices

Open the **Discovery** tab of the integration: the box comes first, then the devices it knows,
followed ones first, then the named ones, then the most recently seen (250 at most).

### The box

Named after its model ("Sagemcom F@st 5670"), with the features the firmware offers:

| Feature            | Meaning                                                          |
| ------------------ | ---------------------------------------------------------------- |
| Uptime             | hours since the last start of the box                            |
| Firmware version   | the software version of the box                                  |
| Internet available | 1 while the WAN link is up (PPPoE connected, or IP with address) |
| Download rate      | Mbit/s received on the WAN, average over the interval            |
| Upload rate        | Mbit/s sent on the WAN, average over the interval                |
| Connected devices  | devices online on the box (Wi-Fi and cable)                      |

The rates need the byte counters of the WAN, which some firmwares do not expose: the two features
then do not appear. The first rate comes with the second reading.

### Network devices (presence)

Each device you add gets one feature, **Presence**: 1 while the box sees it online, 0 once it has
not been seen for the departure delay. A phone in sleep mode drops off the Wi-Fi for a few minutes:
keep a delay of a few minutes. When the box cannot be read, the presences do not change.

## Widgets

- **Sagemcom box**: download and upload rates, devices online, the state of Internet, the uptime and
  the firmware, and a **Reboot** button with confirmation when the reboot is allowed. Settings: show
  the rates, show the devices online, show uptime and firmware, show the Reboot button.
- **Devices at home**: the followed devices with the name you gave them in Gladys, present first,
  and since when an away device left. Setting: all followed devices, or present devices only.

## Scene triggers

- **A followed device arrived**: one of the devices added to Gladys is online again. Variables:
  device, device name, MAC address, IP address.
- **A followed device left**: one of the devices added to Gladys has not been seen for the departure
  delay. Same variables.
- **Internet down**: the WAN link of the box goes down. Variable: WAN link.
- **Internet restored**: the WAN link is up again. Variables: WAN link, outage length (minutes).

No event fires on the first reading after a start, only on a change.

## Scene actions

- **Reboot the Sagemcom box**: restarts the box; the network is cut for a few minutes. Needs "Allow
  the reboot": otherwise the scene shows the refusal in red.

## Configuration actions

- **Test the connection**: logs in again and reads the box, then shows the model, the firmware, the
  hashing used, the WAN link, whether the rates are available and the number of devices. A failure
  shows in red with its reason.

## Scene examples

- "When **A followed device left** and nobody is present, turn off the lights."
- "When **Internet down**, send me a message; when **Internet restored**, tell me how long it
  lasted."
- "Every Monday at 4:00, **Reboot the Sagemcom box**" (with "Allow the reboot").

## Network use

One HTTP request to the box per reading, on the local network, through the session opened at start
(the integration logs out when it stops). The box only has a few session slots: the integration uses
one. The password never travels, only salted MD5 or SHA-512 hashes. Nothing goes to the Internet.

## Troubleshooting

- **The box does not answer**: check the address, and that Gladys reaches it (same network).
- **No Sagemcom JSON-req interface here**: another device answers at this address, or your firmware
  only has the REST API (not supported yet: tell us the model on the issues).
- **User name or password refused**: check them in the web interface of the box. After a refusal the
  integration waits one hour before trying again, so the box does not lock; saving the
  configuration or "Test the connection" tries at once.
- **Too many failed logins**: the box refuses any login for a while; wait, then test again.
- **Every session of the box is taken**: log out of the web interface, or close the other tool
  connected to the box.
- **Refused by the box: this user lacks the right**: a read-only user cannot reboot the box.

`LOG_LEVEL=debug` shows every reading in the logs of the integration; never a password nor a hash.

## Limits

- Developed and tested without the hardware, against a faithful simulation of the API (MD5 and
  SHA-512 firmwares) built from real replies published by the projects below.
- REST-only firmwares (`/api/v1`) are not supported.
- The presence follows the host table of the box: a device behind a repeater of another brand may be
  seen as the repeater.
- The rates are averages over the refresh interval, not peaks.
- Nothing else in the box is changed: no Wi-Fi, no port forwarding, no parental control.

## Feedback

Report a bug or a model that works on
[the issues of the project](https://github.com/guim31/gladys-sagemcom/issues). Protocol taken from
python-sagemcom-api (MIT) and sagemcom_fast_exporter (MIT).
