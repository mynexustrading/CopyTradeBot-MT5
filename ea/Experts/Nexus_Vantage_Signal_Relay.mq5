//+------------------------------------------------------------------+
//| Nexus Vantage Signal Relay - ICT/SMC trade notifications          |
//+------------------------------------------------------------------+
#property copyright "Nexus Automated Signal Bot"
#property link      ""
#property version   "1.00"
#property strict

#include <NexusAutomatedSignalBot/Enums.mqh>
#include <NexusAutomatedSignalBot/TradeEventDTO.mqh>
#include <NexusAutomatedSignalBot/EventNormalizer.mqh>
#include <NexusAutomatedSignalBot/EventClassifier.mqh>
#include <NexusAutomatedSignalBot/IdempotencyKeyBuilder.mqh>
#include <NexusAutomatedSignalBot/JsonSerializer.mqh>
#include <NexusAutomatedSignalBot/WebhookClient.mqh>
#include <NexusAutomatedSignalBot/RetryQueue.mqh>
#include <NexusAutomatedSignalBot/Logger.mqh>

//--- Input parameters
input string   InpRelayURL     = "http://127.0.0.1:3001/webhooks/mt5/events";    // Vantage relay webhook URL
input string   InpWebhookSecret = "nexus";                                       // HMAC shared secret
input string   InpTerminalID   = "vantage-33940088-mac";                         // Terminal identifier
input long     InpExpectedLogin = 33940088;                                      // Required Vantage account
input int      InpTimerSeconds = 5;                                            // Retry timer interval (seconds)
input int      InpTimeout      = 5000;                                         // HTTP timeout (ms)

//--- Module instances
CWebhookClient g_webhook;
CRetryQueue    g_retryQueue;

//--- Local dedup cache (recent idempotency keys)
#define DEDUP_CACHE_SIZE 256
string g_dedupCache[DEDUP_CACHE_SIZE];
int    g_dedupIndex = 0;

//+------------------------------------------------------------------+
//| Expert initialization                                             |
//+------------------------------------------------------------------+
int OnInit()
{
   long account = AccountInfoInteger(ACCOUNT_LOGIN);
   if(InpExpectedLogin > 0 && account != InpExpectedLogin)
   {
      CLogger::Warn("EA", StringFormat("Wrong account: expected=%I64d actual=%I64d",
                                        InpExpectedLogin, account));
      return INIT_PARAMETERS_INCORRECT;
   }

   g_webhook.Init(InpRelayURL, InpWebhookSecret, InpTimeout);
   g_retryQueue.Init(&g_webhook);

   // Start timer for retry queue processing
   EventSetTimer(InpTimerSeconds);

   // Initialize dedup cache
   for(int i = 0; i < DEDUP_CACHE_SIZE; i++)
      g_dedupCache[i] = "";

   CLogger::Info("EA", StringFormat("Initialized: url=%s terminal=%s timer=%ds",
                                     InpRelayURL, InpTerminalID, InpTimerSeconds));
   return INIT_SUCCEEDED;
}

//+------------------------------------------------------------------+
//| Expert deinitialization                                           |
//+------------------------------------------------------------------+
void OnDeinit(const int reason)
{
   EventKillTimer();
   CLogger::Info("EA", StringFormat("Deinitialized: reason=%d queue_depth=%d",
                                     reason, g_retryQueue.Count()));
}

//+------------------------------------------------------------------+
//| Timer handler - process retry queue                               |
//+------------------------------------------------------------------+
void OnTimer()
{
   g_retryQueue.ProcessRetries();
}

