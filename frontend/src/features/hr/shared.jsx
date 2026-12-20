import { useState } from 'react';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Input, Select } from '../../components/ui/Field.jsx';

export function useStaffList() {
  const list = useApi('/staff?pageSize=100');
  return (list.data ?? []).map((s) => ({
    value: s.id,
    label: `${s.firstName} ${s.lastName}`,
  }));
}

/** Staff and department options from a module's own names-only list. */
export function useLookups(path) {
  const { data } = useApi(path);
  const list = (rows) => (rows ?? []).map((r) => ({ value: r.id, label: r.name }));
  return { staff: list(data?.staff), departments: list(data?.departments) };
}

/**
 * A small form. `fields` are { name, label, type?, options?, initial? }. `onSubmit` gets the
 * values and may throw; the message is shown under the form.
 */
export function MiniForm({ fields, submit, onSubmit }) {
  const blank = () => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? '']));
  const [values, setValues] = useState(blank);
  const [error, setError] = useState('');
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }));
  async function send(e) {
    e.preventDefault();
    setError('');
    try {
      await onSubmit(values);
      setValues(blank());
    } catch (err) {
      setError(err.details?.[0]?.message ?? err.message);
    }
  }
  return (
    <form onSubmit={send} className="grid gap-3 sm:grid-cols-3">
      {fields.map((f) => (
        <FormField key={f.name} label={f.label}>
          {(a) =>
            f.options ? (
              <Select {...a} value={values[f.name]} onChange={set(f.name)}>
                <option value="">Choose…</option>
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            ) : (
              <Input {...a} type={f.type ?? 'text'} value={values[f.name]} onChange={set(f.name)} />
            )
          }
        </FormField>
      ))}
      {error && (
        <div className="sm:col-span-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="self-end">
        <Button type="submit">{submit}</Button>
      </div>
    </form>
  );
}
