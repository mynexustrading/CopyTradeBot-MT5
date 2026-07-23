//+------------------------------------------------------------------+
//| IdempotencyKeyBuilder.mqh - Deterministic dedup keys per event   |
//+------------------------------------------------------------------+
#ifndef IDEMPOTENCY_KEY_BUILDER_MQH
#define IDEMPOTENCY_KEY_BUILDER_MQH

#include "TradeEventDTO.mqh"

//+------------------------------------------------------------------+
//| Build idempotency keys using the following rules:                 |
//|                                                                   |
//| Every published event is an executed deal, so account + deal ticket
//| is a stable and deterministic key.
//+------------------------------------------------------------------+
class CIdempotencyKeyBuilder
{
public:
   static string Build(long account,
                       ENUM_BUSINESS_EVENT event_type,
                       const NormalizedTradeEventCandidate &c)
   {
      string acct = IntegerToString(account);

      return acct + "|" + IntegerToString((long)c.deal_ticket);
   }
};

#endif
