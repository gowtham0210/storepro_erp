-- A note typed on one line of a bill, printed under the item (Phase E, M11-15).
-- Nothing here changes any figure. A line with no note keeps NULL.
ALTER TABLE sale_items ADD COLUMN line_note TEXT CHECK (line_note IS NULL OR length(line_note) <= 200);
