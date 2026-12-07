-- R12-05: the permissions the Electronics module needs in Release 1.2.
--
-- The codes and descriptions match src/shared/permissions.ts exactly; a test
-- fails if they drift. Nothing here changes what any role could already do.
--
--   serial.edit      correct a serial number, or fill in a placeholder serial
--   serial.override  bring in or sell a device that has no serial number
--
--   administrator    both
--   manager          both. A cashier who needs a placeholder sale asks a
--                    manager to approve it for that one request.
--   cashier, inventory_operator   neither
--
-- `warranty.manage` is not added: warranty claims (M25-15) are not in
-- Release 1.2, and a permission nothing uses would only clutter the Users
-- screen. It arrives with warranty claims.

INSERT INTO permissions (permission_code, description) VALUES
  ('serial.edit', 'Correct a serial number or fill in a placeholder serial'),
  ('serial.override', 'Bring in or sell a device with no serial number');

INSERT INTO role_permissions (role_id, permission_code)
SELECT r.role_id, v.column1
FROM roles r CROSS JOIN (VALUES ('serial.edit'), ('serial.override')) v
WHERE r.role_code IN ('administrator', 'manager');
