// -----------------------------------------------------------------------------
// What the integration keeps of the TR-181 data model of a Sagemcom F@st:
//
//   - Device/DeviceInfo: MAC address (the identity of the box), model,
//     firmware, uptime;
//   - Device/Hosts/Hosts: the devices the box knows, `Active` while they are
//     online (Wi-Fi or cable);
//   - Device/PPP/Interfaces and Device/IP/Interfaces: the Internet link. A
//     PPPoE box (fibre, DSL) has an enabled PPP interface (PPP_DATA), up when
//     its Status is UP and its ConnectionStatus CONNECTED; a box on DHCP or
//     cable has an IP interface for data (IP_DATA), up when its Status is UP
//     with an IPv4 address. The byte counters (Stats) give the rates, when
//     the firmware exposes them.
//
// Every field is optional: the firmwares of the operators differ.
// -----------------------------------------------------------------------------

const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;

/** "AA-BB-CC-DD-EE-FF" → "aa:bb:cc:dd:ee:ff", or null. */
export function normalizeMac(value) {
  if (typeof value !== 'string' || !MAC.test(value.trim())) {
    return null;
  }
  const mac = value.trim().toLowerCase().replace(/-/g, ':');
  return mac === '00:00:00:00:00:00' ? null : mac;
}

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** Counters arrive as numbers or as strings of digits (64-bit). */
export function counter(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

const isUp = (value) => typeof value === 'string' && value.trim().toUpperCase() === 'UP';

/**
 * @param {unknown} info the value of Device/DeviceInfo
 * @returns {{ mac, model, firmware, serial, uptimeSeconds }}
 */
export function parseDeviceInfo(info) {
  const source = info && typeof info === 'object' ? info : {};
  return {
    mac: normalizeMac(source.MACAddress),
    model:
      text(source.CustomerModelName) ??
      text(source.ModelNumber) ??
      text(source.ProductClass) ??
      text(source.ModelName),
    firmware:
      text(source.SoftwareVersion) ??
      text(source.ExternalFirmwareVersion) ??
      text(source.InternalFirmwareVersion),
    serial: text(source.SerialNumber),
    uptimeSeconds: counter(source.UpTime),
  };
}

/** "Wi-Fi" or "Ethernet" from InterfaceType ("WiFi", "802.11", "Ethernet"…). */
export function connectionOf(interfaceType) {
  const value = String(interfaceType ?? '').toLowerCase();
  if (/wi-?fi|wlan|wireless|802\.11/.test(value)) {
    return 'wifi';
  }
  if (/ethernet|eth|lan|moca/.test(value)) {
    return 'wired';
  }
  return null;
}

/**
 * @param {unknown} hosts the value of Device/Hosts/Hosts
 * @returns {Array<{ mac, ip, name, active: boolean, connection }>} by MAC, without duplicates
 */
export function parseHosts(hosts) {
  if (!Array.isArray(hosts)) {
    return null;
  }
  const byMac = new Map();
  for (const host of hosts) {
    const mac = normalizeMac(host?.PhysAddress);
    if (!mac) {
      continue;
    }
    const entry = {
      mac,
      ip: text(host.IPAddress),
      // The name given in the box first, then the DHCP host name.
      name: text(host.UserHostName) ?? text(host.UserFriendlyName) ?? text(host.HostName),
      active: host.Active === true || host.Active === 'true' || host.Active === 1,
      connection: connectionOf(host.InterfaceType),
    };
    const known = byMac.get(mac);
    // The same MAC twice (IPv4 and IPv6 entries): active wins.
    if (!known || (!known.active && entry.active)) {
      byMac.set(mac, { ...entry, name: entry.name ?? known?.name ?? null });
    }
  }
  return [...byMac.values()];
}

const statsOf = (item) => {
  const rx = counter(item?.Stats?.BytesReceived);
  const tx = counter(item?.Stats?.BytesSent);
  return rx === null || tx === null ? null : { rxBytes: rx, txBytes: tx };
};

const enabled = (item) => item?.Enable !== false && item?.Enable !== 'false';

// Aliases of the IP interfaces that carry Internet data on Sagemcom
// firmwares; LAN, loopback, voice and TV interfaces are never the WAN.
const DATA_ALIAS = /DATA|WAN|INTERNET/i;
const NOT_WAN = /LAN|LOOPBACK|VOIP|VOICE|IPTV|TV|MGMT|ACS/i;

/**
 * The Internet link of the box.
 * @param {unknown} ppp the value of Device/PPP/Interfaces
 * @param {unknown} ip the value of Device/IP/Interfaces
 * @returns {{ kind: 'pppoe'|'ip', alias, up: boolean, stats: { rxBytes, txBytes }|null }|null}
 */
export function parseWan(ppp, ip) {
  const ipList = Array.isArray(ip) ? ip.filter((item) => item && typeof item === 'object') : [];
  const pppList = Array.isArray(ppp) ? ppp.filter((item) => item && enabled(item)) : [];
  if (pppList.length) {
    // The one with the default route, as the box itself routes.
    const chosen = pppList.find((item) => text(item.DefaultRoute)) ?? pppList[0];
    const name = text(chosen.Name);
    const alias = text(chosen.Alias);
    // The counters of a PPP interface, else of the IP interface above it.
    const above = ipList.find((item) => {
      const lower = String(item.LowerLayers ?? '');
      return (name && lower.includes(name)) || (alias && lower.includes(`[${alias}]`));
    });
    return {
      kind: 'pppoe',
      alias: alias ?? 'PPP',
      up:
        isUp(chosen.Status) && String(chosen.ConnectionStatus ?? '').toUpperCase() === 'CONNECTED',
      stats: statsOf(chosen) ?? statsOf(above),
    };
  }
  const data = ipList.find(
    (item) =>
      enabled(item) &&
      DATA_ALIAS.test(String(item.Alias ?? '')) &&
      !NOT_WAN.test(String(item.Alias ?? '')) &&
      String(item.Type ?? '').toLowerCase() !== 'loopback',
  );
  if (!data) {
    return null;
  }
  const addresses = Array.isArray(data.IPv4Addresses) ? data.IPv4Addresses : null;
  const hasAddress = addresses
    ? addresses.some((address) => enabled(address) && text(address?.IPAddress))
    : true;
  return {
    kind: 'ip',
    alias: text(data.Alias) ?? 'IP',
    up: isUp(data.Status) && hasAddress,
    stats: statsOf(data),
  };
}
