import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { ChecklistDialog, EntityDialog } from './forms.jsx';
import { opts, patch, post, put } from './common.js';
import { ACTIONS_HEADER, Actions, ArchiveDialog } from './shared.jsx';

export function ClassesTab({ ctx }) {
  const { data, year, canYearData } = ctx;
  const [dialog, setDialog] = useState(null);
  const [archive, setArchive] = useState(null);
  const [openId, setOpenId] = useState(null);

  const grade = useMemo(() => new Map(data.gradeLevels.map((g) => [g.id, g])), [data]);
  const room = useMemo(() => new Map(data.classrooms.map((r) => [r.id, r])), [data]);
  const member = useMemo(() => new Map(data.members.map((m) => [m.id, m.fullName])), [data]);
  const subject = useMemo(() => new Map(data.subjects.map((s) => [s.id, s])), [data]);
  const selected = data.classes.find((c) => c.id === openId) ?? null;
  const sectionsOf = (cid) => data.sections.filter((s) => s.classId === cid);
  const subjectsOf = (cid) => data.classSubjects.filter((s) => s.classId === cid);
  const teachersOf = (csid) => data.teacherAssignments.filter((t) => t.classSubjectId === csid);
  const roomOptions = opts(data.classrooms, (r) => `${r.code} – ${r.name} (${r.capacity})`);
  const className = (c) => `${grade.get(c.gradeLevelId)?.name ?? ''} – ${c.name}`;

  const classFields = (editing) => [
    ...(editing
      ? []
      : [
          {
            name: 'gradeLevelId',
            label: 'Grade level',
            type: 'select',
            required: true,
            options: opts(data.gradeLevels, (g) => g.name),
          },
        ]),
    {
      name: 'name',
      label: 'Class name',
      required: true,
      maxLength: 100,
      hint: 'Unique within the grade level and year, for example A',
    },
    { name: 'capacity', label: 'Capacity', type: 'number', nullable: true, min: 1, max: 500 },
    {
      name: 'classroomId',
      label: 'Classroom',
      type: 'select',
      nullable: true,
      emptyLabel: 'No classroom',
      options: roomOptions,
    },
    {
      name: 'classTeacherId',
      label: 'Class teacher',
      type: 'select',
      nullable: true,
      emptyLabel: 'No class teacher',
      options: opts(data.members, (m) => m.fullName),
    },
    ...(editing
      ? [
          {
            name: 'status',
            label: 'Status',
            type: 'select',
            required: true,
            options: [
              { value: 'ACTIVE', label: 'Active' },
              { value: 'INACTIVE', label: 'Inactive' },
            ],
          },
        ]
      : []),
  ];

  const sectionFields = [
    { name: 'name', label: 'Section name', required: true, maxLength: 50 },
    {
      name: 'capacity',
      label: 'Capacity',
      type: 'number',
      nullable: true,
      min: 1,
      max: 500,
      hint: 'Cannot exceed the class or classroom capacity',
    },
    {
      name: 'classroomId',
      label: 'Classroom',
      type: 'select',
      nullable: true,
      emptyLabel: 'No classroom',
      options: roomOptions,
    },
  ];

  const cols = [
    {
      key: 'name',
      header: 'Class',
      cell: (c) => <span className="font-medium">{className(c)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      hideBelow: 'sm',
      cell: (c) => (c.status === 'ACTIVE' ? 'Active' : 'Inactive'),
    },
    { key: 'cap', header: 'Capacity', hideBelow: 'md', cell: (c) => c.capacity ?? '—' },
    {
      key: 'room',
      header: 'Room',
      hideBelow: 'md',
      cell: (c) => room.get(c.classroomId)?.code ?? '—',
    },
    {
      key: 'teacher',
      header: 'Class teacher',
      hideBelow: 'sm',
      cell: (c) => (c.classTeacherId ? (member.get(c.classTeacherId) ?? 'Assigned') : '—'),
    },
    {
      key: 'n',
      header: 'Sections / subjects',
      hideBelow: 'lg',
      cell: (c) => `${sectionsOf(c.id).length} / ${subjectsOf(c.id).length}`,
    },
    {
      key: 'a',
      header: ACTIONS_HEADER,
      cell: (c) => (
        <Actions>
          <Button
            size="sm"
            variant="secondary"
            aria-pressed={openId === c.id}
            onClick={() => setOpenId(openId === c.id ? null : c.id)}
          >
            {openId === c.id ? 'Hide details' : 'Details'}
          </Button>
          {canYearData && (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setDialog({ kind: 'edit', row: c })}
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setArchive({ row: c, noun: 'class', path: 'classes' })}
              >
                Archive
              </Button>
            </>
          )}
        </Actions>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <Panel
        title={year ? `Classes – ${year.name}` : 'Classes'}
        description="A class belongs to one grade level in one academic year."
        bodyClassName="p-0"
        actions={
          canYearData && (
            <Button
              size="sm"
              icon={Plus}
              disabled={!data.gradeLevels.length}
              onClick={() => setDialog({ kind: 'new' })}
            >
              Add class
            </Button>
          )
        }
      >
        <DataTable
          caption="Classes"
          columns={cols}
          rows={data.classes}
          empty={year ? 'No classes in this year yet.' : 'Create an academic year first.'}
        />
      </Panel>

      {selected && (
        <Panel
          title={className(selected)}
          description="Sections, subjects and who teaches them."
          actions={
            canYearData && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDialog({ kind: 'section' })}
                >
                  Add section
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDialog({ kind: 'subjects' })}
                >
                  Choose subjects
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    ctx.act(async () => {
                      const res = await post(`/classes/${selected.id}/apply-curriculum`);
                      return `${res.data.added} subject(s) added from the grade level's curriculum.`;
                    })
                  }
                >
                  Apply curriculum
                </Button>
              </>
            )
          }
        >
          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                Sections
              </h3>
              {sectionsOf(selected.id).length === 0 ? (
                <p className="text-sm text-muted">No sections. The class is taught as one group.</p>
              ) : (
                <ul className="divide-y divide-line/60 text-sm">
                  {sectionsOf(selected.id).map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                      <span>
                        <span className="font-medium">{s.name}</span>
                        <span className="text-muted">
                          {s.capacity ? ` · capacity ${s.capacity}` : ''}
                          {s.classroomId ? ` · ${room.get(s.classroomId)?.code}` : ''}
                        </span>
                      </span>
                      {canYearData && (
                        <Actions>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setDialog({ kind: 'sectionEdit', row: s })}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              setArchive({ row: s, noun: 'section', path: 'sections' })
                            }
                          >
                            Archive
                          </Button>
                        </Actions>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                Subjects and teachers
              </h3>
              {subjectsOf(selected.id).length === 0 ? (
                <p className="text-sm text-muted">
                  No subjects yet. Apply the curriculum or choose subjects.
                </p>
              ) : (
                <ul className="divide-y divide-line/60 text-sm">
                  {subjectsOf(selected.id).map((cs) => (
                    <li key={cs.id} className="flex items-center justify-between gap-2 py-2">
                      <span>
                        <span className="font-medium">
                          {subject.get(cs.subjectId)?.name ?? '…'}
                        </span>
                        <span className="text-muted">
                          {cs.isCompulsory ? '' : ' (optional)'}
                          {' · '}
                          {teachersOf(cs.id).length
                            ? teachersOf(cs.id)
                                .map((t) => member.get(t.membershipId) ?? 'Assigned')
                                .join(', ')
                            : 'no teacher'}
                        </span>
                      </span>
                      {canYearData && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setDialog({ kind: 'teachers', row: cs })}
                        >
                          Teachers
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Panel>
      )}

      <EntityDialog
        open={dialog?.kind === 'new'}
        title="Add class"
        fields={classFields(false)}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await post('/classes', { ...b, academicYearId: year.id });
          ctx.done('Class added.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'edit'}
        title="Edit class"
        fields={classFields(true)}
        initial={dialog?.row}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await patch(`/classes/${dialog.row.id}`, { ...b, version: dialog.row.version });
          ctx.done('Class updated.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'section' || dialog?.kind === 'sectionEdit'}
        title={dialog?.kind === 'sectionEdit' ? 'Edit section' : 'Add section'}
        fields={sectionFields}
        initial={dialog?.kind === 'sectionEdit' ? dialog.row : undefined}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          if (dialog.kind === 'sectionEdit') {
            await patch(`/sections/${dialog.row.id}`, { ...b, version: dialog.row.version });
          } else {
            await post('/sections', { ...b, classId: selected.id });
          }
          ctx.done('Section saved.');
        }}
      />
      <ChecklistDialog
        open={dialog?.kind === 'subjects'}
        title="Subjects of this class"
        withCompulsory
        items={data.subjects.map((s) => ({ id: s.id, label: s.name, hint: s.code }))}
        selected={
          selected
            ? subjectsOf(selected.id).map((s) => ({
                id: s.subjectId,
                isCompulsory: s.isCompulsory,
              }))
            : []
        }
        emptyText="Add subjects first (Subjects and rooms tab)."
        onClose={() => setDialog(null)}
        onSave={async (sel) => {
          await put(`/classes/${selected.id}/subjects`, {
            subjects: sel.map((s) => ({ subjectId: s.id, isCompulsory: s.isCompulsory })),
          });
          ctx.done('Class subjects saved.');
        }}
      />
      <ChecklistDialog
        open={dialog?.kind === 'teachers'}
        title={`Teachers – ${subject.get(dialog?.row?.subjectId)?.name ?? ''}`}
        description="Active members of this school."
        items={data.members.map((m) => ({ id: m.id, label: m.fullName }))}
        selected={dialog?.row ? teachersOf(dialog.row.id).map((t) => ({ id: t.membershipId })) : []}
        onClose={() => setDialog(null)}
        onSave={async (sel) => {
          await put(`/class-subjects/${dialog.row.id}/teachers`, {
            membershipIds: sel.map((s) => s.id),
          });
          ctx.done('Teachers saved.');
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
