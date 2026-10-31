-- Passes design §2.5: a move keeps a code's discount, so the reversal of a negative `discount` line is positive. A reversal
-- is the negation of a price line, either sign. Supersedes the CHECK of 20261030200211_reception_calendar_checks, which
-- stays as applied; brief lock on sales_order_line, roll-forward only.
ALTER TABLE sales_order_line DROP CONSTRAINT sales_order_line_amounts;
ALTER TABLE sales_order_line ADD CONSTRAINT sales_order_line_amounts CHECK (
  quantity > 0
  AND CASE kind
    WHEN 'discount' THEN unit_price_minor BETWEEN -100000000 AND 0 AND amount_minor BETWEEN -100000000 AND 0
    WHEN 'reversal' THEN unit_price_minor BETWEEN -100000000 AND 100000000
      AND amount_minor BETWEEN -100000000 AND 100000000
    WHEN 'imported' THEN unit_price_minor BETWEEN -100000000 AND 100000000
      AND amount_minor BETWEEN -100000000 AND 100000000
    ELSE unit_price_minor BETWEEN 0 AND 100000000 AND amount_minor BETWEEN 0 AND 100000000
  END
  AND vat_rate_bp BETWEEN 0 AND 10000);
