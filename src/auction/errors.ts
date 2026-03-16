export class BidConflictError extends Error {
  constructor(message = "Lot is processing another bid. Retry.") {
    super(message);
  }
}

export class BidValidationError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class LotStateError extends BidValidationError {
  constructor(message = "Lot is not accepting bids.") {
    super(message);
  }
}
