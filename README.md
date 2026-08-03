# Nexus Automated Signal Bot for MT5

This project publishes executed trades from the approved Vantage live-account
test strategies to Telegram and Discord. It is not a trade copier.

## Locked source

- Account: `33940088`
- Strategy magics: `190055` (ICT 5M), `191153` (ICT 15M), and `190231` (FOMO 30M)
- Relay port: `3001`
- MT5 EA: `Nexus_Vantage_Signal_Relay.mq5`
- MT5 include folder: `NexusAutomatedSignalBot`

The account and strategy-magic restrictions are enforced by both the MT5 EA and
relay. Events from any other magic are rejected.

## Strategy labels and FOMO warning

Every signal header identifies its source strategy: `(ICT 5M)`, `(ICT 15M)`,
or `(FOMO 30M)`. Telegram and Discord use the same label. FOMO 30M signals
also include this member-facing note above the standard educational disclaimer:

> ⚠️ FOMO 30M uses a wider technical Stop Loss to allow for 30-minute market
> volatility. Risk is managed through position sizing; trade responsibly.

## Published signals

- BUY or SELL after an entry is executed
- TP1 partial profit
- TP2 partial profit when used
- Full TP when the strategy closes all remaining volume
- Stop-loss or break-even exit

ICT 5M and ICT 15M entries carry the strategy's final enabled Take Profit as
a broker-side TP, and the same non-zero TP is written in the member signal.
FOMO 30M keeps its existing dynamic full-TP trading behavior unchanged.

Order placement and management callbacks are not part of this codebase. The
bot observes executed deals only.

## Strategy exit model

The v2.16 strategy uses close sequence, not pip ranges:

| Setup | TP1 | TP2 | TP3 |
|---|---:|---:|---:|
| Continuation | Close 40% | Close 30% | Close all remaining |
| Counter-trend | Close 50% | Close all remaining | Disabled |

At the default `0.05` lots and a `0.01` lot step, the strategy floors partial
volumes:

- continuation: `0.02`, then `0.01`, then final `0.02`;
- counter-trend: `0.02`, then final `0.03`.

The `0.05` fixed lot is the strategy's starting size. The hard equity-risk cap,
soft daily-loss guard, and next-active-day cooldown may reduce the submitted
volume to protect the account. This guarded behavior is intentional and remains
part of the approved v2.16 baseline.

Counter-trend TP1 moves the remaining Stop Loss to Break-Even. Final TP messages
show the final closing volume as a percentage of the original entry volume.

The relay assigns TP1/TP2 from the realized partial-close sequence and carries
the entry's continuation/counter-trend class into its exit notifications. The
final profitable close always uses the matching native Full TP sticker.

Manual exit deals are published only when the notifier can correlate the
position to an opening deal from one of the three approved strategy magics.
Uncorrelated manual trades remain rejected.

## Telegram stickers

The relay sends native Telegram stickers from the
`Nexus Trading Club 纽克斯俱乐部` pack using Telegram file IDs. It does not
upload PNG images. Continuation and counter-trend trades use distinct TP
stickers. For every mapped signal, the sticker is delivered before its text.
If the sticker fails, the text is withheld and the event remains retryable.
Every automated notification starts with bold `🤖 ICT EA Signal 信号` and the
strategy label. Its first hashtag follows the traded symbol, followed by
`#NexusTradingClub #ICTSMC`.

## MT5 installation

Copy:

- `ea/Experts/Nexus_Vantage_Signal_Relay.mq5` to `MQL5/Experts/`;
- all files from `ea/Include/` to `MQL5/Include/NexusAutomatedSignalBot/`.

Compile the EA in MetaEditor. In Vantage MT5, allow WebRequest access to
`http://127.0.0.1:3001`, enable Algo Trading, and attach the EA to one chart.

## Relay

The relay reads `relay/.env`. Build and start it from the `relay` directory:

```bash
npm run build
npm start
```

The current Telegram destination is the official signal channel. Discord is
enabled through `DISCORD_WEBHOOK_URL` in `relay/.env`.

Production service:

```text
LaunchAgent: com.nexus.automated-signal-relay
RunAtLoad: true
KeepAlive: true
Health: http://127.0.0.1:3001/health
```

The LaunchAgent starts after macOS login and restarts automatically. MT5 still
has to be open under the Vantage CrossOver bottle, Algo Trading must be enabled,
WebRequest must allow `http://127.0.0.1:3001`, and the MT5 EA must be attached
to exactly one chart.

The relay listener is explicitly bound to `127.0.0.1`; it must not listen on a
public or data-centre network interface.

## Current Deployment Status

```text
EA source and compiled EX5: present in the Vantage bottle
Expected Vantage account: 33940088
Expected strategy magics: 190055 (ICT 5M), 191153 (ICT 15M), 190231 (FOMO 30M)
Telegram destination: official signal channel
Discord destination: configured webhook
Discord format: production-approved embed cards
Relay port 3001: running through com.nexus.automated-signal-relay
Validation: 58 tests passed, 1 intentionally skipped
```

Telegram formats and stickers are approved. Discord formats are approved for
production and use embeds instead of server stickers. Discord failures are
isolated from Telegram so they cannot create duplicate Telegram signals.
Broker-split closes edit the original Telegram and Discord messages so both
channels stay aligned after partial or full close fragmentation.
Retries received while the first Telegram delivery is still pending return a
retryable failure; they are never reported as successfully delivered
duplicates.

After changing the notifier's approved magic list, compile
`Nexus_Vantage_Signal_Relay.mq5` in the Vantage MetaEditor before relying on
new strategy events. The relay server can format all three approved sources,
but the attached MT5 notifier does not load source changes until its EX5 is
rebuilt.
