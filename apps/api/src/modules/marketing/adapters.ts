/**
 * Adapter seams of Marketing [MKT §15.10 «دعم الربط المستقبلي مع منصات التواصل الاجتماعي ومتاجر التطبيقات وأدوات التحليل
 * التسويقي»; MARKETING_PLAN §8; DECISIONS §25 Q2]. Manual entry and file import work first and fill the same fields; an
 * adapter registered here later writes the same rows with source «مستورد» and its own name as the source detail.
 * Nothing is connected in this slice: no store console, no attribution tool, no customer-app API.
 */
export interface AttributionRow {
  /** A promo code or the `utm_campaign` value the figure belongs to. */
  code: string;
  metricCode: 'downloads' | 'signups' | 'orders' | 'first_orders';
  value: number;
}
/** App downloads, sign-ups and orders per tracking link or promo code [MKT-01]. */
export interface AppAttributionSource {
  code: string;
  nameAr: string;
  fetch(period: string): Promise<AttributionRow[]>;
}

const attributionSources = new Map<string, AppAttributionSource>();
export function registerAttributionSource(source: AppAttributionSource): void {
  attributionSources.set(source.code, source);
}
export const attributionSource = (code: string): AppAttributionSource | undefined => attributionSources.get(code);

export interface IntegrationSeam {
  code: string;
  nameAr: string;
  spec: string;
  connected: boolean;
  manualPathAr: string;
  waitsForAr: string;
}
/** What is connected and what is still entered by hand — shown on the tracking screen so nobody mistakes the source. */
export function marketingIntegrations(): IntegrationSeam[] {
  const real = [...socialAdapters.values()].filter((a) => !a.sandbox && a.configured());
  return [
    {
      code: 'social_platforms',
      nameAr: 'النشر المجدول وجلب النتائج من منصات التواصل',
      spec: 'MKT-06',
      connected: real.length > 0,
      manualPathAr: 'تذكير بموعد النشر وتسجيل الرابط يدوياً؛ إدخال النتائج أو استيرادها من ملف المنصة',
      waitsForAr: 'حساب مطوّر لدى كل منصة واعتماد تطبيق الجمعية لديها',
    },
    {
      code: 'app_attribution',
      nameAr: 'تحميلات التطبيق والتسجيلات والطلبات (متاجر التطبيقات وأدوات الإسناد)',
      spec: 'MKT-01',
      connected: attributionSources.size > 0,
      manualPathAr: 'إدخال يدوي أو استيراد من ملف المتجر أو أداة الإسناد لكل رابط تتبع أو رمز ترويجي',
      waitsForAr: 'قرار تطبيق العملاء وأداة قياس التحميلات',
    },
    {
      code: 'audience_messenger',
      nameAr: 'إشعارات ورسائل مستهدفة حسب شريحة العميل',
      spec: 'MKT-02',
      connected: false,
      manualPathAr: 'لا مسار يدوي — تحتاج تطبيق العملاء',
      waitsForAr: 'قرار تطبيق العملاء',
    },
    {
      code: 'referral',
      nameAr: 'برنامج الإحالة داخل التطبيق (ادعُ صديقاً)',
      spec: 'MKT-05',
      connected: false,
      manualPathAr: 'لا مسار يدوي — يعمل داخل تطبيق العملاء',
      waitsForAr: 'قرار تطبيق العملاء',
    },
  ];
}

// ---- Social platforms: publishing and metrics [MKT-06, §12.2 ملاحظة, §15.10] (M4) -------------------
export interface SocialTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  /** The platform's own id of the linked account. */
  externalId?: string;
}
export interface SocialContext {
  tokens: SocialTokens;
  platform: string;
  handle: string;
}
export interface SocialMetricRow {
  /** A Marketing metric code (views, likes, comments, shares, saves, …). */
  metricCode: string;
  value: number;
}
/**
 * One adapter per platform API. Official APIs and OAuth only [CS §6.4 rule, MKT §7.1]: an adapter never sees a
 * password. `configured()` is false until the cooperative's developer app (client id and secret, kept in the secrets
 * store) exists — then the adapter can be registered without touching the rest of the module.
 */
export interface SocialAdapter {
  code: string;
  nameAr: string;
  /** Platform names (setting `marketing.platforms`) this adapter serves. */
  platforms: string[];
  /** Demonstration only: never registered in production. */
  sandbox?: boolean;
  configured(): boolean;
  authUrl(state: string, redirectUri: string): string;
  exchange(code: string, redirectUri: string): Promise<SocialTokens>;
  publish?(ctx: SocialContext, item: { title: string; contentType: string }): Promise<{ url: string }>;
  fetchMetrics?(ctx: SocialContext, period: string): Promise<SocialMetricRow[]>;
}
const socialAdapters = new Map<string, SocialAdapter>();
export function registerSocialAdapter(adapter: SocialAdapter): void {
  socialAdapters.set(adapter.code, adapter);
}
export function unregisterSocialAdapter(code: string): void {
  socialAdapters.delete(code);
}
export const socialAdapter = (code: string): SocialAdapter | undefined => socialAdapters.get(code);
export const socialAdapters_ = (): SocialAdapter[] => [...socialAdapters.values()];

/**
 * Sandbox adapter: lets the whole path be walked (connect, schedule, publish, retry, metrics) without any real
 * platform. It talks to nothing outside the process; a title containing «#فشل» makes its publish fail, to show the
 * retry and the failure report. Registered by `registerMarketingModule` outside production only.
 */
export const SANDBOX_ADAPTER: SocialAdapter = {
  code: 'sandbox',
  nameAr: 'ربط تجريبي (للعرض فقط — لا يتصل بأي منصة)',
  platforms: ['*'],
  sandbox: true,
  configured: () => true,
  authUrl: (state, redirectUri) => `${redirectUri}${redirectUri.includes('?') ? '&' : '?'}state=${encodeURIComponent(state)}&code=sandbox-code`,
  exchange: async (code) => {
    if (code !== 'sandbox-code') throw new Error('رمز التفويض غير صالح');
    return { accessToken: `sandbox-access-${Math.random().toString(36).slice(2)}`, refreshToken: `sandbox-refresh-${Math.random().toString(36).slice(2)}`, expiresAt: new Date(Date.now() + 60 * 86_400_000), externalId: 'sandbox-account' };
  },
  publish: async (ctx, item) => {
    if (item.title.includes('#فشل')) throw new Error('المنصة رفضت النشر (محاكاة)');
    return { url: `https://example.com/sandbox/${encodeURIComponent(ctx.handle.replace(/^@/, ''))}/${Date.now()}` };
  },
  fetchMetrics: async () => [
    { metricCode: 'views', value: 1200 },
    { metricCode: 'likes', value: 140 },
    { metricCode: 'comments', value: 18 },
    { metricCode: 'shares', value: 9 },
  ],
};

