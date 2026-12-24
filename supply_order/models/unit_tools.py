def to_whole_units(uom, qty, to_uom):
    """Convert ``qty`` to a smaller unit, undoing the two-decimals rounding of the bigger one: 0.42 carton of 12
    is 5 pieces, not 5.04. Real fractions (2.5 kg) stay as they are."""
    raw = uom._compute_quantity(qty, to_uom, round=False)
    tolerance = 0.0051 * uom._compute_quantity(1.0, to_uom, round=False)
    nearest = round(raw)
    return float(nearest) if abs(raw - nearest) <= tolerance else raw
