/** A new start date keeps a single-day filter on that day and avoids inverted ranges. */
export function changeShipmentDate(from: string, current: { from: string; to: string }) {
  const singleDay = current.from === current.to;
  return {
    from,
    to: singleDay || !current.to || (!!from && current.to < from) ? from : current.to,
  };
}

/** Include open shipments from previous days whenever the active date filter covers today. */
export function shouldIncludeOpenCarryover(dates: { from: string; to: string }, today: string): boolean {
  return Boolean(dates.from) && dates.from <= today && (!dates.to || dates.to >= today);
}

/** True when an open shipment is shown as a carryover from before the selected start date. */
export function isCarryoverShipment(
  shipment: { etaDate?: string | null; ataDate?: string | null; status?: string | null },
  dateFrom: string,
): boolean {
  if (!dateFrom || shipment.status === "Abgefertigt" || shipment.status === "Storniert") return false;
  const inRangeFrom = Boolean((shipment.etaDate && shipment.etaDate >= dateFrom) || (shipment.ataDate && shipment.ataDate >= dateFrom));
  if (inRangeFrom) return false;
  return Boolean((shipment.etaDate && shipment.etaDate < dateFrom) || (shipment.ataDate && shipment.ataDate < dateFrom));
}
