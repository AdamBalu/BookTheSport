-- Reception calendar (design §3.2): the CHECKs that use the `reversal` value 20261030200150_reception_calendar added
-- (PostgreSQL cannot use an enum value in the transaction that adds it). Supersedes the sales_order_line_amounts CHECK
-- of 20261030120319_customer_booking, which stays as applied; brief lock on sales_order_line, roll-forward only.

-- A reversal negates a moved revision's price line (design §2.4): zero or negative, like a discount. The other
-- branches are unchanged.
ALTER TABLE sales_order_line DROP CONSTRAINT sales_order_line_amounts;
ALTER TABLE sales_order_line ADD CONSTRAINT sales_order_line_amounts CHECK (
  quantity > 0
  AND CASE kind
    WHEN 'discount' THEN unit_price_minor BETWEEN -100000000 AND 0 AND amount_minor BETWEEN -100000000 AND 0
    WHEN 'reversal' THEN unit_price_minor BETWEEN -100000000 AND 0 AND amount_minor BETWEEN -100000000 AND 0
    WHEN 'imported' THEN unit_price_minor BETWEEN -100000000 AND 100000000
      AND amount_minor BETWEEN -100000000 AND 100000000
    ELSE unit_price_minor BETWEEN 0 AND 100000000 AND amount_minor BETWEEN 0 AND 100000000
  END
  AND vat_rate_bp BETWEEN 0 AND 10000);

-- The booking's price revision: 0 at confirmation or desk create, one more per move.
ALTER TABLE sales_order_line ADD CONSTRAINT sales_order_line_revision CHECK (revision >= 0);
