-- Hand-SQL: a membership's period is any whole number of months from 1 to 36, no longer only 1 or 12.
ALTER TABLE product DROP CONSTRAINT product_period_months;
ALTER TABLE product ADD CONSTRAINT product_period_months CHECK (period_months BETWEEN 1 AND 36);
