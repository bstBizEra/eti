ALTER TABLE payments ADD COLUMN method text NOT NULL DEFAULT 'legacy_demo'
 CHECK(method IN ('card','lao_qr','legacy_demo'));
