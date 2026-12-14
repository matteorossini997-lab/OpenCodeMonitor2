# Optional postmarketOS / Phosh integration

This directory is a platform-specific extension, not a requirement of OpenCodeMonitor. The [general Linux web dashboard](../README.md#a--general-linux-web-dashboard) runs independently, including on headless systems. This renderer only displays that dashboard as a native Wayland wallpaper on a compatible Phosh/phoc session.

Install and start the general Linux backend first, then verify its dashboard URL before continuing.

## Why `BOTTOM`, not `BACKGROUND`

Phosh already owns a `BACKGROUND` layer surface for its static wallpaper. A second client on the same
layer can end up hidden behind Phosh's own background depending on creation/stacking order.

The renderer therefore defaults to the `BOTTOM` layer:

    BACKGROUND  -> Phosh static wallpaper
    BOTTOM      -> OpenCodeMonitor live wallpaper
    normal apps -> applications
    TOP/OVERLAY -> Phosh panels/lock UI

This keeps the dashboard visible as the wallpaper while normal applications remain above it.

You can still test:

    moto-dashboard-wallpaper --layer background

if your Phosh/phoc build behaves differently.

## Click-through

The layer surface has an empty input region, requests no keyboard focus, and reserves zero screen space.
It should not steal taps from Phosh or normal applications.

## Install on postmarketOS / Alpine

Run as your normal user:

    cd ~/OpenCodeMonitor/wallpaper
    ./install-deps.sh
    ./build.sh
    ./install.sh

Then test from a terminal opened inside Phosh:

    ./test-in-phosh.sh

The installed command is a symlink to `launch.sh` in the checkout. The launcher reads the root `.env` through the same configuration module as the backend on every start. Its URL is derived from `HOST` and `PORT`; inspect it using `node ../scripts/config.mjs wallpaper-url` from this directory. The native executable is installed as `~/.local/lib/opencodemonitor/ocm-wallpaper` and receives the resolved URL and layer. Keep the checkout in place.

When upgrading an older installation, rebuild and reinstall once to replace the old fixed-URL launcher. After changing `PORT`, restart the backend and wallpaper. No rebuild or reinstall is required. Leave `MOTO_WALLPAPER_URL` unset to follow the local port; set it in `.env` only for an intentional alternate endpoint. `MOTO_WALLPAPER_LAYER` is optional (see the [configuration guide](../README.md#configuration)).

The Node dashboard service still supplies all data and the same URL remains usable as a CodeNomad SideCar.

## Stop it

    pkill -x ocm-wallpaper

## Remove only the wallpaper integration

    ./uninstall.sh

This does not remove the dashboard backend or CodeNomad SideCar.

## Important: SSH vs Phosh session

A normal SSH shell usually does not have the Wayland session variables needed to connect to phoc.
The autostart `.desktop` starts inside Phosh and therefore inherits the correct `WAYLAND_DISPLAY`,
`XDG_RUNTIME_DIR`, and D-Bus session automatically.

The checked-in `.desktop` file is a template; `install.sh` automatically generates the real file using your home directory. If installing manually, replace `/YOUR_HOME_DIRECTORY` with your absolute home path.
