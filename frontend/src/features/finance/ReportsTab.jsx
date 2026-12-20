import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Input, Select } from '../../components/ui/Field.jsx';
import { FilterBar, Panel, PrintLayout } from '../../components/ui/Panel.jsx';
import { apiDownload } from '../../services/apiClient.js';
import { Table, localToday, money } from './common.jsx';

const REPORTS = {
  collections: 'Fee collection',
  methods: 'Payment methods',
  outstanding: 'Outstanding fees',
  income: 'Income and expenses',
  expenses: 'Expenses',
  expected: 'Collected against expected',
  scholarships: 'Scholarships',
  discounts: 'Discounts and waivers',
};
const DATED = ['collections', 'methods', 'income', 'expenses'];
const show = (c, v) => (c.type === 'money' ? money(v) : v);

export function ReportsTab() {
  const { me } = useAuth();
  const [name, setName] = useState('collections');
  const [from, setFrom] = useState(`${localToday().slice(0, 7)}-01`);
  const [to, setTo] = useState(localToday());
  const [group, setGroup] = useState('day');
  const dated = DATED.includes(name);
  const query = dated ? new URLSearchParams({ from, to, group }).toString() : '';
  const path = `/finance/reports/${name}${query ? `?${query}` : ''}`;
  const report = useApi(path);
  const data = report.data?.name === name ? report.data : null;
  const rows = (data?.rows ?? []).map((r, i) => ({
    key: i,
    cells: data.columns.map((c) => show(c, r[c.key])),
  }));
  if (rows.length) {
    rows.push({
      key: 'total',
      cells: data.columns.map((c, i) => (
        <strong key={c.key}>
          {i === 0 ? 'Total' : c.key in data.totals && show(c, data.totals[c.key])}
        </strong>
      )),
    });
  }

  return (
    <>
      <FilterBar>
        <Select
          aria-label="Report"
          className="w-auto!"
          value={name}
          onChange={(e) => setName(e.target.value)}
        >
          {Object.entries(REPORTS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        {dated && (
          <>
            <Input
              aria-label="From"
              type="date"
              className="w-auto!"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <Input
              aria-label="To"
              type="date"
              className="w-auto!"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </>
        )}
        {(name === 'collections' || name === 'income') && (
          <Select
            aria-label="Grouped by"
            className="w-auto!"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </Select>
        )}
        <Button size="sm" variant="secondary" onClick={() => window.print()}>
          Print
        </Button>
        {me.permissions.includes('reports.export') && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => apiDownload(`${path}${query ? '&' : '?'}format=xlsx`, `${name}.xlsx`)}
          >
            Excel
          </Button>
        )}
      </FilterBar>
      <Alert>{report.error?.message}</Alert>
      <PrintLayout title={REPORTS[name]} schoolName={me.activeSchool?.name}>
        <Panel
          title={`${REPORTS[name]}${data ? ` (${data.currency})` : ''}`}
          description="Only confirmed payments count as money received."
          bodyClassName="p-0"
        >
          {data && (
            <Table
              head={data.columns.map((c) => ({ label: c.label, end: c.type !== 'text' }))}
              empty="Nothing in this period."
              rows={rows}
            />
          )}
        </Panel>
      </PrintLayout>
    </>
  );
}
