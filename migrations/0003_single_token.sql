-- 只读 token 增加过期时间；历史 token 的 expires_at 为空表示永不过期。
-- 每条 token 独立一行，管理界面可创建多条、逐条轮换或撤销。
ALTER TABLE api_tokens ADD COLUMN expires_at TEXT;
