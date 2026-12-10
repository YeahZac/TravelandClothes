-- 校园合伙人：推广单价 / 二级分佣 / 应得记账
-- 云托管启动 warmSchemas 会自动补列建表；本文件供人工/运维补跑。

ALTER TABLE user_promoter ADD COLUMN unit_price_cent INT NOT NULL DEFAULT 0;
ALTER TABLE user_promoter ADD COLUMN l1_commission_bp INT NOT NULL DEFAULT 0;
ALTER TABLE user_promoter ADD COLUMN l2_commission_bp INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS promoter_earn_ledger (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  partner_user_id INT NOT NULL,
  invitee_id INT NOT NULL,
  depth INT NOT NULL DEFAULT 1,
  recruiter_id INT NOT NULL DEFAULT 0,
  l1_user_id INT NOT NULL DEFAULT 0,
  l2_user_id INT NOT NULL DEFAULT 0,
  day_key VARCHAR(16) NOT NULL DEFAULT '',
  unit_price_cent INT NOT NULL DEFAULT 0,
  partner_earn_cent INT NOT NULL DEFAULT 0,
  l1_earn_cent INT NOT NULL DEFAULT 0,
  l2_earn_cent INT NOT NULL DEFAULT 0,
  confirmed_at VARCHAR(40) NOT NULL DEFAULT '',
  created_at VARCHAR(40) NOT NULL DEFAULT '',
  UNIQUE KEY uk_promoter_earn_partner_invitee (partner_user_id, invitee_id),
  KEY idx_promoter_earn_partner_day (partner_user_id, day_key),
  KEY idx_promoter_earn_invitee (invitee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
