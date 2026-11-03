-- agent-stack:hand-sql (data-migration plan P4, passes design §9.5). A voucher changed in the old system follows it on a second
-- load: its end and its face say nothing of what was spent. bts_app keeps only what rendering, voiding, erasure and a merge need.
GRANT UPDATE (face_value_minor, valid_until) ON product_gift_voucher TO bts_import;
