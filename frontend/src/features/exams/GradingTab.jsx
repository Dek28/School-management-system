import { useEffect, useState } from 'react';
import { ROUNDINGS, checkBands } from '@sms/shared';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Checkbox, FormField, Input, Select } from '../../components/ui/Field.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { LoadingBlock } from '../../components/ui/States.jsx';
import { api } from '../../services/apiClient.js';

/** A starting point the school edits; nothing is applied until it is saved. */
const STARTING_SCALE = [
  ['A', 80],
  ['B', 70],
  ['C', 60],
  ['D', 50],
  ['F', 0],
].map(([letter, minPercent]) => ({ letter, minPercent, remark: '' }));

const ROUNDING_LABEL = { NEAREST: 'To nearest', UP: 'Up', DOWN: 'Down', NONE: 'No rounding' };

export function GradingTab({ data }) {
  const { syncNow } = useOffline();
  const loaded = useApi('/exams/grading');
  const [form, setForm] = useState(null);
  const [message, setMessage] = useState({ kind: 'success', text: '' });

  useEffect(() => {
    if (loaded.data) setForm(loaded.data);
  }, [loaded.data]);

  if (!form) {
    return loaded.error ? <Alert>{loaded.error.message}</Alert> : <LoadingBlock />;
  }
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setBand = (i, patch) =>
    set({ bands: form.bands.map((b, n) => (n === i ? { ...b, ...patch } : b)) });
  const ruleOf = (subjectId) =>
    form.subjectRules.find((r) => r.subjectId === subjectId) ?? {
      subjectId,
      passMark: null,
      inAverage: true,
      requiredForPromotion: true,
    };
  const setRule = (subjectId, patch) =>
    set({
      subjectRules: [
        ...form.subjectRules.filter((r) => r.subjectId !== subjectId),
        { ...ruleOf(subjectId), ...patch },
      ],
    });
  const num = (v) => (v === '' || v === null ? null : Number(v));

  async function save() {
    const bands = form.bands.map((b) => ({
      letter: b.letter.trim(),
      minPercent: Number(b.minPercent),
      remark: b.remark || null,
    }));
    const problem = checkBands(bands);
    if (problem) return setMessage({ kind: 'error', text: problem });
    try {
      await api('/exams/grading', {
        method: 'PUT',
        body: {
          version: form.version,
          passMark: Number(form.passMark),
          rounding: form.rounding,
          decimals: Number(form.decimals),
          rankingEnabled: form.rankingEnabled,
          rankingTies: form.rankingTies,
          promotionMinAverage: Number(form.promotionMinAverage),
          promotionMaxFailed: Number(form.promotionMaxFailed),
          bands,
          subjectRules: form.subjectRules.map((r) => ({
            subjectId: r.subjectId,
            passMark: num(r.passMark),
            inAverage: r.inAverage,
            requiredForPromotion: r.requiredForPromotion,
          })),
        },
      });
      await loaded.reload();
      setMessage({ kind: 'success', text: 'Grading rules saved.' });
      syncNow();
    } catch (err) {
      setMessage({ kind: 'error', text: err.message });
    }
  }

  const numberField = (name, label) => (
    <FormField label={label}>
      {(a) => (
        <Input
          {...a}
          type="number"
          value={form[name]}
          onChange={(e) => set({ [name]: e.target.value })}
        />
      )}
    </FormField>
  );

  return (
    <>
      {message.text && (
        <div className="mb-3">
          <Alert kind={message.kind}>{message.text}</Alert>
        </div>
      )}
      <Alert kind="info">
        Reports are calculated with the rules saved now, including for results already published.
      </Alert>
      <Panel title="Pass mark, rounding, ranking and promotion" className="mt-3">
        <div className="grid gap-3 sm:grid-cols-3">
          {numberField('passMark', 'Pass mark (%)')}
          <FormField label="Rounding">
            {(a) => (
              <Select
                {...a}
                value={form.rounding}
                onChange={(e) => set({ rounding: e.target.value })}
              >
                {ROUNDINGS.map((r) => (
                  <option key={r} value={r}>
                    {ROUNDING_LABEL[r]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          {numberField('decimals', 'Decimal places')}
          {numberField('promotionMinAverage', 'Average needed for promotion (%)')}
          {numberField('promotionMaxFailed', 'Failed subjects allowed')}
          <FormField label="Equal averages">
            {(a) => (
              <Select
                {...a}
                value={form.rankingTies}
                onChange={(e) => set({ rankingTies: e.target.value })}
              >
                <option value="SHARE">Share a position (1, 2, 2, 4)</option>
                <option value="DENSE">Share, no gap (1, 2, 2, 3)</option>
              </Select>
            )}
          </FormField>
        </div>
        <div className="mt-3">
          <Checkbox
            label="Show class positions"
            checked={form.rankingEnabled}
            onChange={(e) => set({ rankingEnabled: e.target.checked })}
          />
        </div>
      </Panel>
      <Panel
        title="Grades"
        description="Each grade starts at its percentage. One must start at 0."
        className="mt-3"
        actions={
          <>
            {!form.bands.length && (
              <Button size="sm" variant="secondary" onClick={() => set({ bands: STARTING_SCALE })}>
                Start with A–F
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                set({ bands: [...form.bands, { letter: '', minPercent: '', remark: '' }] })
              }
            >
              Add grade
            </Button>
          </>
        }
      >
        {form.bands.length === 0 && <p className="text-sm text-muted">No grades yet.</p>}
        <ul className="space-y-2">
          {form.bands.map((b, i) => (
            // Rows have no identity until saved.
            <li key={i} className="flex flex-wrap items-center gap-2">
              <Input
                aria-label={`Grade ${i + 1} letter`}
                value={b.letter}
                maxLength={5}
                onChange={(e) => setBand(i, { letter: e.target.value })}
                className="!w-20"
              />
              <Input
                aria-label={`Grade ${i + 1} starts at`}
                type="number"
                value={b.minPercent}
                onChange={(e) => setBand(i, { minPercent: e.target.value })}
                className="!w-24"
              />
              <Input
                aria-label={`Grade ${i + 1} remark`}
                placeholder="Remark"
                value={b.remark ?? ''}
                maxLength={50}
                onChange={(e) => setBand(i, { remark: e.target.value })}
                className="!w-48"
              />
              <button
                type="button"
                className="text-xs text-danger hover:underline"
                onClick={() => set({ bands: form.bands.filter((_, n) => n !== i) })}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel
        title="Subject rules"
        description="Leave the pass mark empty to use the school’s."
        className="mt-3"
      >
        {data.subjects.length === 0 && <p className="text-sm text-muted">No subjects yet.</p>}
        <ul className="space-y-2">
          {data.subjects.map((s) => {
            const rule = ruleOf(s.id);
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 text-sm">
                <span className="w-40 font-medium text-ink">{s.name}</span>
                <Input
                  aria-label={`${s.name} pass mark`}
                  type="number"
                  placeholder="Pass mark"
                  value={rule.passMark ?? ''}
                  onChange={(e) => setRule(s.id, { passMark: num(e.target.value) })}
                  className="!w-28"
                />
                <Checkbox
                  label="In average"
                  checked={rule.inAverage}
                  onChange={(e) => setRule(s.id, { inAverage: e.target.checked })}
                />
                <Checkbox
                  label="Counts for promotion"
                  checked={rule.requiredForPromotion}
                  onChange={(e) => setRule(s.id, { requiredForPromotion: e.target.checked })}
                />
              </li>
            );
          })}
        </ul>
      </Panel>
      <div className="mt-3 flex justify-end">
        <Button onClick={save}>Save grading rules</Button>
      </div>
    </>
  );
}
