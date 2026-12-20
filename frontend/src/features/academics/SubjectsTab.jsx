import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { EntityDialog } from './forms.jsx';
import { patch, post } from './common.js';
import { ACTIONS_HEADER, Actions, ArchiveDialog } from './shared.jsx';

const SUBJECT_FIELDS = [
  {
    name: 'code',
    label: 'Code',
    required: true,
    maxLength: 20,
    hint: 'Unique in your school, for example MATH',
  },
  { name: 'name', label: 'Name', required: true, maxLength: 150 },
];
const ROOM_FIELDS = [
  { name: 'code', label: 'Code', required: true, maxLength: 20 },
  { name: 'name', label: 'Name', required: true, maxLength: 100 },
  { name: 'capacity', label: 'Capacity', type: 'number', required: true, min: 1, max: 500 },
];

export function SubjectsTab({ ctx }) {
  const { data, canRef } = ctx;
  const [dialog, setDialog] = useState(null);
  const [archive, setArchive] = useState(null);

  const rowActions = (row, kind, noun, path) => (
    <Actions>
      <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: `${kind}Edit`, row })}>
        Edit
      </Button>
      <Button size="sm" variant="secondary" onClick={() => setArchive({ row, noun, path })}>
        Archive
      </Button>
    </Actions>
  );

  return (
    <div className="space-y-4">
      <Panel
        title="Subjects"
        bodyClassName="p-0"
        actions={
          canRef && (
            <Button size="sm" icon={Plus} onClick={() => setDialog({ kind: 'subjectNew' })}>
              Add subject
            </Button>
          )
        }
      >
        <DataTable
          caption="Subjects"
          rows={data.subjects}
          empty="No subjects yet."
          columns={[
            { key: 'code', header: 'Code', cell: (s) => s.code },
            {
              key: 'name',
              header: 'Subject',
              cell: (s) => <span className="font-medium">{s.name}</span>,
            },
            ...(canRef
              ? [
                  {
                    key: 'a',
                    header: ACTIONS_HEADER,
                    cell: (s) => rowActions(s, 'subject', 'subject', 'subjects'),
                  },
                ]
              : []),
          ]}
        />
      </Panel>
      <Panel
        title="Classrooms"
        bodyClassName="p-0"
        actions={
          canRef && (
            <Button size="sm" icon={Plus} onClick={() => setDialog({ kind: 'roomNew' })}>
              Add classroom
            </Button>
          )
        }
      >
        <DataTable
          caption="Classrooms"
          rows={data.classrooms}
          empty="No classrooms yet."
          columns={[
            { key: 'code', header: 'Code', cell: (r) => r.code },
            {
              key: 'name',
              header: 'Classroom',
              cell: (r) => <span className="font-medium">{r.name}</span>,
            },
            { key: 'cap', header: 'Capacity', cell: (r) => r.capacity },
            ...(canRef
              ? [
                  {
                    key: 'a',
                    header: ACTIONS_HEADER,
                    cell: (r) => rowActions(r, 'room', 'classroom', 'classrooms'),
                  },
                ]
              : []),
          ]}
        />
      </Panel>

      <EntityDialog
        open={dialog?.kind === 'subjectNew'}
        title="Add subject"
        fields={SUBJECT_FIELDS}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await post('/subjects', b);
          ctx.done('Subject added.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'subjectEdit'}
        title="Edit subject"
        fields={SUBJECT_FIELDS}
        initial={dialog?.row}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await patch(`/subjects/${dialog.row.id}`, { ...b, version: dialog.row.version });
          ctx.done('Subject updated.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'roomNew'}
        title="Add classroom"
        fields={ROOM_FIELDS}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await post('/classrooms', b);
          ctx.done('Classroom added.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'roomEdit'}
        title="Edit classroom"
        fields={ROOM_FIELDS}
        initial={dialog?.row}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await patch(`/classrooms/${dialog.row.id}`, { ...b, version: dialog.row.version });
          ctx.done('Classroom updated.');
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
