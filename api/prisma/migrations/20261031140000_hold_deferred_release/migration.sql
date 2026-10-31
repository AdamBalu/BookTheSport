-- A hold whose page went away (a reload or a closed tab): `hold_expires_at` is shortened and the original kept here until
-- the page comes back. Every reader of a stale hold already frees the time, so nothing else changes.
ALTER TABLE "booking" ADD COLUMN "original_hold_expires_at" TIMESTAMPTZ(3);
