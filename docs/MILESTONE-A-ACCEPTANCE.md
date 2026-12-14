# OpenMonitorMobile — runtime acceptance checks

CI validates the code, while the runtime acceptance check validates the deployed installation.

## Deploy current main

From the project checkout on the phone:

```sh
cd ~/OpenCodeMonitor
git pull
npm run check
```

If the systemd service still points to the older project directory, either copy/sync the checkout there or update the service WorkingDirectory/ExecStart first.

Ensure the root `.env` contains your intended settings. Install/update the systemd unit from the current checkout, configure its user, group and working directory as described in the README, then restart:

```sh
sudo cp systemd/moto-dashboard.service /etc/systemd/system/moto-dashboard.service
sudo systemctl daemon-reload
sudo systemctl enable --now moto-dashboard
sudo systemctl restart moto-dashboard
sleep 3
```

Set the service user, group and working directory for your own checkout as described in the [installation guide](../README.md#install-dashboard-service). A stale working directory can run an older backend.

## Run the acceptance test

```sh
python3 scripts/check-milestone-a.py
```

Required checks:

- authenticated OpenCode daemon is reachable;
- `/api/session` and `/api/session/active` return valid shapes;
- OpenCodeMonitor reports the daemon source healthy;
- authoritative session snapshot source is healthy;
- SSE event stream connects;
- `/api/sources` exposes freshness/error metadata.

Provider/context catalog validation is reported separately. Missing model context limits are reported as warnings.

Quota availability is an optional runtime check.

## Useful diagnostics after a failure

```sh
curl -s "$(node scripts/config.mjs url)/api/health"
curl -s "$(node scripts/config.mjs url)/api/sources"
curl -s "$(node scripts/config.mjs url)/api/debug"
journalctl -u moto-dashboard -n 80 --no-pager
```

No diagnostic endpoint should expose the OpenCode service password.
