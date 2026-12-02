-- 0018: the lead history keeps which call outcome and campaign an entry belongs to, so the disposition and campaign reports are exact
-- (until now only the words were saved). Older entries keep these empty.
ALTER TABLE lead_history ADD COLUMN disposition_id CHAR(36) CHARACTER SET ascii NULL, ADD COLUMN campaign_id CHAR(36) CHARACTER SET ascii NULL;
ALTER TABLE lead_history ADD KEY ix_lh_report (tenant_id, kind, created_at);
