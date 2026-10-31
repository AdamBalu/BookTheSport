-- agent-stack:hand-sql (data-migration plan I1): alone, because a value cannot be used in the transaction that adds it.
ALTER TYPE "centre_status" ADD VALUE 'prelive';
ALTER TYPE "check_in_method" ADD VALUE 'imported';
