# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-08

### Added

- First version of the Sagemcom F@st integration, on the local JSON-req API of
  the box (MD5 or SHA-512 login with nonce, detected automatically).
- Presence of the network devices you choose, with a departure delay.
- The box as a device: firmware version, uptime, Internet available (PPPoE or
  IP WAN link), download and upload rates when the firmware exposes the WAN
  counters, devices online.
- Scene triggers: a followed device arrived or left, Internet down and
  restored.
- Reboot of the box from a scene or a widget button, off until "Allow the
  reboot" is ticked.
- Widgets: the box, and the devices at home.
- "Test the connection" action, documentation in English, French, German and
  Spanish.

[Unreleased]: https://github.com/guim31/gladys-sagemcom/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-sagemcom/releases/tag/v1.0.0
