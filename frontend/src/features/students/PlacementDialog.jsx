import { useEffect, useMemo, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { Dialog } from '../../components/ui/Dialog.jsx';
import { FormField, Input, Select } from '../../components/ui/Field.jsx';
import { api } from '../../services/apiClient.js';
import { post } from './common.js';

const TITLE = {
  ENROL: 'Enrol in a class',
  PROMOTE: 'Promote',
  REPEAT: 'Repeat the grade',
  TRANSFER_CLASS: 'Transfer to another class',
};
const HELP = {
  ENROL: 'First placement of this student.',
  PROMOTE:
    'Ends the current enrollment and starts the next one in a higher grade. The old record is kept.',
  REPEAT: 'Ends the current enrollment and starts a new one in the same grade, in a later year.',
  TRANSFER_CLASS: 'Moves the student to another class of the same year. The old record is kept.',
};

/** Classes and sections of one academic year, loaded when the year is chosen. */
function useYearStructure(yearId, open) {
  const [state, setState] = useState({ classes: [], sections: [], loading: false });
  useEffect(() => {
    if (!open || !yearId) return undefined;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    api(`/academics/structure?academicYearId=${yearId}`)
      .then(({ data }) => {
        if (!live) return;
        const grade = new Map(data.gradeLevels.map((g) => [g.id, g]));
        const classes = [...data.classes]
          .filter((c) => c.status === 'ACTIVE')
          .sort(
            (a, b) =>
              (grade.get(a.gradeLevelId)?.sequence ?? 0) -
                (grade.get(b.gradeLevelId)?.sequence ?? 0) || a.name.localeCompare(b.name),
          )
          .map((c) => ({
            id: c.id,
            label: `${grade.get(c.gradeLevelId)?.name ?? ''} – ${c.name}`,
          }));
        setState({ classes, sections: data.sections, loading: false });
      })
      .catch(() => live && setState({ classes: [], sections: [], loading: false }));
    return () => {
      live = false;
    };
  }, [yearId, open]);
  return state;
}

/**
 * One dialog for every placement: enrol, promote, repeat, transfer class (mode), or just change
 * the section of the current class (mode 'SECTION').
 */
export function PlacementDialog({ open, mode, student, years, current, onClose, onDone }) {
  const openYears = useMemo(() => years.filter((y) => y.status !== 'CLOSED'), [years]);
  const [yearId, setYearId] = useState('');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const sectionMode = mode === 'SECTION';
  const lockedYear = mode === 'TRANSFER_CLASS' || sectionMode;

  useEffect(() => {
    if (!open) return;
    const currentStart = years.find((y) => y.id === current?.academicYearId)?.startDate;
    const nextYear =
      (mode === 'PROMOTE' || mode === 'REPEAT') && currentStart
        ? [...openYears]
            .filter((y) => y.startDate > currentStart)
            .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
        : null;
    const startYear = lockedYear
      ? current?.academicYearId
      : (nextYear ?? openYears.find((y) => y.status === 'ACTIVE') ?? openYears[0])?.id;
    setYearId(startYear ?? '');
    setClassId(sectionMode ? (current?.classId ?? '') : '');
    setSectionId(sectionMode ? (current?.sectionId ?? '') : '');
    setDate('');
    setNote('');
    setError('');
    // Re-initialised only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const { classes, sections, loading } = useYearStructure(yearId, open);
  const classSections = sections.filter((s) => s.classId === classId);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (sectionMode) {
        await api(`/students/${student.id}/enrollments/current/section`, {
          method: 'PUT',
          body: { sectionId: sectionId || null },
        });
      } else if (mode === 'ENROL') {
        await post(`/${student.id}/enrollments`, {
          academicYearId: yearId,
          classId,
          ...(sectionId && { sectionId }),
          ...(date && { date }),
          ...(note && { note }),
        });
      } else {
        await post(`/${student.id}/enrollments/move`, {
          kind: mode,
          academicYearId: yearId,
          classId,
          ...(sectionId && { sectionId }),
          ...(date && { date }),
          ...(note && { note }),
        });
      }
      onDone();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      title={sectionMode ? 'Change section' : (TITLE[mode] ?? '')}
      description={sectionMode ? 'Stays in the same class.' : HELP[mode]}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="placement-form"
            busy={busy}
            disabled={!sectionMode && !classId}
          >
            Save
          </Button>
        </>
      }
    >
      <form id="placement-form" onSubmit={submit} className="space-y-4" noValidate>
        {!sectionMode && (
          <>
            <FormField label="Academic year" required>
              {(a) => (
                <Select
                  {...a}
                  value={yearId}
                  disabled={lockedYear}
                  onChange={(e) => {
                    setYearId(e.target.value);
                    setClassId('');
                    setSectionId('');
                  }}
                >
                  {openYears.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                      {y.status === 'ACTIVE' ? ' (active)' : ''}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField label="Class" required>
              {(a) => (
                <Select
                  {...a}
                  value={classId}
                  disabled={loading}
                  onChange={(e) => {
                    setClassId(e.target.value);
                    setSectionId('');
                  }}
                >
                  <option value="">Choose a class</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          </>
        )}
        {(classSections.length > 0 || sectionMode) && (
          <FormField label="Section">
            {(a) => (
              <Select {...a} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                <option value="">No section</option>
                {classSections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        )}
        {!sectionMode && (
          <>
            <FormField
              label="Date"
              hint="Leave empty for the default (today, or the start of the year)."
            >
              {(a) => (
                <Input {...a} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              )}
            </FormField>
            <FormField label="Note">
              {(a) => (
                <Input
                  {...a}
                  value={note}
                  maxLength={500}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </FormField>
          </>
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
