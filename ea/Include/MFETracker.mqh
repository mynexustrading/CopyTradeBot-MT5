//+------------------------------------------------------------------+
//| MFETracker.mqh - Persisted per-position price-range tracking     |
//+------------------------------------------------------------------+
#ifndef MFE_TRACKER_MQH
#define MFE_TRACKER_MQH

#define MFE_TRACKER_CAPACITY 128

struct MFETrackerEntry
{
   ulong  position_id;
   string symbol;
   long   position_type;
   double lowest_price;
   double highest_price;
   long   last_tick_msc;
   bool   active;
};

class CMFETracker
{
private:
   MFETrackerEntry m_entries[MFE_TRACKER_CAPACITY];

   string Key(const ulong position_id, const string suffix)
   {
      return StringFormat(
         "NXS_MFE_%I64d_%I64u_%s",
         AccountInfoInteger(ACCOUNT_LOGIN),
         position_id,
         suffix
      );
   }

   int Find(const ulong position_id)
   {
      for(int i = 0; i < MFE_TRACKER_CAPACITY; i++)
         if(m_entries[i].active && m_entries[i].position_id == position_id)
            return i;
      return -1;
   }

   int Allocate()
   {
      for(int i = 0; i < MFE_TRACKER_CAPACITY; i++)
         if(!m_entries[i].active)
            return i;
      return -1;
   }

   void Persist(const int index)
   {
      if(index < 0 || !m_entries[index].active)
         return;
      ulong position_id = m_entries[index].position_id;
      GlobalVariableSet(Key(position_id, "L"), m_entries[index].lowest_price);
      GlobalVariableSet(Key(position_id, "H"), m_entries[index].highest_price);
   }

   void ApplyPrice(const int index, const double price)
   {
      if(index < 0 || price <= 0.0)
         return;
      bool changed = false;
      if(price < m_entries[index].lowest_price)
      {
         m_entries[index].lowest_price = price;
         changed = true;
      }
      if(price > m_entries[index].highest_price)
      {
         m_entries[index].highest_price = price;
         changed = true;
      }
      if(changed)
         Persist(index);
   }

   double CloseablePrice(const MFETrackerEntry &entry, const MqlTick &tick)
   {
      if(entry.position_type == POSITION_TYPE_SELL)
         return tick.ask;
      return tick.bid;
   }

   void UpdateOne(const int index)
   {
      MqlTick ticks[];
      int copied = CopyTicks(
         m_entries[index].symbol,
         ticks,
         COPY_TICKS_INFO,
         (ulong)(m_entries[index].last_tick_msc + 1),
         2000
      );

      if(copied > 0)
      {
         for(int i = 0; i < copied; i++)
            ApplyPrice(index, CloseablePrice(m_entries[index], ticks[i]));
         m_entries[index].last_tick_msc = ticks[copied - 1].time_msc;
         return;
      }

      MqlTick current;
      if(SymbolInfoTick(m_entries[index].symbol, current))
      {
         ApplyPrice(index, CloseablePrice(m_entries[index], current));
         m_entries[index].last_tick_msc = current.time_msc;
      }
   }

public:
   void Init()
   {
      for(int i = 0; i < MFE_TRACKER_CAPACITY; i++)
         m_entries[i].active = false;

      for(int i = 0; i < PositionsTotal(); i++)
      {
         ulong ticket = PositionGetTicket(i);
         if(ticket > 0)
            Ensure(ticket);
      }
   }

   int Ensure(const ulong position_id)
   {
      int existing = Find(position_id);
      if(existing >= 0)
         return existing;
      if(!PositionSelectByTicket(position_id))
         return -1;

      int index = Allocate();
      if(index < 0)
         return -1;

      string symbol = PositionGetString(POSITION_SYMBOL);
      double entry_price = PositionGetDouble(POSITION_PRICE_OPEN);
      long position_type = PositionGetInteger(POSITION_TYPE);

      m_entries[index].position_id = position_id;
      m_entries[index].symbol = symbol;
      m_entries[index].position_type = position_type;
      m_entries[index].lowest_price = entry_price;
      m_entries[index].highest_price = entry_price;
      m_entries[index].last_tick_msc = 0;
      m_entries[index].active = true;

      string low_key = Key(position_id, "L");
      string high_key = Key(position_id, "H");
      if(GlobalVariableCheck(low_key) && GlobalVariableCheck(high_key))
      {
         double saved_low = GlobalVariableGet(low_key);
         double saved_high = GlobalVariableGet(high_key);
         if(saved_low > 0.0 && saved_high >= saved_low)
         {
            m_entries[index].lowest_price = saved_low;
            m_entries[index].highest_price = saved_high;
         }
      }

      MqlTick current;
      if(SymbolInfoTick(symbol, current))
      {
         ApplyPrice(index, CloseablePrice(m_entries[index], current));
         m_entries[index].last_tick_msc = current.time_msc;
      }
      Persist(index);
      return index;
   }

   void CaptureExecution(
      const ulong position_id,
      const string symbol,
      const string direction,
      const double entry_price,
      const double execution_price
   )
   {
      int index = Ensure(position_id);
      if(index < 0)
      {
         index = Allocate();
         if(index < 0)
            return;
         m_entries[index].position_id = position_id;
         m_entries[index].symbol = symbol;
         m_entries[index].position_type =
            direction == "SELL" ? POSITION_TYPE_SELL : POSITION_TYPE_BUY;
         m_entries[index].lowest_price =
            entry_price > 0.0 ? entry_price : execution_price;
         m_entries[index].highest_price =
            entry_price > 0.0 ? entry_price : execution_price;
         m_entries[index].last_tick_msc = 0;
         m_entries[index].active = true;
      }
      ApplyPrice(index, execution_price);
   }

   void Update()
   {
      for(int i = 0; i < PositionsTotal(); i++)
      {
         ulong ticket = PositionGetTicket(i);
         if(ticket > 0)
            Ensure(ticket);
      }

      for(int i = 0; i < MFE_TRACKER_CAPACITY; i++)
         if(m_entries[i].active && PositionSelectByTicket(m_entries[i].position_id))
            UpdateOne(i);
   }

   bool GetRange(
      const ulong position_id,
      double &lowest_price,
      double &highest_price
   )
   {
      int index = Find(position_id);
      if(index < 0)
         return false;
      lowest_price = m_entries[index].lowest_price;
      highest_price = m_entries[index].highest_price;
      return lowest_price > 0.0 && highest_price >= lowest_price;
   }

   void Remove(const ulong position_id)
   {
      int index = Find(position_id);
      if(index >= 0)
         m_entries[index].active = false;
      GlobalVariableDel(Key(position_id, "L"));
      GlobalVariableDel(Key(position_id, "H"));
   }

   void Flush()
   {
      for(int i = 0; i < MFE_TRACKER_CAPACITY; i++)
         if(m_entries[i].active)
            Persist(i);
      GlobalVariablesFlush();
   }
};

#endif
