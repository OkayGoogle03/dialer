/**
 * Puts the Help page guides into the database, replacing what is there for that language.
 *   pnpm --filter @dialer/api upload-guides --lang en --pptx <file.pptx> --slides <folder of slide-NN.png>
 * Uses the dialer_platform DB user.
 */
import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from '../config/env';
import { mergeFileConfig } from '../config/file-config';
import { PlatformDatabase } from '../database/database';
import { createPool } from '../database/mysql';

const PART_BYTES = 3 * 1024 * 1024; // the host refuses replies over 4.5 MB

async function main() {
  const { values } = parseArgs({ options: { lang: { type: 'string' }, pptx: { type: 'string' }, slides: { type: 'string' } } });
  if (values.lang !== 'en' && values.lang !== 'hi') throw new Error('--lang must be en or hi');
  if (!values.pptx || !values.slides) throw new Error('--pptx and --slides are required');
  const file = readFileSync(resolve(values.pptx));
  const pptx: Buffer[] = [];
  for (let at = 0; at < file.length; at += PART_BYTES) pptx.push(file.subarray(at, at + PART_BYTES));
  const dir = resolve(values.slides);
  const slides = readdirSync(dir).filter((f) => /^slide-\d+\.png$/i.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => readFileSync(join(dir, f)));
  if (!slides.length) throw new Error(`no slide-NN.png files in ${dir}`);

  const config = loadConfig(mergeFileConfig());
  const db = new PlatformDatabase(createPool(config.db, config.db.platformUser, config.db.platformPassword, 1));
  try {
    await db.withPlatform(async (tx) => {
      await tx.execute(`DELETE FROM help_guide_parts WHERE lang = :l`, { l: values.lang });
      for (const [format, parts] of [['pptx', pptx], ['png', slides]] as const) {
        for (const [i, data] of parts.entries()) {
          await tx.execute(`INSERT INTO help_guide_parts (lang, format, part, data) VALUES (:l, :f, :p, :d)`, { l: values.lang, f: format, p: i + 1, d: data });
        }
      }
    });
    console.log(`guide ${values.lang}: ${pptx.length} download part(s), ${slides.length} slides`);
  } finally {
    await db.close();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
