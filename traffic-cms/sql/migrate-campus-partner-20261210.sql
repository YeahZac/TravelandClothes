-- 校园合伙人：推广单价 + 两层佣金比例（MySQL）
-- 云托管启动时 warmSchemas / ensureSchema 也会自动补列；本文件便于手工迁移。

ALTER TABLE user_promoter
  ADD COLUMN unit_price_cent INT NOT NULL DEFAULT 0 COMMENT '推广单价=有效单价（分/有效用户）' AFTER status,
  ADD COLUMN l1_commission_pct DOUBLE NOT NULL DEFAULT 0 COMMENT '一级下线佣金比例%' AFTER unit_price_cent,
  ADD COLUMN l2_commission_pct DOUBLE NOT NULL DEFAULT 0 COMMENT '二级下线佣金比例%' AFTER l1_commission_pct;
