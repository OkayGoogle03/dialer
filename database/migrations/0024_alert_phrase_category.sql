-- 0024: which group an alert phrase belongs to; it decides the colour a sentence is shown in.
-- 'risk' (refund, fraud), 'sensitive' (card, PIN, blocking), 'request' (balance, KYC, Aadhaar).

ALTER TABLE alert_phrases ADD COLUMN category VARCHAR(12) CHARACTER SET ascii NOT NULL DEFAULT 'risk';
