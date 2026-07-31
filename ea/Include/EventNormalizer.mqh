//+------------------------------------------------------------------+
//| EventNormalizer.mqh - Normalize executed Vantage deals           |
//+------------------------------------------------------------------+
#ifndef EVENT_NORMALIZER_MQH
#define EVENT_NORMALIZER_MQH

#include "TradeEventDTO.mqh"

class CEventNormalizer
{
public:
   static bool Normalize(const MqlTradeTransaction &trans,
                         const MqlTradeRequest &request,
                         const MqlTradeResult &result,
                         NormalizedTradeEventCandidate &candidate)
   {
      // The automated signal bot publishes executions only. Order placement,
      // editing, cancellation and position-modification callbacks are ignored.
      if(trans.type != TRADE_TRANSACTION_DEAL_ADD || trans.deal == 0)
         return false;

      ZeroMemory(candidate);
      candidate.trans_type   = trans.type;
      candidate.order_type  = trans.order_type;
      candidate.order_ticket = trans.order;
      candidate.deal_ticket = trans.deal;
      candidate.position_id = trans.position;
      candidate.sl          = trans.price_sl;
      candidate.tp          = trans.price_tp;
      candidate.has_deal    = true;

      if(!HistoryDealSelect(candidate.deal_ticket))
         return false;

      candidate.deal_type   = (ENUM_DEAL_TYPE)HistoryDealGetInteger(candidate.deal_ticket, DEAL_TYPE);
      candidate.deal_entry  = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(candidate.deal_ticket, DEAL_ENTRY);
      candidate.deal_reason = (ENUM_DEAL_REASON)HistoryDealGetInteger(candidate.deal_ticket, DEAL_REASON);
      candidate.symbol      = HistoryDealGetString(candidate.deal_ticket, DEAL_SYMBOL);
      candidate.volume      = HistoryDealGetDouble(candidate.deal_ticket, DEAL_VOLUME);
      candidate.price       = HistoryDealGetDouble(candidate.deal_ticket, DEAL_PRICE);
      candidate.magic       = HistoryDealGetInteger(candidate.deal_ticket, DEAL_MAGIC);
      candidate.raw_magic   = candidate.magic;
      candidate.opening_magic = candidate.magic;
      candidate.comment     = HistoryDealGetString(candidate.deal_ticket, DEAL_COMMENT);
      candidate.position_id = (ulong)HistoryDealGetInteger(candidate.deal_ticket, DEAL_POSITION_ID);
      candidate.time_msc    = HistoryDealGetInteger(candidate.deal_ticket, DEAL_TIME_MSC);
      candidate.trans_time  = (datetime)(candidate.time_msc / 1000);
      candidate.reason_string = EnumToString(candidate.deal_reason);

      if(candidate.deal_type == DEAL_TYPE_BUY)
         candidate.direction = "BUY";
      else if(candidate.deal_type == DEAL_TYPE_SELL)
         candidate.direction = "SELL";
      else
         return false;

      // Exit deal direction is opposite to the position direction.
      if(candidate.deal_entry == DEAL_ENTRY_OUT ||
         candidate.deal_entry == DEAL_ENTRY_OUT_BY)
      {
         candidate.direction =
            candidate.deal_type == DEAL_TYPE_BUY ? "SELL" : "BUY";
         candidate.opening_magic =
            ResolveOpeningStrategyMagic(candidate.position_id);
      }

      candidate.has_position =
         candidate.position_id > 0 &&
         PositionSelectByTicket(candidate.position_id);

      if(candidate.has_position)
      {
         candidate.open_price = PositionGetDouble(POSITION_PRICE_OPEN);
         candidate.total_volume = PositionGetDouble(POSITION_VOLUME);
         if(candidate.sl == 0.0)
            candidate.sl = PositionGetDouble(POSITION_SL);
         if(candidate.tp == 0.0)
            candidate.tp = PositionGetDouble(POSITION_TP);
      }
      else if(candidate.position_id > 0)
      {
         LoadClosedPositionContext(candidate);
      }

      return true;
   }

   static long ResolveOpeningStrategyMagic(const ulong positionId)
   {
      if(positionId == 0 || !HistorySelectByPosition(positionId))
         return 0;

      int totalDeals = HistoryDealsTotal();
      for(int i = 0; i < totalDeals; i++)
      {
         ulong ticket = HistoryDealGetTicket(i);
         if(ticket == 0)
            continue;
         ENUM_DEAL_ENTRY entry =
            (ENUM_DEAL_ENTRY)HistoryDealGetInteger(ticket, DEAL_ENTRY);
         if(entry == DEAL_ENTRY_IN || entry == DEAL_ENTRY_INOUT)
            return HistoryDealGetInteger(ticket, DEAL_MAGIC);
      }
      return 0;
   }

private:
   static void LoadClosedPositionContext(
      NormalizedTradeEventCandidate &candidate)
   {
      if(!HistorySelectByPosition(candidate.position_id))
      {
         candidate.total_volume = candidate.volume;
         return;
      }

      int total_deals = HistoryDealsTotal();
      for(int i = 0; i < total_deals; i++)
      {
         ulong ticket = HistoryDealGetTicket(i);
         if(ticket == 0)
            continue;
         ENUM_DEAL_ENTRY entry =
            (ENUM_DEAL_ENTRY)HistoryDealGetInteger(ticket, DEAL_ENTRY);
         if(entry == DEAL_ENTRY_IN)
         {
            candidate.open_price =
               HistoryDealGetDouble(ticket, DEAL_PRICE);
            break;
         }
      }
      candidate.total_volume = candidate.volume;
   }
};

#endif
