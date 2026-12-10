-- 校园合伙人：推广单价 + 两层佣金比例 + 一级合伙人标记 + C 端提现幂等字段（MySQL）
-- 云托管启动时 warmSchemas / ensureSchema 也会自动补列；本文件便于手工迁移。

ALTER TABLE user_promoter
  ADD COLUMN unit_price_cent INT NOT NULL DEFAULT 0 COMMENT '推广单价=有效单价（分/有效用户）' AFTER status,
  ADD COLUMN l1_commission_pct DOUBLE NOT NULL DEFAULT 0 COMMENT '一级下线佣金比例%' AFTER unit_price_cent,
  ADD COLUMN l2_commission_pct DOUBLE NOT NULL DEFAULT 0 COMMENT '二级下线佣金比例%' AFTER l1_commission_pct,
  ADD COLUMN partner_tier VARCHAR(16) NOT NULL DEFAULT '' COMMENT 'l1=一级合伙人（不按二级计；打断上级 L2 链）' AFTER l2_commission_pct;

-- 若上列已存在，可单独补一级合伙人字段：
-- ALTER TABLE user_promoter ADD COLUMN partner_tier VARCHAR(16) NOT NULL DEFAULT '' COMMENT 'l1=一级合伙人' AFTER l2_commission_pct;

ALTER TABLE promoter_settlement
  ADD COLUMN client_request_id VARCHAR(64) NOT NULL DEFAULT '' COMMENT 'C端提现幂等键' AFTER finance_id,
  ADD COLUMN source VARCHAR(16) NOT NULL DEFAULT 'admin' COMMENT 'admin|client' AFTER client_request_id;
