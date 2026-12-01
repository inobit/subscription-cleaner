-- 规则集统一由全局规则集库管理：清掉配置里的私有规则集与"仅声明"规则集字段
UPDATE profiles SET data = json_remove(data, '$.localRulesets', '$.extraRulesets') WHERE data LIKE '%Rulesets%';
