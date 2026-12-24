import type { Express } from 'express';
import type { ZodTypeAny } from 'zod';
import { SESSION_COOKIE } from '../auth/session';

/**
 * The API document [SAL §18 (20) «توثيق واجهات الربط البرمجية»], generated from the running Express app so it can never
 * drift from the code: every mounted route with its method and path, the zod schema its `validate()` enforces (body,
 * query, params), whether it needs a session (`requireAuth`) and the permission its `authorize()` checks. OpenAPI 3.0.
 */

type JsonSchema = Record<string, unknown>;
interface Layer {
  route?: { path: string | string[]; methods: Record<string, boolean>; stack: { handle: Tagged }[] };
  name?: string;
  regexp?: RegExp & { fast_slash?: boolean };
  keys?: { name: string }[];
  handle?: { stack?: Layer[] } & Tagged;
}
type Tagged = ((...args: never[]) => unknown) & {
  openapi?: { schema: ZodTypeAny; part: 'body' | 'query' | 'params' };
  permission?: { resource: string; action: string };
  authRequired?: boolean;
};

export interface RouteInfo {
  method: string;
  path: string;
  authRequired: boolean;
  permission?: { resource: string; action: string };
  schemas: { part: 'body' | 'query' | 'params'; schema: ZodTypeAny }[];
}

/** Mount path of a router layer from its Express 4 regexp (`/^\/sales\/management\/?(?=\/|$)/i`). */
function mountPath(layer: Layer): string {
  if (!layer.regexp || layer.regexp.fast_slash) return '';
  let src = layer.regexp.source
    .replace('\\/?(?=\\/|$)', '')
    .replace(/^\^/, '')
    .replace(/\$$/, '')
    .replace(/\\\//g, '/');
  let i = 0;
  src = src.replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, () => `:${layer.keys?.[i++]?.name ?? 'param'}`);
  return src;
}

export function collectRoutes(app: Express): RouteInfo[] {
  const out: RouteInfo[] = [];
  const walk = (stack: Layer[], prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        const handles = layer.route.stack.map((s) => s.handle);
        for (const p of paths)
          for (const method of Object.keys(layer.route.methods).filter((m) => layer.route!.methods[m]))
            out.push({
              method,
              path: (prefix + p).replace(/\/+$/, '') || '/',
              authRequired: handles.some((h) => h.authRequired),
              permission: handles.find((h) => h.permission)?.permission,
              schemas: handles.filter((h) => h.openapi).map((h) => h.openapi!),
            });
      } else if (layer.name === 'router' && layer.handle?.stack)
        walk(layer.handle.stack, prefix + mountPath(layer));
    }
  };
  const root = (app as unknown as { _router?: { stack: Layer[] } })._router;
  if (root) walk(root.stack, '');
  return out;
}

/** One check of a zod 4 schema, as its definition reads: `min_length`, `string_format`, `greater_than`… */
interface CheckDef {
  check: string;
  format?: string;
  pattern?: RegExp;
  minimum?: number;
  maximum?: number;
  value?: number;
}
const checksOf = (def: Record<string, unknown>): CheckDef[] =>
  ((def.checks as { _zod: { def: CheckDef } }[] | undefined) ?? []).map((c) => c._zod.def);

/**
 * zod → JSON Schema for the shapes this code base uses (objects, strings, numbers, enums, arrays, unions…), read from zod
 * 4's definitions (`schema._zod.def.type`). The document says what zod 3's reading said (DECISIONS §48 «zod 4»): a
 * refine adds nothing, a transform documents its input, a preprocess the schema after it.
 */
