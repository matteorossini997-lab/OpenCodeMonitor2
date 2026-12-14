# OpenCodeMonitor

**A reusable REST API and real-time monitoring foundation for OpenCode 2 on Linux.**

OpenCodeMonitor is a reference implementation for connecting external applications to a local OpenCode 2 (V2) daemon and monitoring its activity. It handles daemon discovery, authenticated upstream REST requests, event-stream subscriptions, session reconciliation and normalization of monitoring data. It exposes its own lightweight JSON HTTP API and Server-Sent Events (SSE) stream, so other applications can consume the monitoring state without implementing OpenCode connectivity themselves.

The bundled web dashboard is a working example of how to consume these APIs. CodeNomad SideCar and OpenMonitorMobile (postmarketOS/Phosh) demonstrate additional presentation integrations, not dependencies of the API backend.

This is an implementation foundation for custom integrations, not an official OpenCode SDK, a complete proxy for all OpenCode endpoints, or a production-ready public API. The exposed endpoints focus on observation rather than starting, modifying or controlling agent sessions.

## Choose your integration

| | A — Linux web dashboard | B — postmarketOS / Phosh extension |
| --- | --- | --- |
| Purpose | Integrate and monitor OpenCode 2 via REST/SSE, with a reference web UI | Display the same dashboard as a live system wallpaper |
| Target | Linux servers, desktops, laptops, SBCs and other compatible Linux hosts | postmarketOS devices running Phosh/phoc |
| Runtime | Node.js 22+; browser optional for API-only use | Core dashboard plus GTK3, WebKitGTK and gtk-layer-shell |
| Display server | None required on the monitoring host | Wayland / Phosh graphical session |
| Installation | [General Linux setup](#a--general-linux-web-dashboard) | [Optional postmarketOS setup](#b--optional-postmarketos--phosh-integration) |

## Architecture

```mermaid
flowchart TB
    subgraph Core["A — General Linux monitoring"]
        OC["Local OpenCode V2 daemon"] -->|"Authenticated REST + SSE"| BE["Reusable Node.js integration backend"]
        CN["Optional CodeNomad service"] --> BE
        OS["Linux /proc and /sys"] --> BE
        Q["Optional quota export"] --> BE
        BE --> API["Monitoring REST/JSON API + SSE"]
        API --> UI["Reference web dashboard"]
        API --> EXT["Custom clients / monitoring tools"]
        UI --> BR["Standard web browser"]
        UI --> SC["Optional CodeNomad SideCar"]
    end
    subgraph Native["B — Optional postmarketOS / Phosh"]
        WL["C / GTK3 / WebKitGTK"] --> PH["Click-through Wayland wallpaper"]
    end
    UI -->|"Same dashboard URL"| WL
```

The API backend is shared by all clients and can run independently without a graphical session. The platform-specific renderer simply displays the reference web dashboard; it does not implement a second monitoring backend or require changes to the OpenCode daemon.

## A — General Linux web dashboard

### Reusable OpenCode 2 integration API

The backend connects to the OpenCode daemon using its own authenticated REST and SSE interfaces. OpenCodeMonitor then serves an independent monitoring API for custom dashboards, Linux applications, local automation or other monitoring tools.

| Endpoint | Format | Purpose |
| --- | --- | --- |
| `GET /api/health` | JSON | Backend health, OpenCode connectivity, event-stream status and degradation flag |
| `GET /api/state` | JSON | Current normalized monitoring snapshot |
| `GET /api/events` | SSE | Live state updates; suitable for event-driven clients |
| `GET /api/sources` | JSON | Data-source freshness, health and error metadata |
| `GET /api/debug` | JSON | Diagnostic metadata about the backend, upstream connection, sessions, providers and quotas |

Run the backend using the setup instructions below, then query its actual configured address:

```sh
BASE_URL="$(node scripts/config.mjs url)"
curl -fsS "$BASE_URL/api/health"
curl -fsS "$BASE_URL/api/state"
curl -N "$BASE_URL/api/events"
```

A client can retrieve an initial snapshot and listen for SSE state updates. The bundled frontend in `public/app.js` provides a reference implementation. The connection adapter in `lib/opencode.mjs`, session store in `lib/sessions.mjs` and SSE handling in `lib/events.mjs` are useful starting points for extending the integration.

The API is experimental and its data model may change. It does not expose a general-purpose OpenCode command or session-control API. The local monitoring endpoints have no built-in access control; see [network access and privacy](#network-access-and-privacy) before making them reachable remotely.

### Features

- Live OpenCode sessions, subagents, working/idle state and recent tool activity.
- Server-Sent Events (SSE) and authoritative periodic session reconciliation.
- CPU, memory, storage, load and battery information where available.
- Provider/model token usage and context occupancy when model limits are exposed.
- Optional CodeNomad service status and legacy quota exports.
- Browser-based OLED-style HUD, with an optional CodeNomad SideCar.

### Requirements

- A Linux host running a compatible local OpenCode daemon (validated with OpenCode 2.0.21 and the `opencode2` CLI).
- Node.js 22 or newer and Git for checkout.
- A standard browser on the same host or on a separate authorized client if using the example dashboard; API clients do not require a browser.
- CodeNomad and the quota plugin are optional integrations. A display server, GTK, Phosh and postmarketOS are **not required** for the web dashboard.

The monitoring host may run headless. Linux metrics rely on available kernel interfaces; battery information may be absent on desktops or servers. Service detection currently uses systemctl and the CodeNomad CLI where available.

### Configuration

OpenCodeMonitor does not require any installation-specific address, credential or hostname in the source code. Copy the tracked [configuration template](.env.example) to a local, ignored file and fill in the values for your deployment:

```sh
git clone https://github.com/matteorossini997-lab/OpenCodeMonitor2.git OpenCodeMonitor
cd OpenCodeMonitor
cp .env.example .env
chmod 600 .env
# Edit .env using your preferred editor.
npm start
```

Run the dashboard as the same unprivileged user as OpenCode. In another terminal, run `node scripts/config.mjs url` from the checkout to print the actual dashboard URL, then open it in a browser. No frontend build or npm dependencies are required.

**Single source of configuration:** the root `.env` is read automatically by `npm start`, `node server.mjs`, systemd, Python diagnostics, the native wallpaper launcher and the optional Firefox kiosk. The browser uses its current origin and path. No component needs a separately configured local dashboard port. Explicit process environment variables override `.env`; keep the same environment for every component. For an alternate file, set `OCM_ENV_FILE` to the same absolute path for every component. With no `.env`, safe defaults are used.

| Setting | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Local listen address; keep loopback unless protected remote access is explicitly required. |
| `PORT` | `8765` | Single dashboard HTTP port (1–65535). All local clients derive their URL from `HOST` and `PORT`. |
| `OPENCODE_BIN` | `opencode2` | OpenCode executable; an absolute path can be used. |
| `OPENCODE_USERNAME` | `opencode` | OpenCode service username; password is discovered at runtime. |
| `CODENOMAD_PORT` | `9898` | Port used when building the display address from an interface. |
| `CODENOMAD_DISPLAY_SERVER` | unset | Optional address to display in the HUD; not a connection target. |
| `CODENOMAD_INTERFACE` | unset | Optional network interface for automatic IPv4 display discovery. An explicit display address takes precedence. |
| `QUOTA_EXPORT_PATH` | user cache directory | Optional absolute path to the legacy quota JSON export. |
| `MOTO_WALLPAPER_URL` | derived dashboard URL | Optional postmarketOS-only override for a deliberately different HTTP(S) endpoint, such as a proxy; leave unset to follow `PORT`. |
| `MOTO_WALLPAPER_LAYER` | `bottom` | Optional Phosh layer: `bottom` or `background`. |

Do not commit your filled-in configuration or private certificates. The `.env` file is ignored by Git. Keep the actual configuration untracked and readable only by the service user. Do not copy it into other configuration files.

### Change the dashboard port

Edit only `PORT` in the root `.env`, for example:

```dotenv
HOST=127.0.0.1
PORT=18765
```

Restart the backend (and any running wallpaper or kiosk). Use `node scripts/config.mjs url` to obtain the new URL and `python3 scripts/check-milestone-a.py` for diagnostics; both read the same file. The browser and diagnostic tools do not require a separate port setting. Adjust external reverse-proxy, firewall or CodeNomad SideCar settings if applicable.

### Install dashboard service

Optional on Linux distributions using systemd. The unit is a template. Clone the project into the home directory of the user running OpenCode, then install the unit:

```sh
sudo install -m 0644 systemd/moto-dashboard.service /etc/systemd/system/moto-dashboard.service
sudo systemctl daemon-reload
```

Before enabling the unit, create a systemd drop-in with `sudo systemctl edit moto-dashboard` and replace all three placeholders with your own Linux username, group and absolute checkout path (use `id -un`, `id -gn` and `pwd` to find these values):

```ini
[Service]
User=YOUR_LINUX_USER
Group=YOUR_LINUX_GROUP
WorkingDirectory=/absolute/path/to/OpenCodeMonitor
```

Replace the placeholders before saving. The unit derives the OpenCode binary search path from the service user's home directory. The historical service filename is retained for compatibility; it is not Motorola-specific. On non-systemd distributions, run the manual command above or configure your own service manager.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now moto-dashboard
curl "$(node scripts/config.mjs url)/api/health"
```

The service reads the same root `.env` as the manual start. After editing it, restart the service with `sudo systemctl restart moto-dashboard`. Do not copy `.env` to `/etc`. If migrating from an older deployment, first copy your intended settings into the root `.env`, remove legacy `EnvironmentFile=` or `PORT`/`HOST` overrides from any systemd drop-in, reinstall the unit above, and reload systemd. The old `/etc/opencodemonitor/dashboard.env` is no longer read by the provided unit.

### Network access and privacy

The default configuration listens only on loopback. The dashboard API and SSE stream do not implement their own access control. They can contain session titles, project paths, tool commands, screenshots, usage data, device hostname and a configured or discovered network address. Do not expose the port to the public Internet. For remote access, prefer an authenticated reverse proxy or a restricted private network with appropriate firewall rules. Binding to all interfaces is an explicit deployment decision, not a requirement.

### CodeNomad SideCar (optional)

In CodeNomad, configure a SideCar with the `PORT` from `.env`, protocol HTTP and prefix mode **Strip prefix**. CodeNomad is an external application; its SideCar setting must be updated there whenever `PORT` changes. The browser assets compute the current base path, so the same interface works both through the SideCar and directly in a browser.

### OpenCode daemon discovery

OpenCode 2.0.21 can report the shared daemon as a bare URL and may not expose `opencode2 service password` in every build. `server.mjs` therefore:

1. asks the configured OpenCode CLI (`OPENCODE_BIN`, default `opencode2`) for `api get /api/info` for the actual daemon PID/version/URL;
2. resolves the OpenCode state directory with `debug paths`;
3. reads only private `service*.json` registrations owned by the current user;
4. accepts only a registration matching the exact PID, version and loopback URL reported by `/api/info`;
5. validates connectivity with `/api/info` rather than the incompatible `/api/health` route.

No service password is logged.

### Core technology stack

| Layer | Technology |
| --- | --- |
| Backend | Node.js, native HTTP, REST, SSE |
| Frontend | HTML, CSS, vanilla JavaScript |
| Telemetry | Linux /proc, /sys and filesystem statistics |
| Deployment | Manual Node.js launch; optional systemd service |
| Validation | Node.js test runner, Python device probes, GitHub Actions |

## B — Optional postmarketOS / Phosh integration

### Motivation

The OpenMonitorMobile hardware prototype repurposed a Motorola Edge 30 running postmarketOS into an always-visible monitoring console for self-hosted AI agents. This is a separate, optional extension of the Linux web dashboard, designed for the Phosh/Wayland mobile desktop.

Instead of a static screenshot or a full-screen kiosk, the native renderer loads the dashboard inside a WebKitGTK view and places it on a Wayland layer-shell surface. It remains visible behind ordinary application windows, does not intercept touches and does not reserve screen space.

```text
TOP / OVERLAY  Phosh panels and lock UI
NORMAL         Application windows
BOTTOM         OpenCodeMonitor live wallpaper
BACKGROUND     Phosh static wallpaper
```

### Requirements and installation

First install and start **A — General Linux web dashboard** on the device. Confirm that the dashboard URL works before installing the optional wallpaper. The renderer requires a Phosh/phoc graphical session, GTK3, WebKitGTK and gtk-layer-shell. The provided dependency installer uses Alpine's `apk`, specifically for postmarketOS/Alpine.

From the project checkout, as your normal Phosh user:

```sh
cd wallpaper
./install-deps.sh
./build.sh
./install.sh
```

No port needs to be specified here. The installer places the native executable under `~/.local/lib/opencodemonitor`, links `~/.local/bin/moto-dashboard-wallpaper` to the configuration-aware launcher, and generates a desktop autostart entry under `~/.config/autostart`. Keep the checkout in place; the launcher reads its `.env` every time it starts. When upgrading an existing wallpaper installation to this version, run `./build.sh` and `./install.sh` once to replace the old fixed-URL autostart entry. Restart the wallpaper after changing `PORT` (no rebuild or reinstall required).

Test from a terminal inside the graphical Phosh session:

```sh
~/.local/bin/moto-dashboard-wallpaper
```

For an intentional alternative URL or layer, configure `MOTO_WALLPAPER_URL` or `MOTO_WALLPAPER_LAYER` in `.env`; explicit `--url` and `--layer` arguments remain available for temporary tests. Stop with `pkill -x ocm-wallpaper`; uninstall using `./uninstall.sh` from the wallpaper directory. Removing the extension does not remove or stop the Linux web dashboard.

See the [native integration guide](wallpaper/README.md) for Wayland details and troubleshooting. The [autostart helpers](autostart/) provide an optional legacy Firefox kiosk and landscape rotation for the mobile environment; neither is needed for the core dashboard. To enable the kiosk manually, replace `YOUR_CHECKOUT_DIRECTORY` in `autostart/moto-dashboard.desktop` with your absolute checkout path and copy it to `~/.config/autostart/`. The kiosk launcher reads `.env` at each start.

## Repository layout

| Path | Responsibility |
| --- | --- |
| `server.mjs`, `lib/` | Reusable OpenCode 2 connection, monitoring API, session state and event processing |
| `public/` | Reference web client consuming the monitoring API |
| `.env.example`, `lib/config.mjs`, `scripts/config.mjs`, `systemd/` | Shared configuration and general Linux deployment |
| `wallpaper/` | Optional native postmarketOS/Phosh renderer and installer |
| `autostart/` | Optional graphical/mobile helpers |
| `scripts/`, `test/`, `docs/` | Diagnostics, automated tests and development documentation |

## Project status and validation

This public snapshot is version **0.9.0-dev.3**. The original device validation passed with two expected warnings: model context limits were not recognized and legacy quota exports were unavailable. The public export itself requires independent deployment validation; broad Linux distribution compatibility is an architectural goal, not a claim of testing every distribution.

Token totals cover a limited recent-message window; they are not a complete billing report.

```sh
npm run check
```

See the [data source reference](docs/DATA-SOURCES.md), [device tests](docs/DEVICE-TESTS.md) and [runtime acceptance checks](docs/MILESTONE-A-ACCEPTANCE.md).

## License

See [LICENSE](LICENSE).
