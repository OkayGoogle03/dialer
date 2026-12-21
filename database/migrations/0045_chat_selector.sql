-- 0045: channel selector. When switched on, the chat window first asks how the visitor wants to reach the company (chat now, or be called),
-- shows how long the chat is likely to take, and can hide the chat option while the wait is longer than the company wants.
-- Off until a company turns it on.

ALTER TABLE chat_settings
  ADD COLUMN selector_enabled TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN hide_chat_minutes INT NOT NULL DEFAULT 0,
  ADD COLUMN call_first TINYINT(1) NOT NULL DEFAULT 0;
