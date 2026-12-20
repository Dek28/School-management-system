import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Download, Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { apiDownload } from '../../services/apiClient.js';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { CONNECTIVITY, useConnectivity } from '../../offline/connectivity.js';
import { ColumnChart } from '../../components/charts/Charts.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Input, Select } from '../../components/ui/Field.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { money, Table } from '../finance/common.jsx';

const NUMERIC = ['money', 'count', 'number', 'percent'];
const show = (column, value) => {
  if (value === null || value === undefined || value === '') return '—';
  if (column.type === 'money') return money(value);
  return column.type === 'percent' ? `${value}%` : value;
};
const when = (iso) => new Date(iso).toLocaleString();

/** The chart draws 2 to 31 values, none negative and not all zero; anything else is read from the table. */
function chartData(report) {
  if (!report.chart) return null;
  const data = report.rows.map((r) => ({
    key: r[report.chart.x],
    label: String(r[report.chart.x]),
    value: Number(r[report.chart.y] ?? 0),
  }));
  return data.length > 1 &&
    data.length <= 31 &&
    data.every((d) => d.value >= 0) &&
    data.some((d) => d.value > 0)
    ? data
    : null;
}

function Result({ report, savedCopy }) {
  const chart = chartData(report);
  const y = report.columns.find((c) => c.key === report.chart?.y);
  const about = [
    report.subtitle,
    report.range && `${report.range.from} to ${report.range.to}`,
    report.currency,
  ]
    .filter(Boolean)
    .join(' · ');
  const rows = report.rows.map((row, i) => ({
    key: i,
    cells: report.columns.map((c) => show(c, row[c.key])),
  }));
  if (Object.keys(report.totals).length && rows.length) {
    rows.push({
      key: 'total',
      cells: report.columns.map((c, i) => (
        <strong key={c.key}>
          {report.totals[c.key] !== undefined ? show(c, report.totals[c.key]) : i ? '' : 'Total'}
        </strong>
      )),
    });
  }
  return (
    <Panel title={report.name} description={about || undefined}>
      <div className="space-y-3">
        {savedCopy ? (
          <Alert>
            Saved copy from {when(report.generatedAt)}. It is not up to date and cannot be filtered.
          </Alert>
        ) : (
          <p className="text-xs text-muted">Generated {when(report.generatedAt)}</p>
        )}
        {report.truncated && (
          <Alert>Only the first {report.rows.length} rows are shown. Narrow the filters.</Alert>
        )}
        {chart && (
          <ColumnChart
            data={chart}
            title={report.name}
            valueLabel={y?.label ?? 'Value'}
            categoryLabel={report.columns[0].label}
          />
        )}
        <Table
          empty="No records match."
          head={report.columns.map((c) => ({ label: c.label, end: NUMERIC.includes(c.type) }))}
          rows={rows}
        />
      </div>
    </Panel>
  );
}

function Filters({ report, values, onChange }) {
  const has = (f) => report.filters.includes(f);
  const years = useApi(has('academicYearId') ? '/academics/years' : null);
  const terms = useApi(has('termId') ? '/academics/terms' : null);
  const classes = useApi(has('classId') ? '/academics/classes' : null);
  const subjects = useApi(has('subjectId') ? '/academics/subjects' : null);
  const named = (rows) => (rows ?? []).map((r) => ({ value: r.id, label: r.name }));
  const fields = [
    has('from') && { name: 'from', label: 'From', type: 'date' },
    has('to') && { name: 'to', label: 'To', type: 'date' },
    has('academicYearId') && {
      name: 'academicYearId',
      label: 'School year',
      options: named(years.data),
      any: 'Current year',
    },
    has('termId') && { name: 'termId', label: 'Term', options: named(terms.data) },
    has('classId') && { name: 'classId', label: 'Class', options: named(classes.data) },
    has('subjectId') && { name: 'subjectId', label: 'Subject', options: named(subjects.data) },
    has('studentStatus') && {
      name: 'studentStatus',
      label: 'Student status',
      options: ['ACTIVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED'].map((v) => ({
        value: v,
        label: v[0] + v.slice(1).toLowerCase(),
      })),
    },
    {
      name: 'search',
      label: report.key === 'statement' ? 'Admission number' : 'Search',
    },
  ].filter(Boolean);
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {fields.map((f) => (
        <FormField key={f.name} label={f.label}>
          {(a) =>
            f.options ? (
              <Select
                {...a}
                value={values[f.name] ?? ''}
                onChange={(e) => onChange(f.name, e.target.value)}
              >
                <option value="">{f.any ?? 'All'}</option>
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                {...a}
                type={f.type ?? 'text'}
                value={values[f.name] ?? ''}
                onChange={(e) => onChange(f.name, e.target.value)}
              />
            )
          }
        </FormField>
      ))}
    </div>
  );
}

