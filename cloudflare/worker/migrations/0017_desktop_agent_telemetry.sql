-- Keep one bounded, replace-in-place resource snapshot per paired device.
ALTER TABLE desktop_agents ADD COLUMN telemetry_json TEXT;
ALTER TABLE desktop_agents ADD COLUMN telemetry_updated_at TEXT;
