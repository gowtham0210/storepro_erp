-- Custom product fields (Task 2.4): a shop's own fields on products (such as Brand, Shade,
-- Material or Author), and the item search index rebuilt to include their values.
--
-- `product_fields` defines the shop's fields in display order. Archiving a field switches it off:
-- existing values stay in `product_field_values` so they can be brought back, but are hidden from
-- screens and left out of search.
--
-- `v_variant_search_text` is the single definition of what `variant_search` indexes for every pack
-- size: product and variant name, SKU, barcodes, and active custom field values (`details`). Every
-- trigger below deletes by rowid and re-inserts from the view so all four columns stay in step.

CREATE TABLE product_fields (
  product_field_id INTEGER PRIMARY KEY,
  name             TEXT NOT NULL COLLATE NOCASE UNIQUE
                     CHECK (length(trim(name)) > 0 AND length(name) <= 30),
  position         INTEGER NOT NULL CHECK (position >= 1),
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  archived_at      INTEGER
) STRICT;

CREATE TABLE product_field_values (
  product_id       INTEGER NOT NULL REFERENCES products (product_id),
  product_field_id INTEGER NOT NULL REFERENCES product_fields (product_field_id),
  value            TEXT NOT NULL CHECK (length(trim(value)) > 0 AND length(value) <= 80),
  PRIMARY KEY (product_id, product_field_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX product_field_values_product_field_id ON product_field_values (product_field_id);

CREATE VIEW v_variant_search_text AS
SELECT v.variant_id,
       v.product_id,
       p.name || coalesce(' ' || v.variant_name, '') AS name,
       v.sku,
       coalesce(
         (SELECT group_concat(b.barcode, ' ') FROM barcodes b WHERE b.variant_id = v.variant_id),
         ''
       ) AS barcodes,
       coalesce(
         (SELECT group_concat(fv.value, ' ')
          FROM product_field_values fv
          JOIN product_fields f ON f.product_field_id = fv.product_field_id
          WHERE fv.product_id = v.product_id AND f.archived_at IS NULL),
         ''
       ) AS details
FROM product_variants v
JOIN products p ON p.product_id = v.product_id;

DROP TRIGGER variant_search_variant_insert;
DROP TRIGGER variant_search_variant_update;
DROP TRIGGER variant_search_product_rename;
DROP TRIGGER variant_search_barcode_insert;
DROP TRIGGER variant_search_barcode_delete;
DROP TABLE variant_search;

CREATE VIRTUAL TABLE variant_search USING fts5 (
  name, sku, barcodes, details,
  content = '',
  contentless_delete = 1,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '1 2 3'
);

INSERT INTO variant_search (rowid, name, sku, barcodes, details)
SELECT variant_id, name, sku, barcodes, details FROM v_variant_search_text;

CREATE TRIGGER variant_search_variant_insert AFTER INSERT ON product_variants
BEGIN
  INSERT INTO variant_search (rowid, name, sku, barcodes, details)
  SELECT variant_id, name, sku, barcodes, details
  FROM v_variant_search_text WHERE variant_id = NEW.variant_id;
END;

CREATE TRIGGER variant_search_variant_update AFTER UPDATE OF product_id, variant_name, sku ON product_variants
BEGIN
  DELETE FROM variant_search WHERE rowid = NEW.variant_id;
  INSERT INTO variant_search (rowid, name, sku, barcodes, details)
  SELECT variant_id, name, sku, barcodes, details
  FROM v_variant_search_text WHERE variant_id = NEW.variant_id;
END;

CREATE TRIGGER variant_search_product_rename AFTER UPDATE OF name ON products
BEGIN
  DELETE FROM variant_search
  WHERE rowid IN (SELECT variant_id FROM product_variants WHERE product_id = NEW.product_id);
  INSERT INTO variant_search (rowid, name, sku, barcodes, details)
  SELECT variant_id, name, sku, barcodes, details
  FROM v_variant_search_text WHERE product_id = NEW.product_id;
END;

CREATE TRIGGER variant_search_barcode_insert AFTER INSERT ON barcodes
BEGIN
  DELETE FROM variant_search WHERE rowid = NEW.variant_id;
  INSERT INTO variant_search (rowid, name, sku, barcodes, details)
  SELECT variant_id, name, sku, barcodes, details
  FROM v_variant_search_text WHERE variant_id = NEW.variant_id;
END;

CREATE TRIGGER variant_search_barcode_delete AFTER DELETE ON barcodes
BEGIN
  DELETE FROM variant_search WHERE rowid = OLD.variant_id;
  INSERT INTO variant_search (rowid, name, sku, barcodes, details)
  SELECT variant_id, name, sku, barcodes, details
  FROM v_variant_search_text WHERE variant_id = OLD.variant_id;
END;

CREATE TRIGGER variant_search_field_value_insert AFTER INSERT ON product_field_values
BEGIN
  DELETE FROM variant_search
  WHERE rowid IN (SELECT variant_id FROM product_variants WHERE product_id = NEW.product_id);
  INSERT INTO variant_search (rowid, name, sku, barcodes, details)
  SELECT variant_id, name, sku, barcodes, details
  FROM v_variant_search_text WHERE product_id = NEW.product_id;
END;

CREATE TRIGGER variant_search_field_value_update AFTER UPDATE ON product_field_values
BEGIN
  DELETE FROM variant_search
  WHERE rowid IN (
    SELECT variant_id FROM product_variants WHERE product_id IN (OLD.product_id, NEW.product_id)
  );
  INSERT INTO variant_search (rowid, name, sku, barcodes, details)
  SELECT variant_id, name, sku, barcodes, details
  FROM v_variant_search_text WHERE product_id IN (OLD.product_id, NEW.product_id);
END;

CREATE TRIGGER variant_search_field_value_delete AFTER DELETE ON product_field_values
BEGIN
  DELETE FROM variant_search
  WHERE rowid IN (SELECT variant_id FROM product_variants WHERE product_id = OLD.product_id);
  INSERT INTO variant_search (rowid, name, sku, barcodes, details)
  SELECT variant_id, name, sku, barcodes, details
  FROM v_variant_search_text WHERE product_id = OLD.product_id;
END;

CREATE TRIGGER variant_search_field_archive AFTER UPDATE OF archived_at ON product_fields
BEGIN
  DELETE FROM variant_search
  WHERE rowid IN (
    SELECT v.variant_id
    FROM product_variants v
    JOIN product_field_values fv ON fv.product_id = v.product_id
    WHERE fv.product_field_id = NEW.product_field_id
  );
  INSERT INTO variant_search (rowid, name, sku, barcodes, details)
  SELECT variant_id, name, sku, barcodes, details
  FROM v_variant_search_text
  WHERE product_id IN (
    SELECT product_id FROM product_field_values WHERE product_field_id = NEW.product_field_id
  );
END;
