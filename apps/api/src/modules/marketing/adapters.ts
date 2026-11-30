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
  return [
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
