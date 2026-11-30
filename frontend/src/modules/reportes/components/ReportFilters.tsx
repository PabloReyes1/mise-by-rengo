// Filtros de un reporte (RF-171): solo los que el reporte declara; los demás se ocultan.
// El estado vive en la URL (?period=…&waiterId=…) para poder volver o compartir el enlace.
import {
  BILL_STATUSES,
  GROUP_BY,
  type ReportFilter,
  type ReportOptions,
} from '@mise/shared/contracts/reports';
import { Select, Switch, TextInput } from '../../../core/ui/index.js';
import { PERIODS, type Period } from '../hooks/periods.js';

export type FilterValues = Record<string, string>;

const GROUP_LABEL: Record<(typeof GROUP_BY)[number], string> = {
  day: 'Día',
  week: 'Semana',
  month: 'Mes',
  year: 'Año',
};
const STATUS_LABEL: Record<(typeof BILL_STATUSES)[number], string> = {
  ABIERTA: 'Abierta',
  PRECUENTA: 'Pre-cuenta',
  PAGADA: 'Pagada',
  ELIMINADA: 'Eliminada',
};

interface Props {
  filters: ReportFilter[];
  options: ReportOptions;
  values: FilterValues;
  onChange: (key: string, value: string) => void;
}

export function ReportFilters({ filters, options, values, onChange }: Props) {
  const has = (f: ReportFilter) => filters.includes(f);
  const any = (label: string) => [{ value: '', label }];
  const field = (key: string) => ({
    value: values[key] ?? '',
    onChange: (e: { target: { value: string } }) => onChange(key, e.target.value),
  });
  const period = (values['period'] ?? 'today') as Period;

  return (
    <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {has('period') && (
        <>
          <Select
            label="Periodo"
            options={PERIODS.map(([value, label]) => ({ value, label }))}
            {...field('period')}
            value={period}
          />
          {period === 'custom' && (
            <>
              <TextInput label="Desde" type="date" max={values['to']} {...field('from')} />
              <TextInput label="Hasta" type="date" min={values['from']} {...field('to')} />
            </>
          )}
        </>
      )}
      {has('compare') && (
        <>
          <TextInput
            label="Comparar desde"
            type="date"
            hint="Vacío: el periodo anterior de la misma duración"
            {...field('compareFrom')}
          />
          <TextInput label="Comparar hasta" type="date" {...field('compareTo')} />
        </>
      )}
      {has('branch') && options.branches.length > 1 && (
        <Select
          label="Sucursal"
          options={[
            ...any('Todas'),
            ...options.branches.map((b) => ({ value: b.id, label: b.name })),
          ]}
          {...field('branchId')}
        />
      )}
      {has('groupBy') && (
        <Select
          label="Agrupar por"
          options={GROUP_BY.map((g) => ({ value: g, label: GROUP_LABEL[g] }))}
          {...field('groupBy')}
          value={values['groupBy'] || 'day'}
        />
      )}
      {has('orderType') && (
        <Select
          label="Tipo de orden"
          options={[
            ...any('Todos'),
            ...options.orderTypes.map((t) => ({ value: t.code, label: t.name })),
          ]}
          {...field('orderType')}
        />
      )}
      {has('category') && (
        <Select
          label="Categoría"
          options={[
            ...any('Todas'),
            ...options.categories.map((c) => ({ value: c.id, label: c.name })),
          ]}
          {...field('categoryId')}
        />
      )}
      {has('waiter') && (
        <Select
          label="Mesero"
          options={[...any('Todos'), ...options.users.map((u) => ({ value: u.id, label: u.name }))]}
          {...field('waiterId')}
        />
      )}
      {has('register') && (
        <Select
          label="Caja"
          options={[
            ...any('Todas'),
            ...options.registers.map((r) => ({ value: r.id, label: r.name })),
          ]}
          {...field('registerId')}
        />
      )}
      {has('status') && (
        <Select
          label="Estado"
          options={[
            ...any('Todos'),
            ...BILL_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
          ]}
          {...field('status')}
        />
      )}
      {has('user') && (
        <Select
          label="Usuario"
          options={[...any('Todos'), ...options.users.map((u) => ({ value: u.id, label: u.name }))]}
          {...field('userId')}
        />
      )}
      {has('action') && (
        <TextInput
          label="Acción"
          placeholder="Ej. bill. o config."
          hint="Empieza con…"
          {...field('action')}
        />
      )}
      {has('onlyBelowTarget') && (
        <Switch
          label="Solo bajo el objetivo"
          checked={values['onlyBelowTarget'] === 'true'}
          onChange={(v) => onChange('onlyBelowTarget', v ? 'true' : '')}
        />
      )}
    </div>
  );
}
