import { ArrayMaxSize, IsArray, IsString, IsUUID, Length } from 'class-validator';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { SkillView } from '@dialer/shared-types';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId } from '../database/database';

export class SkillDto { @ApiProperty() @IsString() @Length(2, 80) name: string }
export class SkillAgentsDto { @ApiProperty({ isArray: true, type: String }) @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) ids: string[] }

const MAX_SKILLS = 100;
const tidy = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ');

/** What agents are able to handle. A campaign that asks for a skill is offered only to the agents who have it. */
@Injectable()
export class SkillsService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  list(actor: AuthUser): Promise<SkillView[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const skills = await tx.query(`SELECT id, name FROM skills WHERE tenant_id = :tenantId AND record_status = 1 ORDER BY name`);
      const links = await tx.query(`SELECT skill_id, user_id FROM user_skills WHERE tenant_id = :tenantId`);
      return skills.map((s) => ({ id: s.id as string, name: s.name as string, agentIds: links.filter((l) => l.skill_id === s.id).map((l) => l.user_id as string) }));
    });
  }

  add(actor: AuthUser, dto: SkillDto, ctx: RequestContext): Promise<SkillView> {
    const name = tidy(dto.name);
    if (name.length < 2) throw new BadRequestException('Give the skill a name of at least two characters');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM skills WHERE tenant_id = :tenantId AND record_status = 1`);
      if (Number(n) >= MAX_SKILLS) throw new ConflictException(`A company can have ${MAX_SKILLS} skills`);
      const id = newId();
      try { await tx.execute(`INSERT INTO skills (id, tenant_id, name) VALUES (:id, :tenantId, :n)`, { id, n: name }); } catch (e) {
        throw (e as { code?: string }).code === 'ER_DUP_ENTRY' ? new ConflictException('There is already a skill with this name') : e;
      }
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'skill.added', entityType: 'skill', entityId: id, metadata: { name } }, ctx);
      return { id, name, agentIds: [] };
    });
  }

  setAgents(actor: AuthUser, id: string, ids: string[], ctx: RequestContext): Promise<SkillView> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [s] = await tx.query(`SELECT id, name FROM skills WHERE tenant_id = :tenantId AND record_status = 1 AND id = :id`, { id });
      if (!s) throw new NotFoundException('Skill not found');
      const unique = [...new Set(ids)];
      if (unique.length) {
        const found = await tx.query(`SELECT id FROM users WHERE tenant_id = :tenantId AND record_status = 1 AND id IN (:ids)`, { ids: unique });
        if (found.length !== unique.length) throw new BadRequestException('One or more agents were not found');
      }
      await tx.execute(`DELETE FROM user_skills WHERE tenant_id = :tenantId AND skill_id = :id`, { id });
      for (const u of unique) await tx.execute(`INSERT INTO user_skills (tenant_id, skill_id, user_id) VALUES (:tenantId, :id, :u)`, { id, u });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'skill.agents_set', entityType: 'skill', entityId: id, metadata: { count: unique.length } }, ctx);
      return { id, name: s.name as string, agentIds: unique };
    });
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [s] = await tx.query(`SELECT id FROM skills WHERE tenant_id = :tenantId AND record_status = 1 AND id = :id`, { id });
      if (!s) throw new NotFoundException('Skill not found');
      await tx.execute(`UPDATE campaigns SET skill_id = NULL WHERE tenant_id = :tenantId AND skill_id = :id`, { id });
      await tx.execute(`DELETE FROM user_skills WHERE tenant_id = :tenantId AND skill_id = :id`, { id });
      await tx.execute(`UPDATE skills SET deleted_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'skill.removed', entityType: 'skill', entityId: id }, ctx);
    });
  }
}

@ApiTags('skills')
@ApiBearerAuth()
@Controller({ path: 'skills', version: '1' })
export class SkillsController {
  constructor(private readonly svc: SkillsService) {}

  @Get() @RequirePermissions('campaigns:read')
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Post() @RequirePermissions('campaigns:manage')
  add(@CurrentUser() u: AuthUser, @Body() dto: SkillDto, @ReqContext() ctx: RequestContext) { return this.svc.add(u, dto, ctx); }

  @Put(':id/agents') @RequirePermissions('campaigns:manage')
  agents(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SkillAgentsDto, @ReqContext() ctx: RequestContext) { return this.svc.setAgents(u, id, dto.ids, ctx); }

  @Delete(':id') @HttpCode(204) @RequirePermissions('campaigns:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}
