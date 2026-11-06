ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check
  CHECK (method IN ('card', 'lao_qr', 'visa', 'mastercard', 'alipay', 'wechat', 'lapnet', 'legacy_demo'));
