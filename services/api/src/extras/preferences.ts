import { BadRequestException, Body, Controller, Get, Injectable, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional } from 'class-validator';
import type { AuthUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/decorators';
import { Database } from '../database/database';

export const LANGUAGES = ['en', 'hi'] as const;
const ID = /^[a-z_]{1,20}$/;

export interface Preferences { dashboard: { hidden: string[]; order: string[] } | null; language: (typeof LANGUAGES)[number] }

export class PreferencesDto {
  @ApiPropertyOptional() @IsOptional() @IsObject() dashboard?: { hidden?: unknown; order?: unknown } | null;
  @ApiPropertyOptional({ enum: LANGUAGES }) @IsOptional() @IsIn([...LANGUAGES]) language?: (typeof LANGUAGES)[number];
}

/** The dashboard choice the server will keep: two short lists of card names, nothing else. */
export function checkDashboard(raw: { hidden?: unknown; order?: unknown }): { hidden: string[]; order: string[] } {
  const list = (v: unknown, what: string) => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > 20 || !v.every((x) => typeof x === 'string' && ID.test(x))) throw new BadRequestException(`${what} is not valid`);
    return [...new Set(v as string[])];
  };
  return { hidden: list(raw.hidden, 'The hidden cards'), order: list(raw.order, 'The card order') };
}

@Injectable()
export class PreferencesService {
  constructor(private readonly db: Database) {}

  get(actor: AuthUser): Promise<Preferences> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const rows = await tx.query(`SELECT pref_key, pref_value FROM user_preferences WHERE tenant_id = :tenantId AND user_id = :u`, { u: actor.userId });
      const out: Preferences = { dashboard: null, language: 'en' };
      for (const r of rows) {
        try {
          if (r.pref_key === 'dashboard') out.dashboard = checkDashboard(JSON.parse(r.pref_value as string));
          if (r.pref_key === 'language' && (LANGUAGES as readonly string[]).includes(r.pref_value as string)) out.language = r.pref_value as Preferences['language'];
        } catch { /* a value that no longer fits is ignored */ }
      }
      return out;
    });
  }

  async set(actor: AuthUser, dto: PreferencesDto): Promise<Preferences> {
    const dashboard = dto.dashboard === undefined || dto.dashboard === null ? dto.dashboard : checkDashboard(dto.dashboard);
    await this.db.withTenant(actor.tenantId, async (tx) => {
      const put = (key: string, value: string) => tx.execute(
        `INSERT INTO user_preferences (tenant_id, user_id, pref_key, pref_value) VALUES (:tenantId, :u, :k, :v) ON DUPLICATE KEY UPDATE pref_value = VALUES(pref_value)`, { u: actor.userId, k: key, v: value });
      if (dashboard === null) await tx.execute(`DELETE FROM user_preferences WHERE tenant_id = :tenantId AND user_id = :u AND pref_key = 'dashboard'`, { u: actor.userId });
      else if (dashboard) await put('dashboard', JSON.stringify(dashboard));
      if (dto.language) await put('language', dto.language);
    });
    return this.get(actor);
  }
}

@ApiTags('preferences')
@ApiBearerAuth()
@Controller({ path: 'preferences', version: '1' })
export class PreferencesController {
  constructor(private readonly svc: PreferencesService) {}

  @Get()
  get(@CurrentUser() u: AuthUser) { return this.svc.get(u); }

  @Put()
  set(@CurrentUser() u: AuthUser, @Body() dto: PreferencesDto) { return this.svc.set(u, dto); }
}
