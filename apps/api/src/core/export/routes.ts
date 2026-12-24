import { Router } from 'express';
import type { z } from 'zod';
import { exportRequestSchema, type RoleAssignment } from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { actorFrom, type AuthedRequest } from '../http/context';
import { forbidden } from '../http/errors';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import { effectivePermission, fieldRestrictions } from '../rbac/service';
import { recordAudit } from '../audit/service';
import { escapeHtml, htmlDocument, sendHtml } from '../templates/render';
import { buildFooter, buildRows, fieldsOf, getExportResource, listExportResources, toXlsx } from './service';

export const exportRouter = Router();

exportRouter.get(
  '/resources',
  requireAuth(),
  authorize('exports', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    // Only resources the caller may export, and only the fields they may see [HR §4, HR §6].
    const user = req.auth.user;
    const items = [];
    for (const r of listExportResources()) {
      const def = getExportResource(r.resource);
      const eff = await effectivePermission(
        user.roles as RoleAssignment[],
        user.departmentId ? String(user.departmentId) : undefined,
        def.permissionResource,
        'export',
        String(user._id),
      );
      if (!eff) continue;
      const { hidden } = await fieldRestrictions(user.roles as RoleAssignment[], def.permissionResource);
      // The columns offered now: a resource may add columns from a list its owner edits (OPS §5; DECISIONS §44).
      const fields = (await fieldsOf(def)).map(({ key, labelAr, sensitive }) => ({
        key,
        labelAr,
        sensitive: !!sensitive,
      }));
      items.push({ ...r, scope: eff.scope, fields: fields.filter((f) => !hidden.has(f.key)) });
    }
    res.json({ items });
  }),
);

exportRouter.post(
  '/',
  requireAuth(),
  authorize('exports', 'create'),
  validate(exportRequestSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = req.body as z.infer<typeof exportRequestSchema>;
    const resource = getExportResource(body.resource);
    const user = req.auth.user;
    const eff = await effectivePermission(
      user.roles as RoleAssignment[],
      user.departmentId ? String(user.departmentId) : undefined,
      resource.permissionResource,
      'export',
      String(user._id),
    );
    if (!eff) throw forbidden('ليست لديك صلاحية تصدير هذا المصدر');
    const { hidden } = await fieldRestrictions(user.roles as RoleAssignment[], resource.permissionResource);
    const authz = { resource: resource.permissionResource, action: 'export' as const, ...eff };
    const rows = await resource.query({
      filters: body.filters,
      authz,
      userId: String(user._id),
      limit: body.limit,
      fields: body.fields,
      req,
    });
    const { header, columns, data, fields } = await buildRows(resource, body.fields, rows, hidden);
    // Totals under the rows, when the resource has them: computed by its owner over the whole filter.
    const footer = resource.footer
      ? buildFooter(
          body.fields,
          await resource.footer({
            filters: body.filters,
            authz,
            userId: String(user._id),
            limit: body.limit,
            rows: data.length,
          }),
        )
      : [];
    const sensitiveFields = fields.filter((f) => f.sensitive).map((f) => f.key);
    await recordAudit(actorFrom(req), {
      action: 'export',
      resource: resource.permissionResource,
      sensitive: sensitiveFields.length > 0,
      meta: {
        fields: body.fields,
        sensitiveFields,
        filters: body.filters,
        rows: data.length,
        format: body.format,
      },
    });

    if (body.format === 'preview')
      return res.json({ header, columns, rows: data.slice(0, 50), total: data.length, footer });
    if (body.format === 'xlsx') {
      const buf = await toXlsx(resource.labelAr, header, data, footer);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(resource.resource)}.xlsx`,
      );
      return res.send(buf);
    }
    // PDF: until the Chromium renderer is configured we return printable HTML (the browser prints it). Every value is escaped (review E10).
    // Dates in Riyadh time, money with two decimals (the value is already in riyals) — as the preview shows them.
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' });
    const cell = (v: unknown, kind?: string) => {
      if (v === null || v === undefined || v === '') return '';
      const d = v instanceof Date ? v : kind === 'date' || kind === 'datetime' ? new Date(String(v)) : null;
      if (d && !Number.isNaN(d.getTime())) return escapeHtml(day.format(d));
      if (kind === 'money' && typeof v === 'number')
        return escapeHtml(v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      return escapeHtml(String(v));
    };
    const f = body.filters as { from?: unknown; to?: unknown };
    const filterLine =
      typeof f.from === 'string' || typeof f.to === 'string'
        ? `الفترة: ${escapeHtml(String(f.from ?? '…'))} — ${escapeHtml(String(f.to ?? '…'))}`
        : '';
    const table = `<h2>${escapeHtml(resource.labelAr)}</h2>${filterLine ? `<p style="color:#555">${filterLine}</p>` : ''}<table><thead><tr>${header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${data
      .map((r) => `<tr>${r.map((v, i) => `<td>${cell(v, columns[i]?.kind)}</td>`).join('')}</tr>`)
      .join('')}${footer
      .map((r) => `<tr style="font-weight:bold">${r.map((v) => `<td>${cell(v)}</td>`).join('')}</tr>`)
      .join('')}</tbody></table>`;
    sendHtml(res, htmlDocument(table, resource.labelAr));
  }),
);
