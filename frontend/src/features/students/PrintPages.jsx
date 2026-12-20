import { Link, useParams } from 'react-router';
import { ArrowLeft, Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { useApi } from '../../hooks/useApi.js';
import { StudentPhoto } from './StudentPhoto.jsx';
import { fmtDay } from './common.js';

function Toolbar({ id, title }) {
  return (
    <div className="mb-4 flex items-center justify-between print:hidden">
      <Link
        to={`/students/${id}`}
        className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to the student
      </Link>
      <Button icon={Printer} onClick={() => window.print()}>
        Print {title}
      </Button>
    </div>
  );
}

/** Admission letter to the parents or guardians, ready to print. */
export function AdmissionLetterPage() {
  const { id } = useParams();
  const { me } = useAuth();
  const state = useApi(`/students/${id}`);
  const school = me.activeSchool?.name ?? '';
  return (
    <AsyncContent state={state}>
      {(s) => {
        if (!s) return null;
        const guardian = s.guardians?.find((g) => g.isPrimary) ?? s.guardians?.[0];
        return (
          <>
            <Toolbar id={id} title="letter" />
            <article
              aria-label="Admission letter"
              className="mx-auto max-w-2xl rounded-lg border border-line bg-white p-10 text-sm leading-relaxed text-ink print:max-w-none print:border-0 print:p-0"
            >
              <p className="text-lg font-semibold">{school}</p>
              <p className="mt-6">{fmtDay(s.admissionDate)}</p>
              <p className="mt-6">Dear {guardian ? guardian.fullName : 'Parent or Guardian'},</p>
              <h1 className="mt-4 text-base font-semibold">Admission of {s.fullName}</h1>
              <p className="mt-3">
                We are pleased to confirm that <strong>{s.fullName}</strong> has been admitted to{' '}
                {school}
                {s.placement ? (
                  <>
                    {' '}
                    in <strong>{s.placement.className}</strong> for the academic year{' '}
                    <strong>{s.placement.academicYear}</strong>
                  </>
                ) : null}
                .
              </p>
              <dl className="mt-4 grid grid-cols-[10rem_1fr] gap-y-1">
                <dt className="text-muted">Admission number</dt>
                <dd className="font-medium">{s.admissionNo}</dd>
                <dt className="text-muted">Date of birth</dt>
                <dd>{fmtDay(s.dateOfBirth)}</dd>
                <dt className="text-muted">Date of admission</dt>
                <dd>{fmtDay(s.admissionDate)}</dd>
              </dl>
              <p className="mt-4">
                Please quote the admission number in all communication with the school.
              </p>
              <p className="mt-10">Yours sincerely,</p>
              <p className="mt-10 border-t border-ink pt-1">The Administration, {school}</p>
            </article>
          </>
        );
      }}
    </AsyncContent>
  );
}

/** Student identification card (credit-card proportions), ready to print. */
export function IdCardPage() {
  const { id } = useParams();
  const { me } = useAuth();
  const state = useApi(`/students/${id}`);
  const school = me.activeSchool?.name ?? '';
  return (
    <AsyncContent state={state}>
      {(s) =>
        s && (
          <>
            <Toolbar id={id} title="card" />
            <div
              role="img"
              aria-label={`Identification card of ${s.fullName}`}
              className="mx-auto flex h-[54mm] w-[85.6mm] flex-col overflow-hidden rounded-xl border border-ink bg-white text-ink print:rounded-none"
            >
              <div className="bg-primary px-3 py-1.5 text-center text-xs font-semibold uppercase tracking-wide text-white">
                {school}
              </div>
              <div className="flex flex-1 items-center gap-3 p-3">
                <StudentPhoto student={s} size="size-20" className="!rounded-md" />
                <div className="min-w-0 text-xs leading-snug">
                  <p className="truncate text-sm font-semibold">{s.fullName}</p>
                  <p>
                    <span className="text-muted">Admission no. </span>
                    <strong>{s.admissionNo}</strong>
                  </p>
                  {s.placement && <p>{s.placement.className}</p>}
                  {s.placement && <p className="text-muted">{s.placement.academicYear}</p>}
                </div>
              </div>
            </div>
            <p className="mt-3 text-center text-xs text-muted print:hidden">
              Print on card stock at actual size (85.6 × 54 mm).
            </p>
          </>
        )
      }
    </AsyncContent>
  );
}
