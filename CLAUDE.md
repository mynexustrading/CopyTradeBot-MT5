# Personal Signal Relay Agent Contract

This is a live Nexus Lab service. It receives Ryan's personal Taurex trade
events on port `3002` and publishes approved Telegram and Discord signals.

## Read first

1. `README.md` for the current service behavior and validation commands.
2. `relay/package.json` for supported build and test scripts.
3. The parent Nexus owner file
   `../../../records/OPERATIONS_STATUS.md` for accounts, ports and current status.

## Guardrails

- Expected MT5 account: Taurex personal `120030322`. Never mix it with copier
  slave account `120030324`.
- Do not attach the relay EA to extra charts or change live routing without
  Ryan's explicit approval.
- Never print, move or commit `.env`, databases, logs, backups or live tokens.
- Preserve broker-split close aggregation, MFE ranges, Break-Even/TP1 wording,
  Telegram/Discord parity and approved sticker behavior.
- Diagnose before changing. A review request does not authorize a live change.
- Build and test source changes before restarting the LaunchAgent.

## Validation

From `relay/`, use the package-manager scripts defined in `package.json`, then
verify `curl -fsS http://127.0.0.1:3002/health` and
`launchctl print gui/$(id -u)/com.nexus.personal-signal-relay`.

This folder is an independent Git repository. Commit here separately; a commit
in the parent Nexus repository does not include this source tree.
