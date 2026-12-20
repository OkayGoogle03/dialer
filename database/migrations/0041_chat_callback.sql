-- 0041: website chat extras. A visitor can ask to be called, sees that the agent is typing, and can read the help articles the company
-- chooses to show. Both new switches are off until a company turns them on.

ALTER TABLE chat_settings
  ADD COLUMN callback_enabled TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN idle_minutes INT NOT NULL DEFAULT 60;

ALTER TABLE chat_sessions
  ADD COLUMN visitor_typing_at DATETIME(3) NULL,
  ADD COLUMN agent_typing_at DATETIME(3) NULL;

ALTER TABLE kb_articles ADD COLUMN public_to_visitors TINYINT(1) NOT NULL DEFAULT 0;
