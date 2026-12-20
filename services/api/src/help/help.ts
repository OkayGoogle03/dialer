import { Controller, Get, NotFoundException, Param, ParseIntPipe, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Database } from '../database/database';

export interface HelpGuide { lang: 'en' | 'hi'; format: 'pptx' | 'png'; parts: number }

/** The user guides of the Help page: the same for every company, readable by anyone who is signed in. */
@ApiTags('help')
@ApiBearerAuth()
@Controller({ path: 'help/guides', version: '1' })
export class HelpController {
  constructor(private readonly db: Database) {}

  @Get()
  list(): Promise<HelpGuide[]> {
    return this.db.withoutTenant(async (tx) => {
      const rows = await tx.query<{ lang: HelpGuide['lang']; format: HelpGuide['format']; parts: number }>(
        `SELECT lang, format, COUNT(*) AS parts FROM help_guide_parts GROUP BY lang, format ORDER BY lang, format`);
      return rows.map((r) => ({ lang: r.lang, format: r.format, parts: Number(r.parts) }));
    });
  }

  @Get(':lang/:format/:part')
  async part(@Param('lang') lang: string, @Param('format') format: string, @Param('part', ParseIntPipe) part: number): Promise<StreamableFile> {
    const [row] = await this.db.withoutTenant((tx) => tx.query<{ data: Buffer }>(
      `SELECT data FROM help_guide_parts WHERE lang = :lang AND format = :format AND part = :part`, { lang, format, part }));
    if (!row) throw new NotFoundException('That part of the guide does not exist');
    return new StreamableFile(row.data, { type: format === 'png' ? 'image/png' : 'application/octet-stream' });
  }
}