export function zodToJsonSchema(schema: ZodTypeAny): JsonSchema {
  const def = schema._zod.def as unknown as { type: string } & Record<string, unknown>;
  const desc = schema.description ? { description: schema.description } : {};
  switch (def.type) {
    case 'object': {
      const shape = def.shape as Record<string, ZodTypeAny>;
      const properties: Record<string, JsonSchema> = {};
      const required: string[] = [];
      for (const [k, v] of Object.entries(shape)) {
        properties[k] = zodToJsonSchema(v);
        if (!v.isOptional()) required.push(k);
      }
      return { type: 'object', properties, ...(required.length ? { required } : {}), ...desc };
    }
    case 'string': {
      const out: JsonSchema = { type: 'string', ...desc };
      for (const c of checksOf(def)) {
        if (c.check === 'min_length') out.minLength = c.minimum;
        if (c.check === 'max_length') out.maxLength = c.maximum;
        if (c.check === 'string_format' && c.format === 'email') out.format = 'email';
        if (c.check === 'string_format' && c.format === 'url') out.format = 'uri';
        if (c.check === 'string_format' && c.format === 'regex' && c.pattern) out.pattern = c.pattern.source;
      }
      return out;
    }
    case 'number': {
      const checks = checksOf(def);
      const integer = checks.some((c) => c.check === 'number_format' && /int/.test(c.format ?? ''));
      const out: JsonSchema = { type: integer ? 'integer' : 'number', ...desc };
      for (const c of checks) {
        if (c.check === 'greater_than') out.minimum = c.value;
        if (c.check === 'less_than') out.maximum = c.value;
      }
      return out;
    }
    case 'boolean':
      return { type: 'boolean', ...desc };
    case 'date':
      return { type: 'string', format: 'date-time', ...desc };
    case 'enum':
      return { type: 'string', enum: Object.values(def.entries as object), ...desc };
    case 'literal':
      return { enum: def.values as unknown[], ...desc };
    case 'array':
      return { type: 'array', items: zodToJsonSchema(def.element as ZodTypeAny), ...desc };
    case 'record':
      return { type: 'object', additionalProperties: zodToJsonSchema(def.valueType as ZodTypeAny), ...desc };
    case 'union':
      return { oneOf: ((def.options as ZodTypeAny[]) ?? []).map(zodToJsonSchema), ...desc };
    case 'intersection':
      return { allOf: [zodToJsonSchema(def.left as ZodTypeAny), zodToJsonSchema(def.right as ZodTypeAny)] };
    case 'optional':
    case 'nullable':
    case 'readonly':
    case 'catch': {
      const inner = zodToJsonSchema(def.innerType as ZodTypeAny);
      return def.type === 'nullable' ? { ...inner, nullable: true } : inner;
    }
    case 'default':
    case 'prefault': {
      const inner = zodToJsonSchema(def.innerType as ZodTypeAny);
      let value: unknown;
      try {
        value = def.defaultValue;
      } catch {
        value = undefined;
      }
      return value === undefined ? inner : { ...inner, default: value };
    }
    case 'pipe': {
      // `.transform()` is `pipe(schema, transform)` and documents the schema; `z.preprocess()` is
      // `pipe(transform, schema)` and documents the schema after the transform.
      const from = def.in as ZodTypeAny;
      return zodToJsonSchema(from._zod.def.type === 'transform' ? (def.out as ZodTypeAny) : from);
    }
    case 'lazy':
      return zodToJsonSchema((def.getter as () => ZodTypeAny)());
    default:
      return { ...desc };
  }
}

/**
 * Routes that need a session but no permission because they only ever touch the caller's own record (self-service)
 * or return a lookup every employee may read. A module registers the rule in words, so the document states it
 * instead of the generic sentence [HR §9.14]. Key: `method path` as mounted, e.g. `get /api/v1/hr/me`.
 */
const accessNotes = new Map<string, string>();
export function registerAccessNotes(notes: Record<string, string>): void {
  for (const [k, v] of Object.entries(notes)) accessNotes.set(k.toLowerCase(), v);
}

const TAG_AR: Record<string, string> = {
  hr: 'الموارد البشرية',
  me: 'خدماتي (الموظف)',
  it: 'التقنية',
  org: 'الهيكل التنظيمي',
  holidays: 'العطل الرسمية',
  crm: 'إدارة العملاء (CRM)',
  sales: 'المبيعات',
  finance: 'المالية',
  calendar: 'التقويم',
  discussions: 'النقاشات بين الأقسام',
  tasks: 'المهام',
  files: 'الملفات',
  export: 'التصدير والتقارير',
  parties: 'الجهات الخارجية',
  tags: 'الوسوم',
  comments: 'التعليقات',
  notifications: 'الإشعارات',
};

