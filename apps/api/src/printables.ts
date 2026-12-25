/**
 * The documents that have a «تنزيل PDF» page [DECISIONS §52 ط]. Each owning module registers its own in a `*.print.ts`
 * file (`core/print`), reading the record through its own read functions; this list only loads them, as `subscribers.ts`
 * loads the event handlers. A module adds its file here when it adds a printable document.
 */
import './core/calendar/minutes.print';
import './modules/governance/print';
import './modules/legal/print';
import './modules/bd/print';
import './modules/finance/print';
import './modules/hr/print';
import './modules/it/print';
import './modules/sales/print';
import './modules/procurement/print';
import './modules/marketing/print';
import './modules/sustainability/print';
import './modules/ops/print';
import './modules/cs/print';
