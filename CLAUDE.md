# Automated Signal Relay Agent Contract

This is a live Nexus Lab service. It receives Vantage strategy events on port
`3001` and publishes approved Telegram and Discord signals.

## Read first

1. `README.md` for the current service behavior and validation commands.
2. `relay/package.json` for supported build and test scripts.
3. The parent Nexus owner file
   `../../../records/OPERATIONS_STATUS.md` for accounts, ports and current status.

## Guardrails

- Expected MT5 account: Vantage `22503452`; expected strategy magic: `190055`.
- Do not attach the relay EA to extra charts or change live routing without
  Ryan's explicit approval.
- Never print, move or commit `.env`, databases, logs, backups or live tokens.
- Preserve Telegram and Discord message parity, deduplication, partial-close
  aggregation and approved sticker behavior.
- Diagnose before changing. A review request does not authorize a live change.
- Build and test source changes before restarting the LaunchAgent.

## Validation

From `relay/`, use the package-manager scripts defined in `package.json`, then
verify `curl -fsS http://127.0.0.1:3001/health` and
`launchctl print gui/$(id -u)/com.nexus.automated-signal-relay`.

This folder is an independent Git repository. Commit here separately; a commit
in the parent Nexus repository does not include this source tree.