//+------------------------------------------------------------------+
//| Trade transaction handler - main entry point                      |
//+------------------------------------------------------------------+
void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
{
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD)
      return;

   //--- Log receipt
   CLogger::LogTransactionReceived(trans.type, trans.order, trans.deal, trans.position);

   //--- Step 1: Normalize
   NormalizedTradeEventCandidate candidate;
   if(!CEventNormalizer::Normalize(trans, request, result, candidate))
   {
      CLogger::Warn("EA", "Normalization failed, skipping");
      return;
   }

   // Manual exit deals may carry magic 0. Correlate them only when the
   // position's opening deal proves ownership by an approved strategy.
   if(!IsApprovedStrategyMagic(candidate.magic) &&
      IsApprovedStrategyMagic(candidate.opening_magic))
      candidate.magic = candidate.opening_magic;

   // Vantage notifier is restricted to approved live-account test strategies.
   if(!IsApprovedStrategyMagic(candidate.magic))
   {
      CLogger::LogRejectedExecution(candidate.deal_ticket,
                                    candidate.position_id,
                                    candidate.deal_entry,
                                    "unapproved_strategy_magic",
                                    candidate.raw_magic,
                                    candidate.opening_magic);
      return;
   }

   //--- Step 2: Classify
   ENUM_BUSINESS_EVENT event_type = CEventClassifier::Classify(candidate);

   if(event_type == BE_NONE)
      return;

   // Publish the strategy's opening deal and realized exit deals only.
   if(event_type != BE_POSITION_OPENED &&
      event_type != BE_POSITION_PARTIALLY_CLOSED &&
      event_type != BE_POSITION_CLOSED &&
      event_type != BE_STOP_LOSS_TRIGGERED &&
      event_type != BE_TAKE_PROFIT_TRIGGERED)
      return;

   //--- Step 3: Build idempotency key
   long account = AccountInfoInteger(ACCOUNT_LOGIN);
   string idempotency_key = CIdempotencyKeyBuilder::Build(account, event_type, candidate);

   //--- Step 4: Local dedup check
   if(IsDuplicate(idempotency_key))
   {
      CLogger::Info("EA", "Duplicate suppressed: " + idempotency_key);
      return;
   }

   //--- Step 5: Build classified event
   ClassifiedTradeEvent evt;
   BuildClassifiedEvent(evt, event_type, idempotency_key, account, candidate);

   //--- Log classification
   CLogger::LogClassification(event_type, evt.symbol, idempotency_key);

   //--- Step 6: Serialize and send
   string json = CJsonSerializer::Serialize(evt);

   ENUM_DELIVERY_STATUS status = g_webhook.Send(json, idempotency_key);

   //--- Step 7: Handle delivery result
   if(status == DS_SUCCESS)
   {
      AddToDedup(idempotency_key);
   }
   else if(status == DS_RETRYABLE_FAILURE)
   {
      // Immediate retry (attempt 0 was the initial send)
      status = g_webhook.Send(json, idempotency_key);
      if(status == DS_SUCCESS)
      {
         AddToDedup(idempotency_key);
      }
      else
      {
         g_retryQueue.Enqueue(json, idempotency_key, 1);
         AddToDedup(idempotency_key);  // Prevent re-emission from new callbacks
      }
   }
   else
   {
      // Non-retryable: log and drop
      CLogger::Error("EA", "Non-retryable failure, dropping: " + idempotency_key);
   }
}

//+------------------------------------------------------------------+
//| Only the approved Vantage live-account test strategies publish. |
//+------------------------------------------------------------------+
bool IsApprovedStrategyMagic(const long magic)
{
   return magic == 190055 ||  // ICT 5M v2.18
          magic == 191153 ||  // ICT 15M v0.3
          magic == 190231;    // FOMO 30M v0.2
}

//+------------------------------------------------------------------+
//| Build the final classified event from normalized candidate        |
//+------------------------------------------------------------------+
void BuildClassifiedEvent(ClassifiedTradeEvent &evt,
                          ENUM_BUSINESS_EVENT event_type,
                          string idempotency_key,
                          long account,
                          const NormalizedTradeEventCandidate &c)
{
   evt.event_type       = event_type;
   evt.idempotency_key  = idempotency_key;
   evt.source           = "mt5-ea";
   evt.account          = account;
   evt.server           = AccountInfoString(ACCOUNT_SERVER);
   evt.terminal_id      = InpTerminalID;
   evt.occurred_at      = c.trans_time;
   evt.occurred_at_msc  = c.time_msc;

   evt.symbol           = c.symbol;
   evt.position_id      = c.position_id;
   evt.order_ticket     = c.order_ticket;
   evt.deal_ticket      = c.deal_ticket;
   evt.direction        = c.direction;
   evt.volume           = c.volume;
   evt.price            = c.price;
   evt.sl               = c.sl;
   evt.tp               = c.tp;
   evt.open_price       = c.open_price;
   evt.total_volume     = c.total_volume;
   evt.reason           = c.reason_string;
   evt.comment          = c.comment;
   evt.magic            = c.magic;

   // Correlation ID: use position_id if available, else order_ticket
   if(c.position_id > 0)
      evt.correlation_id = IntegerToString((long)c.position_id);
   else if(c.order_ticket > 0)
      evt.correlation_id = IntegerToString((long)c.order_ticket);
   else
      evt.correlation_id = "";

   // Raw context for debugging
   evt.raw_trans_type   = c.trans_type;
   evt.raw_order_type   = c.order_type;
   evt.raw_deal_type    = c.deal_type;
   evt.raw_deal_entry   = c.deal_entry;
   evt.raw_deal_reason  = c.deal_reason;
}

//+------------------------------------------------------------------+
//| Local dedup: ring buffer of recent idempotency keys               |
//+------------------------------------------------------------------+
bool IsDuplicate(string key)
{
   for(int i = 0; i < DEDUP_CACHE_SIZE; i++)
   {
      if(g_dedupCache[i] == key)
         return true;
   }
   return false;
}

void AddToDedup(string key)
{
   g_dedupCache[g_dedupIndex] = key;
   g_dedupIndex = (g_dedupIndex + 1) % DEDUP_CACHE_SIZE;
}
//+------------------------------------------------------------------+
