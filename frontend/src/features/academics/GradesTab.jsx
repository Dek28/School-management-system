import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { ChecklistDialog, EntityDialog } from './forms.jsx';
import { opts, patch, post, put } from './common.js';
import { ACTIONS_HEADER, Actions, ArchiveDialog } from './shared.jsx';

export function GradesTab({ ctx }) {
  const { data, canRef } = ctx;
  const [dialog, setDialog] = useState(null);
  const [archive, setArchive] = useState(null);
  const levelName = useMemo(() => new Map(data.educationLevels.map((l) => [l.id, l.name])), [data]);
  const subjectName = useMemo(() => new Map(data.subjects.map((s) => [s.id, s.name])), [data]);
  const curriculumOf = (gid) => data.gradeSubjects.filter((g) => g.gradeLevelId === gid);

  const levelFields = [
    {
      name: 'name',
      label: 'Name',
      required: true,
      maxLength: 100,
      hint: 'For example Primary or Lower secondary',
    },
    {
      name: 'sequence',
      label: 'Order',
      type: 'number',
      required: true,
      min: 1,
      max: 100,
      default: data.educationLevels.length + 1,
    },
  ];
  const gradeFields = (editing) => [
    ...(editing
      ? []
      : [
          {
            name: 'educationLevelId',
            label: 'Education level',
            type: 'select',
            required: true,
            options: opts(data.educationLevels, (l) => l.name),
          },
        ]),
    {
      name: 'code',
      label: 'Code',
      required: true,
      maxLength: 20,
      hint: 'Short and unique, for example G5',
    },
    { name: 'name', label: 'Name', required: true, maxLength: 100 },
    {
      name: 'sequence',
      label: 'Order',
      type: 'number',
      required: true,
      min: 1,
      max: 200,
      default: data.gradeLevels.length + 1,
      hint: 'Position within the whole school, lowest first',
    },
  ];

  const levelCols = [
    { key: 'seq', header: 'Order', cell: (l) => l.sequence },
    {
      key: 'name',
      header: 'Education level',
      cell: (l) => <span className="font-medium">{l.name}</span>,
    },
    ...(canRef
      ? [
          {
            key: 'a',
            header: ACTIONS_HEADER,
            cell: (l) => (
              <Actions>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDialog({ kind: 'levelEdit', row: l })}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setArchive({ row: l, noun: 'education level', path: 'education-levels' })
                  }
                >
                  Archive
                </Button>
              </Actions>
            ),
          },
        ]
      : []),
  ];

  const gradeCols = [
    { key: 'seq', header: 'Order', cell: (g) => g.sequence },
    { key: 'code', header: 'Code', cell: (g) => g.code },
    {
      key: 'name',
      header: 'Grade level',
      cell: (g) => <span className="font-medium">{g.name}</span>,
    },
    {
      key: 'level',
      header: 'Education level',
      hideBelow: 'sm',
      cell: (g) => levelName.get(g.educationLevelId),
    },
    {
      key: 'subjects',
      header: 'Curriculum',
      hideBelow: 'md',
      cell: (g) => {
        const rows = curriculumOf(g.id);
        return rows.length
          ? rows
              .map(
                (r) =>
                  `${subjectName.get(r.subjectId) ?? '…'}${r.isCompulsory ? '' : ' (optional)'}`,
              )
              .join(', ')
          : '—';
      },
    },
    ...(canRef
      ? [
          {
            key: 'a',
            header: ACTIONS_HEADER,
            cell: (g) => (
              <Actions>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDialog({ kind: 'curriculum', row: g })}
                >
                  Curriculum
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDialog({ kind: 'gradeEdit', row: g })}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setArchive({ row: g, noun: 'grade level', path: 'grade-levels' })}
                >
                  Archive
                </Button>
              </Actions>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      <Panel
        title="Education levels"
        description="Stages of schooling as your school defines them. Nothing is fixed to one national system."
        bodyClassName="p-0"
        actions={
          canRef && (
            <Button size="sm" icon={Plus} onClick={() => setDialog({ kind: 'levelNew' })}>
              Add level
            </Button>
          )
        }
      >
        <DataTable
          caption="Education levels"
          columns={levelCols}
          rows={data.educationLevels}
          empty="No education levels yet."
        />
      </Panel>
      <Panel
        title="Grade levels"
        description="Grades, forms or year groups in order, with the subjects each one normally studies."
        bodyClassName="p-0"
        actions={
          canRef && (
            <Button
              size="sm"
              icon={Plus}
              disabled={!data.educationLevels.length}
              onClick={() => setDialog({ kind: 'gradeNew' })}
            >
              Add grade level
            </Button>
          )
        }
      >
        <DataTable
          caption="Grade levels"
          columns={gradeCols}
          rows={data.gradeLevels}
          empty="No grade levels yet."
        />
      </Panel>

      <EntityDialog
        open={dialog?.kind === 'levelNew'}
        title="Add education level"
        fields={levelFields}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await post('/education-levels', b);
          ctx.done('Education level added.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'levelEdit'}
        title="Edit education level"
        fields={levelFields}
        initial={dialog?.row}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await patch(`/education-levels/${dialog.row.id}`, { ...b, version: dialog.row.version });
          ctx.done('Education level updated.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'gradeNew'}
        title="Add grade level"
        fields={gradeFields(false)}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await post('/grade-levels', b);
          ctx.done('Grade level added.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'gradeEdit'}
        title="Edit grade level"
        fields={gradeFields(true)}
        initial={dialog?.row}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await patch(`/grade-levels/${dialog.row.id}`, { ...b, version: dialog.row.version });
          ctx.done('Grade level updated.');
        }}
      />
      <ChecklistDialog
        open={dialog?.kind === 'curriculum'}
        title={`Curriculum – ${dialog?.row?.name ?? ''}`}
        description="Subjects this grade level studies. Classes of the grade can copy this list."
        withCompulsory
        items={data.subjects.map((s) => ({ id: s.id, label: s.name, hint: s.code }))}
        selected={
          dialog?.row
            ? curriculumOf(dialog.row.id).map((g) => ({
                id: g.subjectId,
                isCompulsory: g.isCompulsory,
              }))
            : []
        }
        emptyText="Add subjects first (Subjects and rooms tab)."
        onClose={() => setDialog(null)}
        onSave={async (sel) => {
          await put(`/grade-levels/${dialog.row.id}/subjects`, {
            subjects: sel.map((s) => ({ subjectId: s.id, isCompulsory: s.isCompulsory })),
          });
          ctx.done('Curriculum saved.');
        }}
      />
      {archive && (
        <ArchiveDialog
          target={archive.row}
          noun={archive.noun}
          path={archive.path}
          ctx={ctx}
          onClose={() => setArchive(null)}
        />
      )}
    </div>
  );
}
