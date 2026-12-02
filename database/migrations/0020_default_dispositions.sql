-- 0020: every tenant gets the nine standard call outcomes when it is created (see services/api/src/platform/provisioning.ts), so they never have
-- to be made on the first request, when two agents asking at once could miss each other's rows. This adds them for the tenants that already exist.
-- The list is the same as DEFAULT_DISPOSITIONS in services/api/src/leads/dispositions.ts.
INSERT INTO dispositions (id, tenant_id, code, name, lead_status, requires_callback, is_system, sort_order)
SELECT UUID(), t.id, d.code, d.name, d.lead_status, d.requires_callback, 1, d.sort_order
  FROM tenants t
  JOIN (
    SELECT 'interested' AS code, 'Interested' AS name, 'interested' AS lead_status, 0 AS requires_callback, 10 AS sort_order
    UNION ALL SELECT 'not_interested', 'Not Interested', 'not_interested', 0, 20
    UNION ALL SELECT 'callback', 'Callback', 'callback', 1, 30
    UNION ALL SELECT 'no_answer', 'No Answer', 'no_answer', 0, 40
    UNION ALL SELECT 'busy', 'Busy', 'pending', 0, 50
    UNION ALL SELECT 'invalid_number', 'Invalid Number', 'invalid_number', 0, 60
    UNION ALL SELECT 'wrong_number', 'Wrong Number', 'invalid_number', 0, 70
    UNION ALL SELECT 'converted', 'Converted', 'converted', 0, 80
    UNION ALL SELECT 'follow_up', 'Follow-up Required', 'callback', 1, 90
  ) d
  LEFT JOIN dispositions x ON x.tenant_id = t.id AND x.code = d.code AND x.record_status = 1
 WHERE x.id IS NULL;
