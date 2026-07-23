# Nexus Personal Signal Bot for MT5

This project publishes Ryan's discretionary Taurex account activity to
Telegram and Discord. It is separate from the Vantage ICT/SMC automated
strategy and from the Vantage-to-Taurex trade copier.

## Runtime identity

- CrossOver bottle: `MetaTrader 5 - Taurex (Personal)`
- Relay port: `3002`
- MT5 EA: `Nexus_Personal_Signal_Relay.mq5`
- MT5 include folder: `NexusPersonalSignalBot`
- LaunchAgent: `com.nexus.personal-signal-relay`
- Telegram destination: official signal channel
- Discord destination: configured webhook in `relay/.env`
- Live account: Taurex Personal `120030322`

## Telegram stickers

The relay sends native Telegram stickers from the
`Nexus Trading Club 纽克斯俱乐部` pack using Telegram file IDs. It does not
upload PNG images. For every mapped signal, the sticker is delivered first and
the formatted text is delivered second. If the sticker fails, the text is not
published and the event remains retryable.

The personal workflow supports:

- BUY and SELL executions;
- direction-specific add-layer signals;
- pending BUY/SELL limit and stop entries;
- pending BUY/SELL limit and stop updates and cancellations;
- move-SL-to-breakeven and break-even exits;
- TP1 through TP5 partial-profit tiers;
- full TP, SL hit, and manual cut-loss outcomes.

Every personal notification starts with bold `🤵‍♂️ Ryan's Signal 信号`. The first
hashtag follows the traded symbol, for example `#XAUUSD` or `#BTCUSD`, followed
by `#NexusTradingClub #ICTSMC`. A pending
order fill publishes only its BUY/SELL LIMIT/STOP ACTIVATED signal; the
corresponding MT5 deal-open
callback is retained internally for position history but does not publish a
second BUY NOW/SELL NOW notification.

Pending-order and position protection changes use the native TP/SL Set sticker.
Pending cancellations use four direction- and order-type-specific stickers:
BUY LIMIT, BUY STOP, SELL LIMIT, and SELL STOP Cancelled.

For pending-order updates, the relay compares the latest order state with the
previous stored state. Entry-only changes use the dedicated BUY/SELL
LIMIT/STOP Entry Updated sticker. Any SL or TP change uses the TP/SL Set
sticker, including an update that changes entry and protection together.

Broker-split opening fills are merged when they share the same MT5 order ticket
and position and arrive within two seconds. The first message is edited to the
combined volume and weighted position entry; no second sticker is sent.
Different order tickets remain genuine add-position signals.

Broker-split closing fills are also aggregated. Telegram and Discord both edit
the original message so PIPS, Closed Volume, and Total PIPS stay aligned across
channels. Aggregation preserves the widest custom MFE range from all fragments
instead of letting a later close fragment overwrite it with a smaller range.

Protective moves to entry publish `Break-Even Set` at 20 PIPS or below. Once
the trade has floated more than 20 PIPS, the same Stop Loss-to-Break-Even update
publishes the TP1 sticker and `TP1: Stop Loss to Break-Even` text. If TP1 is
followed by a break-even update within 120 seconds, the existing TP1 text is
edited to show that protection without publishing another sticker or message.

Personal partial-profit tiers are TP1 `>20–<40`, TP2 `40–<90`, TP3 `90–<140`,
TP4 `140–<190`, and TP5 `190–<240` pips. TP6 begins at 240 pips and remains
deferred.

Messages remember the original position size but never expose Ryan's actual
lots. English position sizes are always percentages, with Chinese wording for
clean fractions such as `25% 四分之一` and `50% 一半`; arbitrary sizes such as
`2.5%` and `0.5%` remain precise percentage-only values. Full TP displays the
final closing volume as a percentage of the original position, after accounting
for earlier partial profits. XAUUSD uses `$1 = 10 pips`.

Partial Stop Loss uses sticker #23. Layered hedging-account positions that hit
the same Stop Loss are combined when symbol, direction, protective Stop Loss,
and a five-second arrival window match. The final message keeps each entry and
its individual PIPS result while publishing only one sticker and one text. If
the layer group nets out near zero, it is classified as `Break-Even Hit` instead
of `Stop Loss Hit`.

## Custom MFE tracking

The personal MT5 EA tracks Ryan's custom MFE as the full live price range from
the lowest closeable price to the highest closeable price while the position
remains open. For BUY positions it tracks BID; for SELL positions it tracks
ASK. It consumes broker ticks every 250 ms and persists each position's extrema
in MT5 terminal global variables so normal terminal or EA restarts retain the
range.

The result is displayed as `Total PIPS 总盈利点` only on Break-Even Hit and Full
TP messages. It is not shown on
partial TP or normal stop-loss messages. Layered net-flat Break-Even Hit also
uses this custom low-to-high range. XAUUSD range is converted at `$1 = 10 pips`
and rounded to the nearest five pips: `192 → 190`, `193 → 195`.

Personal TP stickers retain the existing pip-tier behavior. This differs from
the Vantage automated bot, whose exits follow the ICT/SMC EA's strategy class
and realized TP sequence.

## MT5 installation

Copy:

- `ea/Experts/Nexus_Personal_Signal_Relay.mq5` to `MQL5/Experts/`;
- all files from `ea/Include/` to `MQL5/Include/NexusPersonalSignalBot/`.

Compile the EA in MetaEditor. In personal Taurex MT5, allow WebRequest access
to `http://127.0.0.1:3002`, enable Algo Trading, and attach the EA to one chart.

## Relay

The relay reads `relay/.env`. Build and start it from `relay`:

```bash
npm run build
npm start
```

The official Telegram signal channel is active. A real MT5 test trade confirmed
the end-to-end MT5 → relay → Telegram path. Discord embed delivery is approved
for production through the configured webhook.

On this Mac, the relay is installed as the LaunchAgent
`com.nexus.personal-signal-relay`. It starts at login, restarts automatically,
listens only on `127.0.0.1:3002`, and exposes `/health` for local verification.

MT5 still has to be open under the `MetaTrader 5 - Taurex (Personal)`
CrossOver bottle, Algo Trading must be enabled, WebRequest must allow
`http://127.0.0.1:3002`, and the MT5 EA must be attached to exactly one chart.
