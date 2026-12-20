import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { Dialog } from '../../components/ui/Dialog.jsx';
import {
  Checkbox,
  FormField,
  Input,
  Select,
  fieldErrors,
  formErrorText,
} from '../../components/ui/Field.jsx';

/**
 * A small form in a dialog, described by its fields:
 *   { name, label, type: 'text' | 'number' | 'date' | 'time' | 'select' | 'checkbox', required, hint,
 *     options: [{ value, label }], nullable, min, max, maxLength }
 * `onSubmit(body)` does the request; a thrown error is shown in the dialog, success closes it.
 */
export function EntityDialog({
  open,
  title,
  description,
  fields,
  initial,
  submitLabel = 'Save',
  onClose,
  onSubmit,
  onValuesChange,
}) {
  const [values, setValues] = useState({});
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const start = {};
    for (const f of fields) {
      const v = initial?.[f.name];
      start[f.name] =
        f.type === 'checkbox' ? Boolean(v ?? f.default ?? false) : (v ?? f.default ?? '');
    }
    setValues(start);
    setErrors({});
    setError('');
    // `fields` and `initial` are rebuilt on each render by callers; only reopening resets the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError('');
    const body = {};
    for (const f of fields) {
      const v = values[f.name];
      if (f.type === 'checkbox') body[f.name] = Boolean(v);
      else if (v === '' || v == null) {
        if (f.nullable) body[f.name] = null;
      } else body[f.name] = f.type === 'number' ? Number(v) : v;
    }
    try {
      await onSubmit(body);
      onClose();
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(
        formErrorText(
          err,
          fields.map((f) => f.name),
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  const set = (name, v) => {
    const next = { ...values, [name]: v };
    setValues(next);
    onValuesChange?.(next);
  };
  const formId = `entity-form-${title.replace(/\W+/g, '-').toLowerCase()}`;

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} busy={busy}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="space-y-4" noValidate>
        {fields.map((f) =>
          f.type === 'checkbox' ? (
            <Checkbox
              key={f.name}
              label={f.label}
              description={f.hint}
              checked={Boolean(values[f.name])}
              onChange={(e) => set(f.name, e.target.checked)}
            />
          ) : (
            <FormField
              key={f.name}
              label={f.label}
              required={f.required}
              hint={f.hint}
              error={errors[f.name]}
            >
              {(a) =>
                f.type === 'select' ? (
                  <Select
                    {...a}
                    value={values[f.name] ?? ''}
                    error={errors[f.name]}
                    onChange={(e) => set(f.name, e.target.value)}
                  >
                    {(f.required && !f.emptyLabel
                      ? []
                      : [{ value: '', label: f.emptyLabel ?? 'None' }]
                    )
                      .concat(f.options)
                      .map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                  </Select>
                ) : (
                  <Input
                    {...a}
                    type={['number', 'date', 'time'].includes(f.type) ? f.type : 'text'}
                    value={values[f.name] ?? ''}
                    min={f.min}
                    max={f.max}
                    maxLength={f.maxLength}
                    error={errors[f.name]}
                    onChange={(e) => set(f.name, e.target.value)}
                  />
                )
              }
            </FormField>
          ),
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/**
 * Pick several items, optionally marking each as compulsory. `selected` is an array of
 * { id, isCompulsory }; `onSave` receives the same shape.
 */
export function ChecklistDialog({
  open,
  title,
  description,
  items,
  selected,
  withCompulsory,
  emptyText,
  onClose,
  onSave,
}) {
  const [chosen, setChosen] = useState(new Map());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setChosen(new Map(selected.map((s) => [s.id, s.isCompulsory ?? true])));
      setError('');
    }
    // Only reopening resets the choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function save() {
    setBusy(true);
    setError('');
    try {
      await onSave([...chosen].map(([id, isCompulsory]) => ({ id, isCompulsory })));
      onClose();
    } catch (err) {
      setError(err?.message ?? 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} busy={busy}>
            Save
          </Button>
        </>
      }
    >
      {items.length === 0 ? (
        <p className="text-sm text-muted">{emptyText ?? 'Nothing to choose from yet.'}</p>
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {items.map((it) => {
            const on = chosen.has(it.id);
            return (
              <li key={it.id} className="flex flex-wrap items-center justify-between gap-2">
                <Checkbox
                  label={it.label}
                  description={it.hint}
                  checked={on}
                  onChange={(e) =>
                    setChosen((m) => {
                      const n = new Map(m);
                      if (e.target.checked) n.set(it.id, true);
                      else n.delete(it.id);
                      return n;
                    })
                  }
                />
                {withCompulsory && on && (
                  <Checkbox
                    label="Compulsory"
                    checked={chosen.get(it.id)}
                    onChange={(e) => setChosen((m) => new Map(m).set(it.id, e.target.checked))}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
