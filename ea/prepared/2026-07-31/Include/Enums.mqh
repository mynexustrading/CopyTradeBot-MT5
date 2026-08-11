//+------------------------------------------------------------------+
//| Enums.mqh - Business event types and classification enums        |
//+------------------------------------------------------------------+
#ifndef ENUMS_MQH
#define ENUMS_MQH

//--- Business event types emitted by the classifier
enum ENUM_BUSINESS_EVENT
{
   BE_NONE = 0,

   BE_POSITION_OPENED,
   BE_POSITION_PARTIALLY_CLOSED,
   BE_POSITION_CLOSED,
   BE_STOP_LOSS_TRIGGERED,
   BE_TAKE_PROFIT_TRIGGERED
};

//--- Delivery status for webhook sends
enum ENUM_DELIVERY_STATUS
{
   DS_SUCCESS = 0,
   DS_RETRYABLE_FAILURE,
   DS_NON_RETRYABLE_FAILURE,
   DS_QUEUED
};

//--- Convert business event enum to string for JSON payload
string BusinessEventToString(ENUM_BUSINESS_EVENT event)
{
   switch(event)
   {
      case BE_POSITION_OPENED:           return "POSITION_OPENED";
      case BE_POSITION_PARTIALLY_CLOSED: return "POSITION_PARTIALLY_CLOSED";
      case BE_POSITION_CLOSED:           return "POSITION_CLOSED";
      case BE_STOP_LOSS_TRIGGERED:       return "STOP_LOSS_TRIGGERED";
      case BE_TAKE_PROFIT_TRIGGERED:     return "TAKE_PROFIT_TRIGGERED";
      default:                           return "UNKNOWN";
   }
}

#endif