const queryOf = (values, extra = {}) => {
  const q = new URLSearchParams(
    Object.entries({ ...values, ...extra }).filter(([, v]) => v !== ''),
  ).toString();
  return q ? `?${q}` : '';
};

function Online({ def, canExport }) {
  const { db } = useOffline();
  const [values, setValues] = useState({});
  const [applied, setApplied] = useState({});
  const [error, setError] = useState('');
  // A statement needs a student before there is anything to ask for.
  const ready = def.key !== 'statement' || applied.search;
  const result = useApi(ready ? `/reports/${def.key}${queryOf(applied)}` : null);
  const report = result.data?.key === def.key ? result.data : null;

  // Keep the last unfiltered copy of non-confidential reports for when there is no connection.
  useEffect(() => {
    if (!db || !report || report.confidential || Object.values(applied).some(Boolean)) return;
    db.reportCache.put({ id: report.key, report }).catch(() => {});
  }, [db, report, applied]);

  const download = (format) => {
    setError('');
    apiDownload(`/reports/${def.key}${queryOf(applied, { format })}`, `${def.key}.${format}`).catch(
      (e) => setError(e.message),
    );
  };

  return (
    <>
      <form
        className="space-y-3 print:hidden"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(values);
          if (JSON.stringify(values) === JSON.stringify(applied)) result.reload();
        }}
      >
        <Filters
          report={def}
          values={values}
          onChange={(k, v) => setValues((s) => ({ ...s, [k]: v }))}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit">Show report</Button>
          {canExport &&
            report &&
            [
              ['csv', 'CSV'],
              ['xlsx', 'Excel'],
              ['pdf', 'PDF'],
            ].map(([format, label]) => (
              <Button
                key={format}
                type="button"
                variant="secondary"
                icon={Download}
                onClick={() => download(format)}
              >
                {label}
              </Button>
            ))}
          {report && (
            <Button type="button" variant="secondary" icon={Printer} onClick={() => window.print()}>
              Print
            </Button>
          )}
        </div>
      </form>
      {(error || result.error) && <Alert>{error || result.error.message}</Alert>}
      {!ready && (
        <p className="text-sm text-muted">Type an admission number and show the report.</p>
      )}
      {result.loading && <p className="text-sm text-muted">Loading…</p>}
      {report && !result.error && <Result report={report} />}
    </>
  );
}

/** Without a connection: only the copies saved earlier on this device. */
function Saved() {
  const { db } = useOffline();
  const [saved, setSaved] = useState([]);
  const [key, setKey] = useState('');
  useEffect(() => {
    if (!db) return;
    db.reportCache
      .toArray()
      .then(setSaved)
      .catch(() => {});
  }, [db]);
  const chosen = saved.find((s) => s.id === key) ?? saved[0];
  if (!chosen) {
    return <p className="text-sm text-muted">No report has been saved on this device yet.</p>;
  }
  return (
    <>
      <FormField label="Saved report">
        {(a) => (
          <Select {...a} value={chosen.id} onChange={(e) => setKey(e.target.value)}>
            {saved.map((s) => (
              <option key={s.id} value={s.id}>
                {s.report.name}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <Result report={chosen.report} savedCopy />
    </>
  );
}

function Picker() {
  const { me } = useAuth();
  const list = useApi('/reports');
  const [params, setParams] = useSearchParams();
  if (!list.data) {
    return list.error ? <Alert>{list.error.message}</Alert> : <p className="text-sm">Loading…</p>;
  }
  if (!list.data.length) {
    return <p className="text-sm text-muted">No reports are open to your role.</p>;
  }
  const def = list.data.find((r) => r.key === params.get('report')) ?? list.data[0];
  const groups = [...new Set(list.data.map((r) => r.group))];
  return (
    <>
      <div className="print:hidden">
        <FormField label="Report">
          {(a) => (
            <Select {...a} value={def.key} onChange={(e) => setParams({ report: e.target.value })}>
              {groups.map((g) => (
                <optgroup key={g} label={g}>
                  {list.data
                    .filter((r) => r.group === g)
                    .map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </Select>
          )}
        </FormField>
      </div>
      <Online key={def.key} def={def} canExport={me.permissions.includes('reports.export')} />
    </>
  );
}

export function ReportsCentre() {
  const { me } = useAuth();
  const { network } = useConnectivity();
  const offline = me.offlineSession || network !== CONNECTIVITY.ONLINE;
  return (
    <>
      <PageHeader title="Reports" description="Figures taken from the school’s records." />
      <div className="space-y-3">{offline ? <Saved /> : <Picker />}</div>
    </>
  );
}
