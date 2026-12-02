# Leads, campaigns and call outcomes

Migration `0015_leads_campaigns.sql` adds `dispositions`, `campaigns`, `campaign_agents`, `campaign_teams`, `campaign_dispositions`, `leads` and `lead_history`. Deleting is soft (`deleted_at`), as in 0011. Run it on the live database only with the owner's approval.

## Screens
- **Leads** (`contacts:read`): search, filters, paging, add and edit, CSV/Excel import, CSV export, give leads to a campaign/agent, notes, call outcome, archive, restore, delete, full history.
- **Campaigns** (`campaigns:read`): create and edit, start / pause / resume / stop, calling hours, start and end dates, script, agents, teams, allowed call outcomes. A second tab holds the call outcomes (dispositions).

## Rules
- A mobile number is stored as `+91XXXXXXXXXX` for Indian numbers (10 digits starting 6-9, with or without 0, 91 or +91) and as `+digits` for other countries (8-15 digits, must start with +). Anything else is refused.
- One live lead per number in a tenant (unique key). Import skips repeated and existing numbers and lists each skipped row.
- Agents (no `contacts:manage`) see and change only leads given to them. They cannot move a lead to another agent or campaign.
- Only an archived lead can be deleted. Deleting frees the number.
- Campaign status moves: draft → active, active ⇄ paused, active/paused → stopped (final). Starting needs an agent or team unless the campaign is inbound.
- A call outcome sets the lead status. A callback outcome needs a future time. If a campaign lists outcomes, only those are accepted.

## API (`/api/v1`)
| Method and path | Permission |
|---|---|
| `GET/POST /dispositions`, `PATCH/DELETE /dispositions/:id` | `campaigns:read` / `campaigns:manage` |
| `GET/POST /campaigns`, `GET/PATCH/DELETE /campaigns/:id` | `campaigns:read` / `campaigns:manage` |
| `POST /campaigns/:id/activate`, `/pause`, `/stop` | `campaigns:manage` |
| `PUT /campaigns/:id/agents`, `/teams`, `/dispositions` (body `{ids}`) | `campaigns:manage` |
| `GET /leads`, `GET /leads/export`, `GET /leads/:id` | `contacts:read` |
| `POST /leads`, `POST /leads/import` (file, optional `campaignId`), `POST /leads/allocate`, `POST /leads/:id/archive`, `/restore`, `DELETE /leads/:id` | `contacts:manage` |
| `PATCH /leads/:id`, `POST /leads/:id/notes`, `POST /leads/:id/disposition` | `contacts:read` (own leads) |

Tests: `src/leads/leads.spec.ts` (numbers, CSV, status moves) and `test/leads-campaigns.e2e.spec.ts` (database, tenant isolation, permissions).

## Not built yet
Callbacks as their own list, DNC and consent checks before a call, the agent console, reports, and dialling from a campaign queue.
