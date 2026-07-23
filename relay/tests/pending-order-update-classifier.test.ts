import { describe, expect, it } from "vitest";
import { classifyPendingOrderUpdate } from
  "../src/domain/pending-order-update-classifier.js";
import { buildPayload } from "./helpers.js";

describe("pending order update classifier", () => {
  const previous = buildPayload({
    event_type: "PENDING_ORDER_CREATED",
    price: 4164,
    sl: 4156,
    tp: 4180,
  });

  it("separates entry-only changes from protection changes", () => {
    expect(classifyPendingOrderUpdate(
      buildPayload({ ...previous, price: 4165 }),
      previous,
    )).toMatchObject({
      entryChanged: true,
      stopLossChanged: false,
      takeProfitChanged: false,
    });

    expect(classifyPendingOrderUpdate(
      buildPayload({ ...previous, sl: 4158, tp: 4184 }),
      previous,
    )).toMatchObject({
      entryChanged: false,
      stopLossChanged: true,
      takeProfitChanged: true,
    });
  });

  it("stays conservative when no previous state exists", () => {
    expect(classifyPendingOrderUpdate(previous, null)).toEqual({
      entryChanged: false,
      stopLossChanged: false,
      takeProfitChanged: false,
      hasPreviousState: false,
    });
  });
});
