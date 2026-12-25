# Network Flow Card

A Lovelace card that draws your network as a flow diagram, in the spirit of
[power-flow-card-plus](https://github.com/flixlix/power-flow-card-plus). Devices
sit on levels, links are drawn as two lanes (download and upload), and dots
travel along each lane at a speed that tracks the actual throughput.

It reads plain Home Assistant sensors, so any integration that exposes a rate
works — it isn't tied to any one networking vendor.

![The example network below, in the light and the dark theme](https://raw.githubusercontent.com/potat0man/home-assistant-network-flow-card/main/images/card.png)

No dependencies and no build step — it's a single vanilla web component.

## Install

Open **Marketplace** (**HACS** before Home Assistant 2026.11) → three dots →
**Custom repositories**, add `potat0man/home-assistant-network-flow-card` with
the category **Dashboard**, install it and reload the browser page.

Manual: copy `network-flow-card.js` from the
[latest release](https://github.com/potat0man/home-assistant-network-flow-card/releases/latest)
to `/config/www/`. Then go to Settings → Dashboards → three dots →
**Resources** and add `/local/network-flow-card.js` as a **JavaScript Module**.

## Set up

Edit a dashboard, choose **Add card** and pick **Network Flow Card**. Add your
devices, then the links between them. Links refer to devices by their ID. The
preview shows the result as you go.

The editor needs Home Assistant 2025.7 or newer. Before that, or if you prefer
it, write the card in YAML.

## Example

The topology in the picture is the internet into two ISP modems (one wired, one
cellular) into a router, down through a switch to a wired access point, a
server, a desktop PC and a second switch, out to two mesh access points, and
finally a third switch hanging off one of them.

```yaml
type: custom:network-flow-card
title: Network
nodes:
  - id: www
    name: Internet
    type: www
    level: 0

  - id: wan1
    name: WAN 1
    type: wired_modem
    level: 1
    max_speed: 300
    latency: sensor.wan1_latency
    download: sensor.wan1_rx_speed
    upload: sensor.wan1_tx_speed
  - id: wan2
    name: WAN 2
    type: wireless_modem
    level: 1
    max_speed: 150
    latency: sensor.wan2_latency
    download: sensor.wan2_rx_speed
    upload: sensor.wan2_tx_speed

  - id: gateway
    name: Gateway
    type: router
    level: 2
    state: sensor.gateway_state
    secondary: sensor.gateway_clients
    secondary_unit: clients

  - id: core_switch
    name: Core Switch
    type: switch
    level: 3

  - id: nas
    name: NAS
    type: server
    level: 4
    state: binary_sensor.nas_online
    secondary: sensor.nas_cpu
  - id: desktop
    name: Desktop
    type: pc
    level: 4
    state: device_tracker.desktop
  - id: main_ap
    name: Main AP
    type: ap
    level: 4
  - id: office_switch
    name: Office Switch
    type: switch
    level: 4

  - id: kitchen_ap
    name: Kitchen AP
    type: ap
    level: 5
    secondary: sensor.kitchen_ap_clients
    secondary_unit: clients
  - id: bedroom_ap
    name: Bedroom AP
    type: ap
    level: 5
    secondary: sensor.bedroom_ap_clients
    secondary_unit: clients

  - id: bedroom_switch
    name: Bedroom Switch
    type: switch
    level: 6

links:
  - { from: www, to: wan1 }
  - { from: www, to: wan2 }
  - { from: wan1, to: gateway }
  - { from: wan2, to: gateway }
  - { from: gateway, to: core_switch }
  - { from: core_switch, to: nas }
  - { from: core_switch, to: desktop }
  - { from: core_switch, to: main_ap }
  - { from: core_switch, to: office_switch }
  - { from: main_ap, to: kitchen_ap, wireless: true, label: mesh }
  - { from: main_ap, to: bedroom_ap, wireless: true, label: mesh }
  - { from: bedroom_ap, to: bedroom_switch }
```

## Configuration

### Card

| Option | Default | Description |
| --- | --- | --- |
| `title` | — | Card header. Omit for no header. |
| `nodes` | required | List of devices. |
| `links` | `[]` | List of connections between nodes. |
| `max_speed` | `1000` | Throughput in Mbit/s treated as full speed when scaling the animation. Node and link values override this. |
| `min_speed` | `0.02` | Below this (Mbit/s) a link counts as idle: the lane dims and the dots stop. |
| `dots` | `3` | Dots per lane. |
| `max_duration` | `6.0` | Seconds for a dot to cross a barely-active link. |
| `min_duration` | `0.8` | Seconds for a dot to cross a saturated link. |
| `width` | `520` | Internal design width in px. The card scales to fit its column. |
| `node_radius` | `34` | Node circle radius in px. |
| `row_gap` | `56` | Vertical space between levels in px. |
| `column_gap` | `8` | Horizontal space between neighbouring nodes in px. A node's caption is 128px wide, so this is the space between captions, not between circles. The card widens to fit and then scales to your column, so a bigger gap draws everything slightly smaller. A network too wide for the screen scrolls sideways. |

### Nodes

| Option | Default | Description |
| --- | --- | --- |
| `id` | required | Unique key, referenced by links. |
| `level` | `0` | Row, counting from the top. Nodes are positioned under their parent(s) — siblings sharing one parent fan out symmetrically around it; nodes with no parent in an earlier level are spread evenly instead. |
| `name` | `id` | Label under the circle. |
| `type` | — | One of the [node types](#node-types) below. Sets the default icon and colour. |
| `icon` | by type | Any `mdi:` icon. |
| `color` | by type | Any CSS colour. |
| `download` / `upload` | — | Rate sensors. Shown inside the circle and used to animate links that don't define their own. |
| `latency` | — | Sensor in ms, shown under the name. |
| `secondary` | — | Any entity. Shown inside the circle if the node has no rates, otherwise as an extra line below the name. Uses the entity's display precision, or one decimal if it has none. |
| `secondary_unit` | entity's unit | Overrides the unit on that line. |
| `state` | — | Entity that says whether the device is up. `off`, `unavailable`, `unknown`, `disconnected`, `offline`, `down` or `not_home` fades the node and stops its links. |
| `entity` | first sensor | Entity opened when the circle is tapped. |
| `max_speed` | card value | Full-speed reference for this node. |

#### Node types

| `type` | Icon | Colour | For |
| --- | --- | --- | --- |
| `www` | `mdi:web` | `#03a9f4` | The internet itself, above your modems. |
| `wired_modem` | `mdi:router` | `#0288d1` | A cable, DSL or fibre modem. |
| `wireless_modem` | `mdi:router-wireless` | `#0288d1` | An LTE/5G or satellite modem. |
| `router` | `mdi:router-network` | `#7e57c2` | Router or gateway. |
| `switch` | `mdi:lan` | `#26a69a` | Managed or unmanaged switch. |
| `ap` | `mdi:access-point` | `#ef6c00` | Wireless access point. |
| `server` | `mdi:server` | `#43a047` | NAS, hypervisor, home server. |
| `pc` | `mdi:desktop-tower-monitor` | `#8d6e63` | Desktop, laptop or workstation. |

Types are matched case-insensitively, and spaces and hyphens work as well as
underscores — `wireless modem`, `Wireless-Modem` and `wireless_modem` are the
same type. The older `modem` type still works and resolves to `wired_modem`.
Anything unrecognised falls back to `mdi:lan-connect` in grey; use `icon:` and
`color:` on the node to set your own.

### Links

| Option | Default | Description |
| --- | --- | --- |
| `from` / `to` | required | Node ids, in either order. Linking two nodes on the same level draws a horizontal pair of lanes instead of a vertical one. |
| `download` / `upload` | inherited | Rate sensors for this link. When omitted the card falls back to the sensors of the lower node, then the upper one. On the same level that is `to`, then `from`. |
| `wireless` | `false` | Draws the lanes dashed. |
| `label` | — | Small caption next to the link. |
| `max_speed` | node values | Full-speed reference for this link. |

Links that define their own `download`/`upload` also print live rates beside the
lanes. Links that inherit theirs don't, to avoid repeating the numbers already
shown under the node.

### Units

Values are normalised to Mbit/s from the entity's `unit_of_measurement`:
`B/s`, `kB/s`, `MB/s`, `GB/s`, `bit/s`, `kbit/s`, `Mbit/s`, `Gbit/s` and the
common aliases. A sensor with no unit is assumed to be Mbit/s. Override per
sensor with the long form:

```yaml
download:
  entity: sensor.wan_rx
  unit: B/s
  multiplier: 1
```

`attribute:` is also supported, for sensors that keep the rate in an attribute.
A card that uses the long form can only be edited in YAML.

### Theming

Set these anywhere in your theme or via `card_mod`:

```yaml
--nfc-down-color: "#2196f3"
--nfc-up-color: "#ff9800"
```

Node colours come from `color:` per node. The card respects
`prefers-reduced-motion` and hides the dots when it's set.

## A note on LAN throughput sensors

Many integrations only publish client counts, latency, CPU and memory for
LAN-side devices — not per-device or per-port throughput. So links inside the
LAN draw as static lanes unless you supply rate sensors yourself.

If your integration exposes cumulative bandwidth counters instead of a rate,
wrap each one in a
[Derivative helper](https://www.home-assistant.io/integrations/derivative/) with
a unit time of seconds to turn it into a rate, then point the link's `download`
and `upload` at the derivative sensors.

WAN links usually work out of the box, because most modem and gateway
integrations expose an instantaneous rate.

## Development

Run the tests with `node --test`; they need Node.js 20 or newer and nothing else.

To release, run the Release workflow with a version like `2026.12.25.0630`. It
runs the tests, sets the version in the card, and publishes the GitHub release.

## License

[MIT](LICENSE)
