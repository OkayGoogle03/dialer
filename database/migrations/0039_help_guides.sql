-- The user guides shown on the Help page. One set for every company, so there is no tenant_id.
-- format 'pptx' is the download, cut into parts small enough for one reply; format 'png' is one part per slide.
CREATE TABLE IF NOT EXISTS help_guide_parts (
  lang       VARCHAR(2) CHARACTER SET ascii NOT NULL,
  format     VARCHAR(4) CHARACTER SET ascii NOT NULL,
  part       INT NOT NULL,
  data       MEDIUMBLOB NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (lang, format, part)
);