/** The tag of a path: `/api/v1/sales/quotes/:id` → `sales/quotes`, so Sales and CRM endpoints group by screen. */
function tagOf(path: string): string {
  const parts = path
    .replace(/^\/api\/v1\//, '')
    .split('/')
    .filter(Boolean);
  if (!parts.length) return 'root';
  if (
    (parts[0] === 'sales' || parts[0] === 'crm' || parts[0] === 'finance' || parts[0] === 'hr' || parts[0] === 'me' || parts[0] === 'it') &&
    parts[1] &&
    !parts[1].startsWith(':')
  )
    return `${parts[0]}/${parts[1]}`;
  return parts[0];
}

export function buildOpenApi(app: Express, opts: { prefix?: string } = {}) {
  const routes = collectRoutes(app).filter(
    (r) => r.path.startsWith('/api/') && (!opts.prefix || r.path.startsWith(opts.prefix)),
  );
  const paths: Record<string, Record<string, unknown>> = {};
  const tags = new Set<string>();
  for (const r of routes) {
    const path = r.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    const tag = tagOf(r.path);
    tags.add(tag);
    const params: JsonSchema[] = [...r.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => ({
      name: m[1],
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    let requestBody: JsonSchema | undefined;
    for (const s of r.schemas) {
      const json = zodToJsonSchema(s.schema);
      if (s.part === 'body')
        requestBody = { required: true, content: { 'application/json': { schema: json } } };
      else if (s.part === 'query') {
        const props = (json.properties ?? {}) as Record<string, JsonSchema>;
        const required = new Set((json.required as string[]) ?? []);
        for (const [name, schema] of Object.entries(props))
          params.push({ name, in: 'query', required: required.has(name) && !('default' in schema), schema });
      }
    }
    const method = r.method.toLowerCase();
    paths[path] ??= {};
    paths[path][method] = {
      tags: [tag],
      operationId: `${method}_${r.path.replace(/^\/api\/v1\//, '').replace(/[^A-Za-z0-9]+/g, '_')}`,
      ...(params.length ? { parameters: params } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses: {
        [method === 'post' ? '201' : method === 'delete' ? '204' : '200']: { description: 'OK' },
        ...(requestBody || params.some((p) => p.in === 'query')
          ? { '400': { description: 'بيانات غير صحيحة' } }
          : {}),
        ...(r.authRequired ? { '401': { description: 'يلزم تسجيل الدخول' } } : {}),
        ...(r.permission ? { '403': { description: 'لا توجد صلاحية' } } : {}),
      },
      ...(r.authRequired ? { security: [{ session: [] }, { bearer: [] }] } : { security: [] }),
      ...(r.permission ? { 'x-permission': `${r.permission.resource}:${r.permission.action}` } : {}),
      ...(r.authRequired && !r.permission
        ? accessNotes.has(`${method} ${r.path}`.toLowerCase())
          ? { 'x-access': 'self', description: accessNotes.get(`${method} ${r.path}`.toLowerCase()) }
          : { description: 'الصلاحية تُتحقق داخل الخدمة حسب السجل وقسم المستخدم.' }
        : {}),
    };
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'Eayni ERP API',
      version: '1.0.0',
      description:
        'واجهات الربط البرمجية لنظام جمعية عيني. الصلاحيات تُفرض في الخادم (x-permission = المورد:الإجراء)، والجلسة عبر ملف تعريف الارتباط.',
    },
    servers: [{ url: '/' }],
    tags: [...tags].sort().map((name) => ({ name, description: TAG_AR[name.split('/')[0]] ?? undefined })),
    components: {
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE },
        bearer: { type: 'http', scheme: 'bearer' },
      },
    },
    paths,
  };
}
