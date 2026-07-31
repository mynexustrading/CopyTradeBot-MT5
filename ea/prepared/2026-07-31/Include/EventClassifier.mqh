//+------------------------------------------------------------------+
//| EventClassifier.mqh - Classify executed Vantage deals            |
//+------------------------------------------------------------------+
#ifndef EVENT_CLASSIFIER_MQH
#define EVENT_CLASSIFIER_MQH

#include "TradeEventDTO.mqh"

class CEventClassifier
{
public:
   static ENUM_BUSINESS_EVENT Classify(
      const NormalizedTradeEventCandidate &candidate)
   {
      if(candidate.trans_type != TRADE_TRANSACTION_DEAL_ADD ||
         !candidate.has_deal)
         return BE_NONE;

      if(candidate.deal_type != DEAL_TYPE_BUY &&
         candidate.deal_type != DEAL_TYPE_SELL)
         return BE_NONE;

      if(candidate.deal_entry == DEAL_ENTRY_IN)
         return BE_POSITION_OPENED;

      if(candidate.deal_entry != DEAL_ENTRY_OUT &&
         candidate.deal_entry != DEAL_ENTRY_OUT_BY &&
         candidate.deal_entry != DEAL_ENTRY_INOUT)
         return BE_NONE;

      if(candidate.deal_reason == DEAL_REASON_SL)
         return BE_STOP_LOSS_TRIGGERED;
      if(candidate.deal_reason == DEAL_REASON_TP)
         return BE_TAKE_PROFIT_TRIGGERED;
      if(candidate.has_position)
         return BE_POSITION_PARTIALLY_CLOSED;
      return BE_POSITION_CLOSED;
   }
};

#endif
